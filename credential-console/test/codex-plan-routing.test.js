import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { zstdDecompressSync } from 'node:zlib';
import { handleCodexProxy } from '../lib/codex-proxy.js';
import { CodexQuotaSignal } from '../lib/codex-quota-signal.js';
import { CredentialStore } from '../lib/store.js';
import { QuotaExhaustion } from '../lib/account-failover.js';
import { createCredentialConsole } from '../server.js';
import {
  chooseCodexPlanAccount,
  codexPlanAllowsModel,
  codexPlanOf,
  codexPlanRefusalBody,
} from '../lib/codex-plan-routing.js';

// Plan-aware routing: Plus accounts serve Luna only and are the first choice
// for it; everything else runs on a non-Plus account. The fleet below mirrors
// the production pool on 2026-12-19 — two Pro accounts and two Plus ones.

const LUNA = 'gpt-6-luna';
const ASTRA = 'gpt-6.3-astra';
const HOUR_MS = 3_600_000;

function body(model, extra = {}) {
  return Buffer.from(JSON.stringify({
    model,
    instructions: 'x',
    input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'hello' }] }],
    stream: true,
    store: false,
    ...extra,
  }));
}

/** A usage snapshot as the hourly poll writes it. */
function usage(plan, { fiveHour = 60, weekly = 80 } = {}) {
  const resets = (hours) => new Date(Date.now() + hours * HOUR_MS).toISOString();
  return {
    provider: 'codex',
    status: 'available',
    fetched_at: new Date().toISOString(),
    plan_type: plan,
    windows: [
      { kind: 'five_hour', position: 'primary', used_percent: 100 - fiveHour, remaining_percent: fiveHour, resets_at: resets(2) },
      { kind: 'weekly', position: 'secondary', used_percent: 100 - weekly, remaining_percent: weekly, resets_at: resets(48) },
    ],
  };
}

async function codexHome(root, name) {
  const home = join(root, name);
  await mkdir(join(home, 'public'), { recursive: true });
  await writeFile(join(home, 'public', 'current.json'), JSON.stringify({
    access_token: `access-${name}`,
    account_id: `chatgpt-${name}`,
    // Far enough out that the console lets a device be switched onto it.
    expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
  }));
  return home;
}

/**
 * `plans` names each account and its plan; the device is issued for `home`
 * and, when `selected` differs, switched to it the way the console does.
 * `chain` is the home account's failover chain.
 */
async function fleet(t, {
  plans = { pro: 'pro', pro2: 'pro', plus: 'plus', plus2: 'plus' },
  home = 'pro',
  selected = home,
  chain = [],
  chainOn = null,
} = {}) {
  const root = await mkdtemp(join(tmpdir(), 'credential-console-codex-plan-'));
  const store = await new CredentialStore(join(root, 'console'), { allowKeyInit: true }).init();
  // A failover persists the device move after the answer is sent; the store is
  // let settle before its directory goes, or the removal races the write.
  t.after(async () => {
    await store.serialized(async () => {});
    // A failed removal must not stop the servers' own cleanup from running.
    await rm(root, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
  });
  const accounts = {};
  for (const name of Object.keys(plans)) {
    accounts[name] = await store.addAccount({
      provider: 'codex',
      alias: `codex-${name}`,
      external: { kind: 'codex-credential', home: await codexHome(root, name) },
    });
  }
  if (chain.length) {
    await store.setAccountFailover(accounts[chainOn ?? home].id, {
      enabled: true,
      backupAccountIds: chain.map((name) => accounts[name].id),
      actor: 'test',
    });
  }
  const issued = await store.issueDeviceCredential({
    accountId: accounts[home].id,
    memberLabel: 'member@example.com',
    deviceName: 'arche-codex',
  });
  if (selected !== home) {
    await store.configureDeviceAccount({
      deviceId: issued.device.id,
      selectedAccountId: accounts[selected].id,
      actor: 'test',
    });
  }
  const snapshots = new Map(Object.entries(plans).map(([name, plan]) => [
    accounts[name].id,
    plan === undefined ? null : usage(plan),
  ]));
  return {
    store,
    accounts,
    deviceToken: issued.token,
    snapshots,
    nameOf: (token) => token.replace(/^access-/, ''),
  };
}

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`));
  });
}

function close(server) {
  if (!server.listening) return Promise.resolve();
  return new Promise((resolve) => server.close(resolve));
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  const raw = Buffer.concat(chunks);
  return req.headers['content-encoding'] === 'zstd' ? zstdDecompressSync(raw) : raw;
}

function bearer(req) {
  return String(req.headers.authorization ?? '').replace(/^Bearer /, '');
}

/**
 * The proxy in front of one fake upstream that answers for every account and
 * records which one it was asked as. `refuse` names accounts the upstream
 * answers with a quota 429.
 */
async function harness(t, { store, snapshots }, { refuse = [] } = {}) {
  const exhaustion = new QuotaExhaustion();
  const seen = [];
  const logs = [];
  const upstream = http.createServer((req, res) => {
    readBody(req).then((received) => {
      const account = bearer(req).replace(/^access-/, '');
      seen.push({ account, model: JSON.parse(received.toString()).model });
      if (refuse.includes(account)) {
        res.writeHead(429, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          error: {
            type: 'usage_limit_reached',
            message: 'The usage limit has been reached',
            resets_at: Math.floor(Date.now() / 1000) + 3600,
          },
        }));
        return;
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end('data: {"type":"response.completed"}\n\n');
    }).catch(() => {
      if (!res.headersSent) res.writeHead(500).end();
    });
  });
  const upstreamUrl = await listen(upstream);
  const originalLog = console.log;
  const proxy = http.createServer((req, res) => {
    Promise.resolve(handleCodexProxy(req, res, {
      store,
      upstreamBaseUrl: upstreamUrl,
      exhaustion,
      quotaSignal: new CodexQuotaSignal(),
      usageSnapshotFor: (id) => snapshots.get(id) ?? null,
    })).catch((error) => {
      if (!res.headersSent) res.writeHead(500).end();
      else res.destroy(error);
    });
  });
  const proxyUrl = await listen(proxy);
  // The gateway logs one JSON object per line on stdout.
  console.log = (line, ...rest) => {
    try {
      logs.push(JSON.parse(line));
    } catch {
      originalLog(line, ...rest);
    }
  };
  t.after(async () => {
    console.log = originalLog;
    upstream.closeAllConnections?.();
    proxy.closeAllConnections?.();
    await Promise.all([close(proxy), close(upstream)]);
  });
  return { proxyUrl, seen, logs, exhaustion };
}

function post(url, token, payload) {
  return new Promise((resolve, reject) => {
    const request = http.request(new URL(url), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Content-Length': payload.length,
      },
    }, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
      response.once('end', () => {
        const text = Buffer.concat(chunks).toString();
        let json = null;
        try {
          json = JSON.parse(text);
        } catch {
          json = null;
        }
        resolve({ status: response.statusCode, headers: response.headers, text, json });
      });
      response.once('error', reject);
    });
    request.once('error', reject);
    request.end(payload);
  });
}

test('a plan reading is lower-cased, and a missing one is null rather than guessed', () => {
  assert.equal(codexPlanOf({ plan_type: 'Plus' }), 'plus');
  assert.equal(codexPlanOf({ plan_type: '' }), null);
  assert.equal(codexPlanOf({}), null);
  assert.equal(codexPlanOf(null), null);
});

test('only a Plus plan narrows the models an account serves', () => {
  assert.equal(codexPlanAllowsModel('plus', LUNA), true);
  assert.equal(codexPlanAllowsModel('plus', ASTRA), false);
  assert.equal(codexPlanAllowsModel('plus', null), false, 'a model nobody could read is not Luna');
  for (const plan of ['pro', 'team', 'prolite', null]) {
    assert.equal(codexPlanAllowsModel(plan, ASTRA), true, `${plan} must not ban Astra`);
  }
});

test('the chooser tries Plus first for Luna and never offers Plus for anything else', () => {
  const plans = { a: 'pro', b: 'plus', c: 'pro', d: 'plus' };
  const candidates = Object.keys(plans).map((id) => ({ id }));
  const planFor = (account) => plans[account.id];
  const usable = () => true;
  assert.equal(chooseCodexPlanAccount({ candidates, model: LUNA, planFor, usable }).account.id, 'b');
  assert.equal(chooseCodexPlanAccount({ candidates, model: ASTRA, planFor, usable }).account.id, 'a');
  const noPro = chooseCodexPlanAccount({ candidates, model: ASTRA, planFor, usable: (account) => plans[account.id] === 'plus' });
  assert.equal(noPro.account, null);
  assert.deepEqual(noPro.eligible.map((account) => account.id), ['a', 'c'], 'only Pro accounts were eligible');
});

test('a Plus account refuses Astra outright when nothing else can take it', { timeout: 20_000 }, async (t) => {
  const app = await fleet(t, { plans: { plus: 'plus' }, home: 'plus' });
  const { proxyUrl, seen, logs } = await harness(t, app);

  const response = await post(`${proxyUrl}/codex-api/responses`, app.deviceToken, body(ASTRA));

  assert.equal(response.status, 429);
  assert.equal(response.json.error.code, 'no_plan_eligible_account');
  assert.match(response.json.error.message, /no Pro account with quota for gpt-6\.3-astra; Plus accounts serve luna models only/);
  assert.equal(seen.length, 0, 'nothing reached the upstream');
  assert.ok(logs.some((entry) => entry.event === 'codex_proxy_plan_refused' || entry.msg === 'codex_proxy_plan_refused'
    || JSON.stringify(entry).includes('codex_proxy_plan_refused')));
});

test('a Luna request prefers a Plus account with quota over the Pro home', { timeout: 20_000 }, async (t) => {
  const app = await fleet(t, { home: 'pro', chain: ['pro2', 'plus', 'plus2'] });
  const { proxyUrl, seen } = await harness(t, app);

  const response = await post(`${proxyUrl}/codex-api/responses`, app.deviceToken, body(LUNA));

  assert.equal(response.status, 200);
  assert.deepEqual(seen, [{ account: 'plus', model: LUNA }]);
});

test('Luna skips a Plus account whose five-hour window is used up, then falls back to Pro', { timeout: 20_000 }, async (t) => {
  const app = await fleet(t, { home: 'pro', chain: ['plus', 'plus2'] });
  app.snapshots.set(app.accounts.plus.id, usage('plus', { fiveHour: 0 }));
  app.snapshots.set(app.accounts.plus2.id, usage('plus', { weekly: 0 }));
  const { proxyUrl, seen } = await harness(t, app);

  const response = await post(`${proxyUrl}/codex-api/responses`, app.deviceToken, body(LUNA));

  assert.equal(response.status, 200);
  assert.deepEqual(seen.map((entry) => entry.account), ['pro'], 'both Plus windows are spent, so Pro serves it');
});

test('Astra goes to a Pro account when the selected account is Plus', { timeout: 20_000 }, async (t) => {
  // The device's home is Pro with a chain; somebody switched it to Plus.
  const app = await fleet(t, { home: 'pro', selected: 'plus', chain: ['plus', 'pro2', 'plus2'] });
  const { proxyUrl, seen } = await harness(t, app);

  const astra = await post(`${proxyUrl}/codex-api/responses`, app.deviceToken, body(ASTRA));
  assert.equal(astra.status, 200);
  assert.deepEqual(seen, [{ account: 'pro', model: ASTRA }], 'a Plus account is never sent Astra');

  // Luna from the same device stays on the Plus account it is on.
  const luna = await post(`${proxyUrl}/codex-api/responses`, app.deviceToken, body(LUNA));
  assert.equal(luna.status, 200);
  assert.deepEqual(seen[1], { account: 'plus', model: LUNA });

  // Per request: the device itself was not moved.
  await app.store.serialized(async () => {});
  const device = app.store.state.devices.find((entry) => entry.account_id === app.accounts.pro.id);
  assert.equal(device.selected_account_id, app.accounts.plus.id);
});

test('Astra skips an exhausted Pro home and takes the next Pro in the chain', { timeout: 20_000 }, async (t) => {
  const app = await fleet(t, { home: 'plus', chain: ['pro', 'plus2', 'pro2'] });
  app.snapshots.set(app.accounts.pro.id, usage('pro', { weekly: 0 }));
  const { proxyUrl, seen } = await harness(t, app);

  const response = await post(`${proxyUrl}/codex-api/responses`, app.deviceToken, body(ASTRA));

  assert.equal(response.status, 200);
  assert.deepEqual(seen.map((entry) => entry.account), ['pro2']);
});

test('every eligible account exhausted -> 429 naming the reason and the earliest reset', { timeout: 20_000 }, async (t) => {
  const app = await fleet(t, { home: 'plus', chain: ['pro', 'plus2', 'pro2'] });
  app.snapshots.set(app.accounts.pro.id, usage('pro', { fiveHour: 0 }));
  app.snapshots.set(app.accounts.pro2.id, usage('pro', { weekly: 0 }));
  const { proxyUrl, seen } = await harness(t, app);

  const response = await post(`${proxyUrl}/codex-api/responses`, app.deviceToken, body(ASTRA));

  assert.equal(response.status, 429);
  assert.equal(response.json.error.type, 'usage_limit_reached');
  assert.match(response.json.error.message, /no Pro account with quota for gpt-6\.3-astra/);
  // pro's five-hour window resets in ~2h, sooner than pro2's week.
  const resetsInMs = response.json.error.resets_at * 1000 - Date.now();
  assert.ok(resetsInMs > HOUR_MS && resetsInMs <= 2 * HOUR_MS, `resets_at should be pro's five-hour reset, got ${resetsInMs}ms`);
  assert.ok(Number(response.headers['retry-after']) > 0);
  assert.equal(seen.length, 0, 'the Plus account the device is on was not tried either');
});

test('a Luna request on an exhausted pool keeps today\'s path: the upstream\'s own 429', { timeout: 20_000 }, async (t) => {
  // Every account may serve Luna, so nothing is refused for its plan; the
  // account the device is on is asked and answers with its own refusal.
  const app = await fleet(t, { plans: { plus: 'plus', pro: 'pro' }, home: 'plus', chain: ['pro'] });
  app.snapshots.set(app.accounts.plus.id, usage('plus', { fiveHour: 0 }));
  app.snapshots.set(app.accounts.pro.id, usage('pro', { weekly: 0 }));
  const { proxyUrl, seen } = await harness(t, app, { refuse: ['plus', 'pro'] });

  const response = await post(`${proxyUrl}/codex-api/responses`, app.deviceToken, body(LUNA));

  assert.equal(response.status, 429);
  assert.equal(seen[0].account, 'plus');
});

test('an unknown or missing plan is unrestricted, and is logged', { timeout: 20_000 }, async (t) => {
  // `mystery` has never been polled; the pool still has a Plus account in it,
  // so routing is on and the unknown plan has to be judged, not skipped.
  const app = await fleet(t, {
    plans: { mystery: undefined, plus: 'plus', team: 'team' },
    home: 'mystery',
    chain: ['plus', 'team'],
  });
  const { proxyUrl, seen, logs } = await harness(t, app);

  const response = await post(`${proxyUrl}/codex-api/responses`, app.deviceToken, body(ASTRA));

  assert.equal(response.status, 200);
  assert.deepEqual(seen.map((entry) => entry.account), ['mystery'], 'Astra runs on the account with no plan reading');
  const unknown = logs.filter((entry) => JSON.stringify(entry).includes('codex_proxy_plan_unknown'));
  assert.ok(unknown.some((entry) => JSON.stringify(entry).includes(app.accounts.mystery.id)), 'the missing plan is logged');
  assert.ok(unknown.some((entry) => JSON.stringify(entry).includes('"team"')), 'an unrecognised plan is logged');
});

test('a response-stage failover never hands Astra to a Plus backup', { timeout: 20_000 }, async (t) => {
  const app = await fleet(t, { home: 'pro', chain: ['plus', 'pro2'] });
  const { proxyUrl, seen } = await harness(t, app, { refuse: ['pro'] });

  const response = await post(`${proxyUrl}/codex-api/responses`, app.deviceToken, body(ASTRA));

  assert.equal(response.status, 200);
  assert.deepEqual(seen.map((entry) => entry.account), ['pro', 'pro2'], 'the Plus account in between is passed over');
});

test('a body that names Luna first and Astra second cannot reach a Plus account', { timeout: 20_000 }, async (t) => {
  const app = await fleet(t, { plans: { plus: 'plus' }, home: 'plus' });
  const { proxyUrl, seen } = await harness(t, app);

  const smuggled = Buffer.from(`{"model":"${LUNA}","input":[],"model":"${ASTRA}"}`);
  const response = await post(`${proxyUrl}/codex-api/responses`, app.deviceToken, smuggled);

  // Refused either way — for its plan if the reader settles on the last model
  // named, or by the gate as a duplicate — and nothing is sent.
  assert.ok([403, 429].includes(response.status), `expected a refusal, got ${response.status}`);
  assert.equal(seen.length, 0);
});

test('a pool with no Plus account is not read or rerouted at all', { timeout: 20_000 }, async (t) => {
  const app = await fleet(t, { plans: { pro: 'pro', pro2: 'pro' }, home: 'pro', chain: ['pro2'] });
  const { proxyUrl, seen, logs } = await harness(t, app);

  const response = await post(`${proxyUrl}/codex-api/responses`, app.deviceToken, body(ASTRA));

  assert.equal(response.status, 200);
  assert.deepEqual(seen.map((entry) => entry.account), ['pro']);
  assert.equal(logs.some((entry) => JSON.stringify(entry).includes('codex_proxy_plan_route')), false);
});

test('the refusal body omits resets_at when no reset is known', () => {
  const refusal = codexPlanRefusalBody({ model: ASTRA });
  assert.equal('resets_at' in refusal.error, false);
  assert.match(codexPlanRefusalBody({ model: LUNA }).error.message, /no Codex account with quota for gpt-6-luna/);
});

test('the console shows each Codex account\'s plan and the models it serves', async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'codex-plan-console-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const store = await new CredentialStore(home, { allowKeyInit: true }).init();
  const plus = await store.addAccount({
    provider: 'codex',
    alias: 'codex-plus',
    external: { kind: 'codex-credential', home: await codexHome(home, 'plus') },
  });
  const pro = await store.addAccount({
    provider: 'codex',
    alias: 'codex-pro',
    external: { kind: 'codex-credential', home: await codexHome(home, 'pro') },
  });
  await store.addAccount({
    provider: 'codex',
    alias: 'codex-unpolled',
    external: { kind: 'codex-credential', home: await codexHome(home, 'unpolled') },
  });
  const snapshots = new Map([[plus.id, usage('plus')], [pro.id, usage('pro')]]);
  const created = await createCredentialConsole({
    store,
    adminAuth: 'open',
    cookieSecure: false,
    publicBaseUrl: 'http://console.test',
    usageMonitor: { snapshotForAccount: (id) => snapshots.get(id) ?? null, refreshAccount: async () => null, stop() {} },
    codexManagedRefresher: false,
  });
  await new Promise((resolve) => created.server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise((resolve) => created.server.close(resolve));
    await created.stop?.();
  });
  const html = await (await fetch(`http://127.0.0.1:${created.server.address().port}/`)).text();
  const notes = html.match(/<div class="quota-guard muted tiny" data-codex-plan-note>[\s\S]*?<\/div>/g) ?? [];
  assert.ok(notes.some((note) => note.includes('data-codex-plan="plus"') && note.includes('codex-plan-luna-only')));
  assert.ok(notes.some((note) => note.includes('data-codex-plan="pro"') && note.includes('codex-plan-all-models')));
  assert.ok(notes.some((note) => note.includes('codex-plan-unknown') && note.includes('codex-plan-all-models')));
});
