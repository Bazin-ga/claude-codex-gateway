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
  codexModelRuleAllows,
  codexModelRuleFor,
  codexPlanOf,
  parseCodexModelPreferenceInput,
  parseCodexModelRuleInput,
} from '../lib/codex-model-policy.js';

// The Codex model policy: operator rules limit which models an account
// serves, by plan and/or account; preferences say which plans a model tries
// first. Nothing is built in — with no policy every account serves every
// model. The fleet below mirrors the production pool on 2026-12-19: two Pro
// accounts and two Plus ones.

/** The policy this operator wants: Plus keeps to Luna, and Luna prefers Plus. */
const PLUS_LUNA = { rules: [{ plan: 'plus', patterns: '*luna*' }] };
const PLUS_LUNA_PREFERRED = { ...PLUS_LUNA, preferences: [{ patterns: '*luna*', plans: 'plus' }] };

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
  // { rules: [{ plan, account, patterns }], preferences: [{ patterns, plans }] }
  policy = null,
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
  for (const rule of policy?.rules ?? []) {
    await store.saveCodexModelRule(null, {
      plan: rule.plan ?? '',
      accountId: rule.account ? accounts[rule.account].id : '',
      patterns: rule.patterns,
      enabled: true,
      actor: 'test',
    });
  }
  for (const preference of policy?.preferences ?? []) {
    await store.saveCodexModelPreference(null, { ...preference, enabled: true, actor: 'test' });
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

const routeLogged = (logs) => logs.some((entry) => entry.event === 'codex_proxy_policy_route');

// ---------------------------------------------------------------- the rules

test('a plan reading is lower-cased, and a missing one is null rather than guessed', () => {
  assert.equal(codexPlanOf({ plan_type: 'Plus' }), 'plus');
  assert.equal(codexPlanOf({ plan_type: '' }), null);
  assert.equal(codexPlanOf({}), null);
  assert.equal(codexPlanOf(null), null);
});

test('the most specific rule wins: account and plan, then account, then plan', () => {
  const rules = [
    { id: 'plan', enabled: true, plan: 'plus', account_id: null, patterns: ['*luna*'] },
    { id: 'acct', enabled: true, plan: null, account_id: 'a2', patterns: ['*luna*', '*astra*'] },
    { id: 'both', enabled: true, plan: 'pro', account_id: 'a3', patterns: ['*sol*'] },
    { id: 'acct3', enabled: true, plan: null, account_id: 'a3', patterns: ['*'] },
    { id: 'off', enabled: false, plan: 'pro', account_id: null, patterns: ['nothing'] },
  ];
  assert.equal(codexModelRuleFor(rules, { accountId: 'a1', plan: 'plus' }).id, 'plan');
  assert.equal(codexModelRuleFor(rules, { accountId: 'a2', plan: 'plus' }).id, 'acct', 'the account rule overrides its plan rule');
  assert.equal(codexModelRuleFor(rules, { accountId: 'a3', plan: 'pro' }).id, 'both');
  assert.equal(codexModelRuleFor(rules, { accountId: 'a3', plan: 'plus' }).id, 'acct3', 'a rule naming another plan does not apply');
  assert.equal(codexModelRuleFor(rules, { accountId: 'a4', plan: 'pro' }), null, 'a disabled rule applies to nothing');
  assert.equal(codexModelRuleFor(rules, { accountId: 'a1', plan: null }), null, 'an unknown plan never matches a plan rule');
  assert.equal(codexModelRuleAllows(null, 'anything'), true);
  assert.equal(codexModelRuleAllows(rules[0], null), false, 'a model nobody could read is not on any allow-list');
});

test('submitted rules and preferences are validated, not quietly repaired', () => {
  assert.throws(() => parseCodexModelRuleInput({ plan: '', accountId: '', patterns: '*luna*' }), /a plan, an account, or both/);
  assert.throws(() => parseCodexModelRuleInput({ plan: 'plus plan', patterns: '*luna*' }), /plan is one word/);
  assert.throws(() => parseCodexModelRuleInput({ plan: 'plus', patterns: '' }), /at least one model pattern/);
  assert.throws(() => parseCodexModelRuleInput({ plan: 'plus', patterns: 'luna?' }), /not a usable model pattern/);
  assert.throws(
    () => parseCodexModelRuleInput({ accountId: 'gone', patterns: '*' }, { accountExists: () => false }),
    /does not exist/,
  );
  assert.deepEqual(
    parseCodexModelRuleInput({ plan: ' Plus ', patterns: '*luna*, *luna*', enabled: true }),
    { enabled: true, plan: 'plus', account_id: null, patterns: ['*luna*'] },
  );
  assert.throws(() => parseCodexModelPreferenceInput({ patterns: '*luna*', plans: '' }), /at least one plan/);
  assert.deepEqual(
    parseCodexModelPreferenceInput({ patterns: '*luna*', plans: 'plus > pro', enabled: true }).plans,
    ['plus', 'pro'],
  );
});

// --------------------------------------------------------- default: nothing

test('with no policy a Plus-selected device keeps Astra on Plus, exactly as today', { timeout: 20_000 }, async (t) => {
  const app = await fleet(t, { home: 'pro', selected: 'plus', chain: ['plus', 'pro2', 'plus2'] });
  const { proxyUrl, seen, logs } = await harness(t, app);

  const response = await post(`${proxyUrl}/codex-api/responses`, app.deviceToken, body(ASTRA));

  assert.equal(response.status, 200);
  assert.deepEqual(seen, [{ account: 'plus', model: ASTRA }]);
  assert.equal(routeLogged(logs), false);
  assert.equal(logs.some((entry) => String(entry.event).includes('plan_unknown')), false, 'nothing about plans is even looked at');
});

test('a disabled rule is the same as no rule', { timeout: 20_000 }, async (t) => {
  const app = await fleet(t, { plans: { plus: 'plus' }, home: 'plus' });
  const rule = await app.store.saveCodexModelRule(null, { plan: 'plus', patterns: '*luna*', enabled: false, actor: 'test' });
  assert.equal(rule.enabled, false);
  const { proxyUrl, seen } = await harness(t, app);

  const response = await post(`${proxyUrl}/codex-api/responses`, app.deviceToken, body(ASTRA));
  assert.equal(response.status, 200);
  assert.equal(seen[0].account, 'plus');
});

// ------------------------------------------- plus -> *luna* (this operator)

test('plus -> *luna*: a Plus account refuses Astra when nothing else can take it', { timeout: 20_000 }, async (t) => {
  const app = await fleet(t, { plans: { plus: 'plus' }, home: 'plus', policy: PLUS_LUNA });
  const { proxyUrl, seen, logs } = await harness(t, app);

  const response = await post(`${proxyUrl}/codex-api/responses`, app.deviceToken, body(ASTRA));

  assert.equal(response.status, 429);
  assert.equal(response.json.error.code, 'model_policy_no_eligible_account');
  assert.match(response.json.error.message, /gpt-6\.3-astra is not allowed on codex-plus by this gateway's model policy \(allowed there: \*luna\*\)/);
  assert.equal(seen.length, 0, 'nothing reached the upstream');
  assert.ok(logs.some((entry) => entry.event === 'codex_proxy_policy_refused'));
});

test('plus -> *luna* with a luna -> plus preference: Luna prefers Plus over the Pro home', { timeout: 20_000 }, async (t) => {
  const app = await fleet(t, { home: 'pro', chain: ['pro2', 'plus', 'plus2'], policy: PLUS_LUNA_PREFERRED });
  const { proxyUrl, seen } = await harness(t, app);

  const response = await post(`${proxyUrl}/codex-api/responses`, app.deviceToken, body(LUNA));

  assert.equal(response.status, 200);
  assert.deepEqual(seen, [{ account: 'plus', model: LUNA }]);
});

test('without the preference the rule alone does not move Luna off the Pro home', { timeout: 20_000 }, async (t) => {
  const app = await fleet(t, { home: 'pro', chain: ['pro2', 'plus', 'plus2'], policy: PLUS_LUNA });
  const { proxyUrl, seen } = await harness(t, app);

  const response = await post(`${proxyUrl}/codex-api/responses`, app.deviceToken, body(LUNA));

  assert.equal(response.status, 200);
  assert.deepEqual(seen.map((entry) => entry.account), ['pro'], 'preference is configured, not built in');
});

test('the preference skips Plus accounts whose five-hour or weekly window is spent', { timeout: 20_000 }, async (t) => {
  const app = await fleet(t, { home: 'pro', chain: ['plus', 'plus2'], policy: PLUS_LUNA_PREFERRED });
  app.snapshots.set(app.accounts.plus.id, usage('plus', { fiveHour: 0 }));
  app.snapshots.set(app.accounts.plus2.id, usage('plus', { weekly: 0 }));
  const { proxyUrl, seen } = await harness(t, app);

  const response = await post(`${proxyUrl}/codex-api/responses`, app.deviceToken, body(LUNA));

  assert.equal(response.status, 200);
  assert.deepEqual(seen.map((entry) => entry.account), ['pro']);
});

test('plus -> *luna*: Astra goes to Pro when the selected account is Plus, per request', { timeout: 20_000 }, async (t) => {
  const app = await fleet(t, { home: 'pro', selected: 'plus', chain: ['plus', 'pro2', 'plus2'], policy: PLUS_LUNA });
  const { proxyUrl, seen } = await harness(t, app);

  const astra = await post(`${proxyUrl}/codex-api/responses`, app.deviceToken, body(ASTRA));
  assert.equal(astra.status, 200);
  assert.deepEqual(seen, [{ account: 'pro', model: ASTRA }], 'a Plus account is never sent Astra');

  const luna = await post(`${proxyUrl}/codex-api/responses`, app.deviceToken, body(LUNA));
  assert.equal(luna.status, 200);
  assert.deepEqual(seen[1], { account: 'plus', model: LUNA }, 'Luna stays on the Plus account it is on');

  await app.store.serialized(async () => {});
  const device = app.store.state.devices.find((entry) => entry.account_id === app.accounts.pro.id);
  assert.equal(device.selected_account_id, app.accounts.plus.id, 'the device itself was not moved');
});

test('plus -> *luna*: Astra skips an exhausted Pro and takes the next one in the chain', { timeout: 20_000 }, async (t) => {
  const app = await fleet(t, { home: 'plus', chain: ['pro', 'plus2', 'pro2'], policy: PLUS_LUNA });
  app.snapshots.set(app.accounts.pro.id, usage('pro', { weekly: 0 }));
  const { proxyUrl, seen } = await harness(t, app);

  const response = await post(`${proxyUrl}/codex-api/responses`, app.deviceToken, body(ASTRA));

  assert.equal(response.status, 200);
  assert.deepEqual(seen.map((entry) => entry.account), ['pro2']);
});

test('plus -> *luna*: every eligible account exhausted -> 429 with the reason and the earliest reset', { timeout: 20_000 }, async (t) => {
  const app = await fleet(t, { home: 'plus', chain: ['pro', 'plus2', 'pro2'], policy: PLUS_LUNA });
  app.snapshots.set(app.accounts.pro.id, usage('pro', { fiveHour: 0 }));
  app.snapshots.set(app.accounts.pro2.id, usage('pro', { weekly: 0 }));
  const { proxyUrl, seen } = await harness(t, app);

  const response = await post(`${proxyUrl}/codex-api/responses`, app.deviceToken, body(ASTRA));

  assert.equal(response.status, 429);
  assert.equal(response.json.error.type, 'usage_limit_reached');
  assert.match(response.json.error.message, /no other account on this device that may serve it has quota left/);
  const resetsInMs = response.json.error.resets_at * 1000 - Date.now();
  assert.ok(resetsInMs > HOUR_MS && resetsInMs <= 2 * HOUR_MS, `resets_at should be pro's five-hour reset, got ${resetsInMs}ms`);
  assert.ok(Number(response.headers['retry-after']) > 0);
  assert.equal(seen.length, 0);
});

test('a Luna request on an exhausted pool keeps today\'s path: the upstream\'s own 429', { timeout: 20_000 }, async (t) => {
  const app = await fleet(t, {
    plans: { plus: 'plus', pro: 'pro' }, home: 'plus', chain: ['pro'], policy: PLUS_LUNA_PREFERRED,
  });
  app.snapshots.set(app.accounts.plus.id, usage('plus', { fiveHour: 0 }));
  app.snapshots.set(app.accounts.pro.id, usage('pro', { weekly: 0 }));
  const { proxyUrl, seen } = await harness(t, app, { refuse: ['plus', 'pro'] });

  const response = await post(`${proxyUrl}/codex-api/responses`, app.deviceToken, body(LUNA));

  assert.equal(response.status, 429);
  assert.equal(seen[0].account, 'plus');
});

// ------------------------------------------------------- other policies

test('a deployment that allows Astra on Plus lets it through', { timeout: 20_000 }, async (t) => {
  const app = await fleet(t, {
    plans: { plus: 'plus', pro: 'pro' },
    home: 'plus',
    chain: ['pro'],
    policy: { rules: [{ plan: 'plus', patterns: '*luna*, *astra*' }] },
  });
  const { proxyUrl, seen } = await harness(t, app);

  const response = await post(`${proxyUrl}/codex-api/responses`, app.deviceToken, body(ASTRA));
  assert.equal(response.status, 200);
  assert.deepEqual(seen.map((entry) => entry.account), ['plus']);

  const sol = await post(`${proxyUrl}/codex-api/responses`, app.deviceToken, body('gpt-6.3-sol'));
  assert.equal(sol.status, 200);
  assert.equal(seen[1].account, 'pro', 'a model outside the list still goes elsewhere');
});

test('an account rule overrides its plan rule: one Plus account serves Astra, the others do not', { timeout: 20_000 }, async (t) => {
  // plan=plus -> *luna*, and plus2 -> *luna*, *astra*.
  const policy = {
    rules: [
      { plan: 'plus', patterns: '*luna*' },
      { account: 'plus2', patterns: '*luna*, *astra*' },
    ],
  };
  // On plus, with plus2 behind it and the Pro accounts spent: Astra skips
  // plus and lands on plus2.
  const app = await fleet(t, { home: 'plus', chain: ['plus2', 'pro'], policy });
  app.snapshots.set(app.accounts.pro.id, usage('pro', { weekly: 0 }));
  const { proxyUrl, seen } = await harness(t, app);

  const response = await post(`${proxyUrl}/codex-api/responses`, app.deviceToken, body(ASTRA));
  assert.equal(response.status, 200);
  assert.deepEqual(seen.map((entry) => entry.account), ['plus2']);

  // And a device sitting on plus2 keeps Astra there.
  const onPlus2 = await fleet(t, { home: 'plus2', policy });
  const second = await harness(t, onPlus2);
  const direct = await post(`${second.proxyUrl}/codex-api/responses`, onPlus2.deviceToken, body(ASTRA));
  assert.equal(direct.status, 200);
  assert.deepEqual(second.seen.map((entry) => entry.account), ['plus2']);
  assert.equal(routeLogged(second.logs), false);
});

test('an account-scoped rule applies to that account only', { timeout: 20_000 }, async (t) => {
  const app = await fleet(t, {
    home: 'pro',
    chain: ['pro2'],
    policy: { rules: [{ account: 'pro', patterns: '*luna*' }] },
  });
  const { proxyUrl, seen } = await harness(t, app);

  const response = await post(`${proxyUrl}/codex-api/responses`, app.deviceToken, body(ASTRA));
  assert.equal(response.status, 200);
  assert.deepEqual(seen.map((entry) => entry.account), ['pro2'], 'the other Pro account is not limited');
});

test('an unknown or missing plan never matches a plan rule, and is logged', { timeout: 20_000 }, async (t) => {
  const app = await fleet(t, {
    plans: { mystery: undefined, plus: 'plus' },
    home: 'mystery',
    chain: ['plus'],
    policy: { rules: [{ plan: 'plus', patterns: '*luna*' }, { plan: 'pro', patterns: '*luna*' }] },
  });
  const { proxyUrl, seen, logs } = await harness(t, app);

  const response = await post(`${proxyUrl}/codex-api/responses`, app.deviceToken, body(ASTRA));

  assert.equal(response.status, 200);
  assert.deepEqual(seen.map((entry) => entry.account), ['mystery'], 'Astra runs on the account with no plan reading');
  assert.ok(logs.some((entry) => entry.event === 'codex_proxy_plan_unknown' && entry.account_id === app.accounts.mystery.id));
});

test('a response-stage failover never hands a forbidden model to a backup', { timeout: 20_000 }, async (t) => {
  const app = await fleet(t, { home: 'pro', chain: ['plus', 'pro2'], policy: PLUS_LUNA });
  const { proxyUrl, seen } = await harness(t, app, { refuse: ['pro'] });

  const response = await post(`${proxyUrl}/codex-api/responses`, app.deviceToken, body(ASTRA));

  assert.equal(response.status, 200);
  assert.deepEqual(seen.map((entry) => entry.account), ['pro', 'pro2'], 'the Plus account in between is passed over');
});

test('a body that names Luna first and Astra second cannot reach a restricted account', { timeout: 20_000 }, async (t) => {
  const app = await fleet(t, { plans: { plus: 'plus' }, home: 'plus', policy: PLUS_LUNA });
  const { proxyUrl, seen } = await harness(t, app);

  const smuggled = Buffer.from(`{"model":"${LUNA}","input":[],"model":"${ASTRA}"}`);
  const response = await post(`${proxyUrl}/codex-api/responses`, app.deviceToken, smuggled);

  // Refused either way — by the policy if the reader settles on the last model
  // named, or by the gate as a duplicate — and nothing is sent.
  assert.ok([403, 429].includes(response.status), `expected a refusal, got ${response.status}`);
  assert.equal(seen.length, 0);
});

// ----------------------------------------------------------- the console

async function consoleFixture(t) {
  const home = await mkdtemp(join(tmpdir(), 'codex-policy-console-'));
  const store = await new CredentialStore(home, { allowKeyInit: true }).init();
  const accounts = {};
  for (const name of ['plus', 'plus2', 'pro', 'unpolled']) {
    accounts[name] = await store.addAccount({
      provider: 'codex',
      alias: `codex-${name}`,
      external: { kind: 'codex-credential', home: await codexHome(home, name) },
    });
  }
  const snapshots = new Map([
    [accounts.plus.id, usage('plus')],
    [accounts.plus2.id, usage('plus')],
    [accounts.pro.id, usage('pro')],
  ]);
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
    await rm(home, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
  });
  const baseUrl = `http://127.0.0.1:${created.server.address().port}`;
  return {
    store,
    accounts,
    async page(path = '/admin') {
      const response = await fetch(`${baseUrl}${path}`);
      const cookie = response.headers.getSetCookie()[0].split(';')[0];
      const html = await response.text();
      return { html, cookie, csrf: /name="csrf" value="([^"]+)"/.exec(html)?.[1] };
    },
    async post(path, fields) {
      const { cookie, csrf } = await this.page();
      return fetch(`${baseUrl}${path}`, {
        method: 'POST',
        redirect: 'manual',
        headers: { Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ csrf, ...fields }),
      });
    },
  };
}

function planNotes(html) {
  return (html.match(/<div class="quota-guard muted tiny" data-codex-plan-note>[\s\S]*?<\/div>/g) ?? []);
}

test('the admin API stores, shows, edits and deletes rules and preferences, and refuses bad input', async (t) => {
  const app = await consoleFixture(t);
  const empty = await app.page();
  assert.match(empty.html, /id="codex-model-policy"/);
  assert.match(empty.html, /data-i18n="codex-policy-none"/);
  assert.match(empty.html, /data-i18n="codex-policy-precedence"/, 'the precedence is stated where rules are edited');

  let response = await app.post('/admin/codex-model-rules', { plan: 'plus', account_id: '', patterns: '*luna*', enabled: '1' });
  assert.equal(response.status, 303);
  assert.equal(response.headers.get('location'), '/admin#codex-model-policy');
  response = await app.post('/admin/codex-model-rules', {
    plan: '', account_id: app.accounts.plus2.id, patterns: '*luna*, *astra*', enabled: '1',
  });
  assert.equal(response.status, 303);
  response = await app.post('/admin/codex-model-preferences', { patterns: '*luna*', plans: 'plus', enabled: '1' });
  assert.equal(response.status, 303);

  const [planRule, accountRule] = app.store.codexModelRules();
  assert.deepEqual(
    { plan: planRule.plan, account_id: planRule.account_id, patterns: planRule.patterns, enabled: planRule.enabled },
    { plan: 'plus', account_id: null, patterns: ['*luna*'], enabled: true },
  );
  assert.equal(accountRule.account_id, app.accounts.plus2.id);
  assert.deepEqual(app.store.codexModelPreferences()[0].plans, ['plus']);

  // Persisted, not just held in memory.
  const reloaded = await new CredentialStore(app.store.home, { allowKeyInit: true }).init();
  assert.equal(reloaded.codexModelRules().length, 2);
  assert.equal(reloaded.codexModelPreferences().length, 1);

  // Each account card says which rule applies and what it allows.
  const overview = planNotes((await app.page('/')).html);
  assert.ok(overview.some((note) => note.includes('data-codex-plan="plus"')
    && note.includes(`data-codex-model-rule="${planRule.id}"`) && note.includes('*luna*')));
  assert.ok(overview.some((note) => note.includes(`data-codex-model-rule="${accountRule.id}"`)
    && note.includes('*luna*, *astra*') && note.includes('codex-policy-by-account')), 'plus2 shows its own account rule');
  assert.ok(overview.some((note) => note.includes('data-codex-plan="pro"') && note.includes('codex-plan-all-models')));
  assert.ok(overview.some((note) => note.includes('codex-plan-unknown') && note.includes('codex-plan-all-models')));

  // Edit: switch the plan rule off.
  response = await app.post(`/admin/codex-model-rules/${planRule.id}`, { plan: 'plus', account_id: '', patterns: '*luna*' });
  assert.equal(response.status, 303);
  assert.equal(app.store.codexModelRules()[0].enabled, false, 'an unchecked box turns the rule off');

  // Validation: each refusal comes back as an error and stores nothing.
  for (const fields of [
    { plan: '', account_id: '', patterns: '*luna*' },
    { plan: 'plus', account_id: '', patterns: '' },
    { plan: 'plus', account_id: '', patterns: 'luna?' },
    { plan: 'not a plan', account_id: '', patterns: '*' },
    { plan: '', account_id: 'no-such-account', patterns: '*' },
  ]) {
    response = await app.post('/admin/codex-model-rules', { ...fields, enabled: '1' });
    assert.equal(response.status, 303);
    assert.match(response.headers.get('location'), /^\/admin\?error=/, JSON.stringify(fields));
  }
  response = await app.post('/admin/codex-model-preferences', { patterns: '*luna*', plans: '', enabled: '1' });
  assert.match(response.headers.get('location'), /^\/admin\?error=/);
  assert.equal(app.store.codexModelRules().length, 2);
  assert.equal(app.store.codexModelPreferences().length, 1);

  // Delete.
  response = await app.post(`/admin/codex-model-rules/${accountRule.id}/delete`, {});
  assert.equal(response.status, 303);
  response = await app.post(`/admin/codex-model-preferences/${app.store.codexModelPreferences()[0].id}/delete`, {});
  assert.equal(response.status, 303);
  assert.deepEqual(app.store.codexModelRules().map((rule) => rule.id), [planRule.id]);
  assert.equal(app.store.codexModelPreferences().length, 0);
});
