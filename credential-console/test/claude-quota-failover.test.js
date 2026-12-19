import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { handleClaudeProxy } from '../lib/proxy.js';
import { CredentialStore } from '../lib/store.js';
import {
  QuotaExhaustion,
  beginFailover,
  chooseFailoverAccount,
  deviceFailoverChain,
  knownExhausted,
  usageExhaustedUntil,
  claudeModelFamily,
  claudeQuotaRejection,
  normalizeAccountFailover,
  recheckExhaustedAccounts,
  usageShowsExhausted,
  usageShowsRecovered,
} from '../lib/account-failover.js';

// Large enough to span several chunks, so a replay that resent only part of
// the buffered body cannot pass by accident.
const PAYLOAD = Buffer.from(JSON.stringify({
  model: 'claude-opus-5-5',
  max_tokens: 16,
  messages: [{ role: 'user', content: 'x'.repeat(256 * 1024) }],
}));

const RESET_SECONDS = Math.floor(Date.now() / 1000) + 3600;

// Shaped like the account-wide refusals the upstream sends: the window that
// ran out is reported rejected next to the other one.
function exhaustedHeaders(claim = 'seven_day') {
  const [fiveHour, sevenDay] = { five_hour: ['rejected', 'allowed'], seven_day: ['allowed', 'rejected'] }[claim]
    ?? ['rejected', 'rejected'];
  return {
    'content-type': 'application/json',
    'anthropic-ratelimit-unified-status': 'rejected',
    'anthropic-ratelimit-unified-representative-claim': claim,
    'anthropic-ratelimit-unified-reset': String(RESET_SECONDS),
    'anthropic-ratelimit-unified-5h-status': fiveHour,
    'anthropic-ratelimit-unified-7d-status': sevenDay,
  };
}

// The refusal Chicago saw on 2026-10-25/26 when an account's Fable weekly
// allowance was used up: rejected, yet both base windows report `allowed`.
function modelExhaustedHeaders() {
  return {
    ...exhaustedHeaders('seven_day_overage_included'),
    'anthropic-ratelimit-unified-5h-status': 'allowed',
    'anthropic-ratelimit-unified-7d-status': 'allowed',
    'anthropic-ratelimit-unified-7d_oi-status': 'rejected',
  };
}

function messagesBody(model) {
  return Buffer.from(JSON.stringify({ model, max_tokens: 16, messages: [{ role: 'user', content: 'hi' }] }));
}

function refuse(res, headers = exhaustedHeaders()) {
  res.writeHead(429, headers);
  res.end(JSON.stringify({ type: 'error', error: { type: 'rate_limit_error', message: 'limit reached' } }));
}

async function fleet({ backups = ['backup'], failoverEnabled = true, accountsNamed = ['home', 'backup', 'spare'] } = {}) {
  const home = await mkdtemp(join(tmpdir(), 'credential-console-failover-'));
  const store = await new CredentialStore(home, { allowKeyInit: true }).init();
  const accounts = {};
  for (const name of accountsNamed) {
    accounts[name] = await store.addAccount({
      provider: 'claude',
      alias: `claude-${name}`,
      credential: { oauth_token: `token-${name}` },
    });
  }
  if (backups.length) {
    await store.setAccountFailover(accounts.home.id, {
      enabled: failoverEnabled,
      backupAccountIds: backups.map((name) => accounts[name].id),
      actor: 'test',
    });
  }
  const issued = await store.issueDeviceCredential({
    accountId: accounts.home.id,
    memberLabel: 'member@example.com',
    deviceName: 'member-laptop',
  });
  return { store, accounts, deviceToken: issued.token, deviceId: issued.device.id };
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
  return Buffer.concat(chunks);
}

async function harness(t, { store, exhaustion = new QuotaExhaustion(), usageSnapshotFor }, upstreamHandler) {
  const upstream = http.createServer((req, res) => {
    Promise.resolve(upstreamHandler(req, res)).catch(() => {
      if (!res.headersSent) res.writeHead(500).end();
    });
  });
  const upstreamUrl = await listen(upstream);
  const proxy = http.createServer((req, res) => {
    Promise.resolve(handleClaudeProxy(req, res, {
      store,
      upstreamBaseUrl: upstreamUrl,
      exhaustion,
      ...(usageSnapshotFor ? { usageSnapshotFor } : {}),
    })).catch((error) => {
      if (!res.headersSent) res.writeHead(500).end();
      else res.destroy(error);
    });
  });
  const proxyUrl = await listen(proxy);
  t.after(async () => {
    upstream.closeAllConnections?.();
    proxy.closeAllConnections?.();
    await Promise.all([close(proxy), close(upstream)]);
  });
  return { proxyUrl, exhaustion };
}

function post(url, token, body = PAYLOAD) {
  return new Promise((resolve, reject) => {
    const request = http.request(new URL(url), {
      method: 'POST',
      headers: {
        'X-Api-Key': token,
        'Content-Type': 'application/json',
        'Content-Length': body.length,
      },
    }, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
      response.once('end', () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks) }));
      response.once('error', reject);
    });
    request.once('error', reject);
    request.end(body);
  });
}

/** The store persists on its own queue; wait for anything already scheduled. */
async function settled(store) {
  await store.serialized(async () => {});
}

function bearer(req) {
  return String(req.headers.authorization ?? '').replace(/^Bearer /, '');
}

test('an exhausted account is replaced mid-request and the client sees the backup answer', { timeout: 20_000 }, async (t) => {
  const { store, accounts, deviceToken, deviceId } = await fleet();
  const seen = [];
  const { proxyUrl, exhaustion } = await harness(t, { store }, async (req, res) => {
    const body = await readBody(req);
    seen.push({ token: bearer(req), body });
    if (bearer(req) === 'token-home') return refuse(res);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, served_by: bearer(req) }));
  });

  const response = await post(`${proxyUrl}/claude/v1/messages`, deviceToken);

  assert.equal(response.status, 200, 'the 429 must never reach the client');
  assert.equal(JSON.parse(response.body).served_by, 'token-backup');
  assert.deepEqual(seen.map((entry) => entry.token), ['token-home', 'token-backup']);
  assert.ok(seen[1].body.equals(PAYLOAD), 'the backup must receive the identical body');
  assert.ok(exhaustion.exhausted(accounts.home.id), 'the exhausted account is remembered');
  assert.equal(
    Math.round(exhaustion.exhausted(accounts.home.id).until / 1000),
    RESET_SECONDS,
    'and believed exhausted until the reset the upstream announced',
  );

  await settled(store);
  const device = store.state.devices.find((entry) => entry.id === deviceId);
  assert.equal(device.selected_account_id, accounts.backup.id, 'the device itself moves to the backup');
  assert.equal(device.account_failover.home_account_id, accounts.home.id);
  assert.equal(Date.parse(device.account_failover.return_after), RESET_SECONDS * 1000);
  assert.ok(store.state.audit.some((entry) => entry.event === 'device_account_failover'
    && entry.previous_account_id === accounts.home.id
    && entry.next_account_id === accounts.backup.id));
});

test('the next request goes straight to the backup without touching the exhausted account', { timeout: 20_000 }, async (t) => {
  const { store, deviceToken } = await fleet();
  const tokens = [];
  const { proxyUrl } = await harness(t, { store }, async (req, res) => {
    await readBody(req);
    tokens.push(bearer(req));
    if (bearer(req) === 'token-home') return refuse(res);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{}');
  });

  await post(`${proxyUrl}/claude/v1/messages`, deviceToken);
  await settled(store);
  await post(`${proxyUrl}/claude/v1/messages`, deviceToken);

  assert.deepEqual(tokens, ['token-home', 'token-backup', 'token-backup']);
});

test('another device on a known-exhausted account fails over before sending anything', { timeout: 20_000 }, async (t) => {
  const { store, accounts } = await fleet();
  const second = await store.issueDeviceCredential({
    accountId: accounts.home.id,
    memberLabel: 'other@example.com',
    deviceName: 'other-laptop',
  });
  const exhaustion = new QuotaExhaustion();
  exhaustion.mark(accounts.home.id, { resetsAtMs: Date.now() + 60_000 });
  const tokens = [];
  const { proxyUrl } = await harness(t, { store, exhaustion }, async (req, res) => {
    await readBody(req);
    tokens.push(bearer(req));
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{}');
  });

  const response = await post(`${proxyUrl}/claude/v1/messages`, second.token);

  assert.equal(response.status, 200);
  assert.deepEqual(tokens, ['token-backup'], 'the exhausted account is not asked again');
  await settled(store);
  assert.equal(
    store.state.devices.find((entry) => entry.id === second.device.id).selected_account_id,
    accounts.backup.id,
  );
});

test('a transient 429 is retried on a backup without moving the device', { timeout: 20_000 }, async (t) => {
  const { store, accounts, deviceToken, deviceId } = await fleet();
  const tokens = [];
  const { proxyUrl, exhaustion } = await harness(t, { store }, async (req, res) => {
    await readBody(req);
    tokens.push(bearer(req));
    if (bearer(req) === 'token-home') {
      refuse(res, { 'content-type': 'application/json', 'retry-after': '5' });
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ served_by: bearer(req) }));
  });

  const response = await post(`${proxyUrl}/claude/v1/messages`, deviceToken);

  assert.equal(response.status, 200, 'the client must not see a transient 429 while a backup has room');
  assert.equal(JSON.parse(response.body).served_by, 'token-backup');
  assert.deepEqual(tokens, ['token-home', 'token-backup']);
  assert.equal(exhaustion.exhausted(accounts.home.id), null, 'a burst limit is not quota exhaustion');
  await settled(store);
  assert.equal(
    store.state.devices.find((entry) => entry.id === deviceId).selected_account_id,
    accounts.home.id,
    'a burst retry does not move the device',
  );
});

test('a transient 429 is passed through when failover has no usable backup', { timeout: 20_000 }, async (t) => {
  const { store, deviceToken } = await fleet({ backups: [] });
  const tokens = [];
  const { proxyUrl } = await harness(t, { store }, async (req, res) => {
    await readBody(req);
    tokens.push(bearer(req));
    refuse(res, { 'content-type': 'application/json', 'retry-after': '5' });
  });

  const response = await post(`${proxyUrl}/claude/v1/messages`, deviceToken);

  assert.equal(response.status, 429);
  assert.deepEqual(tokens, ['token-home']);
});

test('with failover off the refusal reaches the client unchanged', { timeout: 20_000 }, async (t) => {
  const { store, deviceToken } = await fleet({ failoverEnabled: false });
  const tokens = [];
  const { proxyUrl } = await harness(t, { store }, async (req, res) => {
    await readBody(req);
    tokens.push(bearer(req));
    refuse(res);
  });

  const response = await post(`${proxyUrl}/claude/v1/messages`, deviceToken);

  assert.equal(response.status, 429);
  assert.equal(JSON.parse(response.body).error.message, 'limit reached');
  assert.deepEqual(tokens, ['token-home']);
});

test('backups are tried in order until one answers', { timeout: 20_000 }, async (t) => {
  const { store, accounts, deviceToken, deviceId } = await fleet({ backups: ['backup', 'spare'] });
  const tokens = [];
  const { proxyUrl } = await harness(t, { store }, async (req, res) => {
    await readBody(req);
    tokens.push(bearer(req));
    if (bearer(req) !== 'token-spare') return refuse(res);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{}');
  });

  const response = await post(`${proxyUrl}/claude/v1/messages`, deviceToken);

  assert.equal(response.status, 200);
  assert.deepEqual(tokens, ['token-home', 'token-backup', 'token-spare']);
  await settled(store);
  const device = store.state.devices.find((entry) => entry.id === deviceId);
  assert.equal(device.selected_account_id, accounts.spare.id);
  assert.equal(device.account_failover.home_account_id, accounts.home.id);
});

test('when every backup is exhausted the last refusal reaches the client', { timeout: 20_000 }, async (t) => {
  const { store, accounts, deviceToken, deviceId } = await fleet({ backups: ['backup'] });
  const tokens = [];
  const { proxyUrl } = await harness(t, { store }, async (req, res) => {
    await readBody(req);
    tokens.push(bearer(req));
    refuse(res);
  });

  const response = await post(`${proxyUrl}/claude/v1/messages`, deviceToken);

  assert.equal(response.status, 429);
  assert.deepEqual(tokens, ['token-home', 'token-backup']);
  await settled(store);
  assert.equal(
    store.state.devices.find((entry) => entry.id === deviceId).selected_account_id,
    accounts.home.id,
    'nothing served the request, so the device is not moved',
  );
});

test('a backup the usage poll shows as exhausted is skipped', { timeout: 20_000 }, async (t) => {
  const { store, accounts, deviceToken } = await fleet({ backups: ['backup', 'spare'] });
  const tokens = [];
  const usageSnapshotFor = (id) => (id === accounts.backup.id
    ? { windows: [{ kind: 'weekly', remaining_percent: 0, resets_at: new Date(Date.now() + 3_600_000).toISOString() }] }
    : null);
  const { proxyUrl } = await harness(t, { store, usageSnapshotFor }, async (req, res) => {
    await readBody(req);
    tokens.push(bearer(req));
    if (bearer(req) === 'token-home') return refuse(res);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{}');
  });

  await post(`${proxyUrl}/claude/v1/messages`, deviceToken);

  assert.deepEqual(tokens, ['token-home', 'token-spare']);
});

test('a refusal sent before the upload finished still replays the whole body', { timeout: 20_000 }, async (t) => {
  const { store, deviceToken } = await fleet();
  const seen = [];
  const { proxyUrl } = await harness(t, { store }, async (req, res) => {
    if (bearer(req) === 'token-home') {
      // Answer at once without reading the body, as a limiter may.
      seen.push({ token: 'token-home', body: null });
      refuse(res);
      req.resume();
      return;
    }
    const body = await readBody(req);
    seen.push({ token: bearer(req), body });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{}');
  });

  // Uploaded slowly, so the refusal certainly arrives mid-body.
  const response = await new Promise((resolve, reject) => {
    const request = http.request(new URL(`${proxyUrl}/claude/v1/messages`), {
      method: 'POST',
      headers: { 'X-Api-Key': deviceToken, 'Content-Type': 'application/json', 'Content-Length': PAYLOAD.length },
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.once('end', () => resolve({ status: res.statusCode }));
    });
    request.once('error', reject);
    const half = Math.floor(PAYLOAD.length / 2);
    request.write(PAYLOAD.subarray(0, half));
    setTimeout(() => request.end(PAYLOAD.subarray(half)), 300);
  });

  assert.equal(response.status, 200);
  assert.equal(seen.at(-1).token, 'token-backup');
  assert.ok(seen.at(-1).body.equals(PAYLOAD));
});

test('a failed-over device returns home once the home account has reset', { timeout: 20_000 }, async (t) => {
  const { store, accounts, deviceToken, deviceId } = await fleet();
  await store.failoverDeviceAccount({
    deviceId,
    homeAccountId: accounts.home.id,
    fromAccountId: accounts.home.id,
    toAccountId: accounts.backup.id,
    returnAfterMs: Date.now() - 1000,
  });
  const tokens = [];
  const { proxyUrl } = await harness(t, { store }, async (req, res) => {
    await readBody(req);
    tokens.push(bearer(req));
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{}');
  });

  await post(`${proxyUrl}/claude/v1/messages`, deviceToken);

  assert.deepEqual(tokens, ['token-home']);
  await settled(store);
  const device = store.state.devices.find((entry) => entry.id === deviceId);
  assert.equal(device.selected_account_id, accounts.home.id);
  assert.equal(device.account_failover, undefined);
  assert.deepEqual(device.allowed_account_ids, [accounts.home.id], 'the backup the move added is taken back out');
  assert.ok(store.state.audit.some((entry) => entry.event === 'device_account_failback'));
});

test('a failed-over device stays on the backup until the home account resets', { timeout: 20_000 }, async (t) => {
  const { store, accounts, deviceToken, deviceId } = await fleet();
  await store.failoverDeviceAccount({
    deviceId,
    homeAccountId: accounts.home.id,
    fromAccountId: accounts.home.id,
    toAccountId: accounts.backup.id,
    returnAfterMs: Date.now() + 60_000,
  });
  const exhaustion = new QuotaExhaustion();
  exhaustion.mark(accounts.home.id, { resetsAtMs: Date.now() + 60_000, claim: 'five_hour' });
  const tokens = [];
  const { proxyUrl } = await harness(t, { store, exhaustion }, async (req, res) => {
    await readBody(req);
    tokens.push(bearer(req));
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{}');
  });

  await post(`${proxyUrl}/claude/v1/messages`, deviceToken);

  assert.deepEqual(tokens, ['token-backup']);
});

test('a manual switch clears the failover marker so nothing switches back later', async () => {
  const { store, accounts, deviceId } = await fleet();
  await store.failoverDeviceAccount({
    deviceId,
    homeAccountId: accounts.home.id,
    fromAccountId: accounts.home.id,
    toAccountId: accounts.backup.id,
    returnAfterMs: Date.now() + 60_000,
  });
  await store.configureDeviceAccount({ deviceId, selectedAccountId: accounts.spare.id, actor: 'operator' });
  const device = store.state.devices.find((entry) => entry.id === deviceId);
  assert.equal(device.selected_account_id, accounts.spare.id);
  assert.equal(device.account_failover, undefined);
});

test('a failover recorded after somebody moved the device is a no-op', async () => {
  const { store, accounts, deviceId } = await fleet();
  await store.configureDeviceAccount({ deviceId, selectedAccountId: accounts.spare.id, actor: 'operator' });
  const result = await store.failoverDeviceAccount({
    deviceId,
    homeAccountId: accounts.home.id,
    fromAccountId: accounts.home.id,
    toAccountId: accounts.backup.id,
  });
  assert.equal(result.outcome, 'moved_elsewhere');
  assert.equal(store.state.devices.find((entry) => entry.id === deviceId).selected_account_id, accounts.spare.id);
});

test('the failover setting is validated and audited', async () => {
  const { store, accounts } = await fleet({ backups: [] });
  await assert.rejects(
    store.setAccountFailover(accounts.home.id, { enabled: true, backupAccountIds: [] }),
    /at least one backup/,
  );
  await assert.rejects(
    store.setAccountFailover(accounts.home.id, { enabled: true, backupAccountIds: [accounts.home.id] }),
    /own backup/,
  );
  const codex = await store.addAccount({ provider: 'codex', alias: 'codex-peer', external: { kind: 'codex-credential', home: '/nonexistent' } });
  await assert.rejects(
    store.setAccountFailover(accounts.home.id, { enabled: true, backupAccountIds: [codex.id] }),
    /same provider/,
  );
  const bedrock = await store.addAccount({ provider: 'bedrock', alias: 'bedrock-peer', credential: { api_key: 'k' }, bedrock: { region: 'us-west-2', model_id: 'm' } });
  await assert.rejects(
    store.setAccountFailover(bedrock.id, { enabled: false, backupAccountIds: [] }),
    /Claude and Codex accounts only/,
  );
  await store.setAccountFailover(accounts.home.id, {
    enabled: true,
    backupAccountIds: [accounts.spare.id, accounts.backup.id, accounts.spare.id],
    actor: 'operator',
  });
  const stored = store.publicAccounts().find((entry) => entry.id === accounts.home.id).failover;
  assert.equal(stored.enabled, true);
  assert.deepEqual(stored.backup_account_ids, [accounts.spare.id, accounts.backup.id]);
  assert.ok(store.state.audit.some((entry) => entry.event === 'account_failover_updated' && entry.actor === 'operator'));
});

test('only an explicit rejected status counts as exhaustion', () => {
  assert.equal(claudeQuotaRejection(429, {}), null);
  assert.equal(claudeQuotaRejection(429, { 'anthropic-ratelimit-unified-status': 'allowed_warning' }), null);
  assert.equal(claudeQuotaRejection(200, exhaustedHeaders()), null);
  assert.deepEqual(claudeQuotaRejection(429, exhaustedHeaders('five_hour')), {
    claim: 'five_hour',
    resetsAtMs: RESET_SECONDS * 1000,
    scope: 'account',
  });
});

test('a refusal with both base windows open is scoped to the model', () => {
  assert.equal(claudeQuotaRejection(429, modelExhaustedHeaders()).scope, 'model');
  assert.equal(claudeQuotaRejection(429, {
    ...exhaustedHeaders('five_hour'),
    'anthropic-ratelimit-unified-5h-status': 'rejected',
    'anthropic-ratelimit-unified-7d-status': 'allowed',
  }).scope, 'account');
  assert.equal(claudeQuotaRejection(429, {
    ...exhaustedHeaders('seven_day'),
    'anthropic-ratelimit-unified-5h-status': 'allowed',
    'anthropic-ratelimit-unified-7d-status': 'rejected',
  }).scope, 'account');
  // Judged on usage credits alone: claude-atropos refused Fable this way
  // (claim `overage`, no 5h/7d status) while it kept answering Opus.
  assert.equal(claudeQuotaRejection(429, {
    'anthropic-ratelimit-unified-status': 'rejected',
    'anthropic-ratelimit-unified-representative-claim': 'overage',
    'anthropic-ratelimit-unified-reset': String(RESET_SECONDS),
    'anthropic-ratelimit-unified-overage-status': 'rejected',
    'anthropic-ratelimit-unified-overage-disabled-reason': 'org_spend_cap_reached',
  }).scope, 'model');
  assert.equal(claudeQuotaRejection(429, {
    ...exhaustedHeaders('five_hour'),
    'anthropic-ratelimit-unified-5h-status': 'rejected',
    'anthropic-ratelimit-unified-overage-status': 'rejected',
  }).scope, 'account', 'one base window reported rejected is the account');
  assert.equal(claudeModelFamily('claude-fable-5-1'), 'fable');
  assert.equal(claudeModelFamily('claude-opus-5-5[1m]'), 'opus');
  assert.equal(claudeModelFamily('deepseek-v4-flash'), null);
});

test('an overage refusal is cleared when the base windows recover', async () => {
  const exhaustion = new QuotaExhaustion();
  exhaustion.mark('overage-account', { resetsAtMs: Date.now() + 7 * 86_400_000, claim: 'overage' });
  const store = {
    accountById: () => ({ id: 'overage-account', provider: 'claude', status: 'healthy' }),
  };
  await recheckExhaustedAccounts({
    store,
    exhaustion,
    refreshUsage: async () => ({
      status: 'available',
      windows: [
        { kind: 'five_hour', remaining_percent: 98, resets_at: new Date(Date.now() + 3_600_000).toISOString() },
        { kind: 'weekly', remaining_percent: 60, resets_at: new Date(Date.now() + 86_400_000).toISOString() },
      ],
    }),
    now: Date.now() + 10 * 60_000,
  });
  assert.equal(exhaustion.exhausted('overage-account'), null,
    'a spend-cap refusal must not pin the account until its far-future overage reset');
});

test('a device returns home as soon as the home account is no longer exhausted', async () => {
  const { store, accounts, deviceId } = await fleet({ backups: ['backup'] });
  await store.failoverDeviceAccount({
    deviceId,
    homeAccountId: accounts.home.id,
    fromAccountId: accounts.home.id,
    toAccountId: accounts.backup.id,
    returnAfterMs: Date.now() + 7 * 86_400_000,
    reason: 'test',
  });
  const device = store.state.devices.find((entry) => entry.id === deviceId);
  const state = beginFailover({
    store,
    device,
    account: store.accountById(accounts.backup.id),
    exhaustion: new QuotaExhaustion(),
    usageSnapshotFor: () => ({
      status: 'available',
      windows: [
        { kind: 'five_hour', remaining_percent: 98 },
        { kind: 'weekly', remaining_percent: 60 },
      ],
    }),
  });
  assert.equal(state.account.id, accounts.home.id,
    'an early recovery outranks the reset the refusal announced');
});

test('a model-specific window does not disqualify a backup', () => {
  const later = new Date(Date.now() + 3_600_000).toISOString();
  assert.equal(usageShowsExhausted({ windows: [{ kind: 'fable_weekly', remaining_percent: 0, resets_at: later }] }), false);
  assert.equal(usageShowsExhausted({ windows: [{ kind: 'weekly', remaining_percent: 0, resets_at: later }] }), true);
  const earlier = new Date(Date.now() - 1000).toISOString();
  assert.equal(usageShowsExhausted({ windows: [{ kind: 'weekly', remaining_percent: 0, resets_at: earlier }] }), false,
    'a window past its reset is not exhausted any more');
});

test('an unreadable failover record reads as off', () => {
  assert.deepEqual(normalizeAccountFailover({ enabled: 'yes', backup_account_ids: 'x' }), { enabled: false, backup_account_ids: [] });
  const store = { accountById: () => ({ id: 'b', provider: 'claude', status: 'healthy' }) };
  assert.equal(chooseFailoverAccount({ store, homeAccount: { id: 'a', provider: 'claude', failover: null } }), null);
});

test('the upstream quota headers reach the client so it can say when the limit resets', { timeout: 20_000 }, async (t) => {
  const { store, deviceToken } = await fleet({ backups: [] });
  const { proxyUrl } = await harness(t, { store }, async (req, res) => {
    await readBody(req);
    res.writeHead(429, { ...exhaustedHeaders('seven_day'), 'x-internal-thing': 'not forwarded' });
    res.end(JSON.stringify({ type: 'error', error: { type: 'rate_limit_error', message: 'limit reached' } }));
  });

  const response = await new Promise((resolve, reject) => {
    const request = http.request(new URL(`${proxyUrl}/claude/v1/messages`), {
      method: 'POST',
      headers: { 'X-Api-Key': deviceToken, 'Content-Type': 'application/json', 'Content-Length': PAYLOAD.length },
    }, (res) => {
      res.resume();
      res.once('end', () => resolve({ status: res.statusCode, headers: res.headers }));
    });
    request.once('error', reject);
    request.end(PAYLOAD);
  });

  assert.equal(response.status, 429);
  assert.equal(response.headers['anthropic-ratelimit-unified-status'], 'rejected');
  assert.equal(response.headers['anthropic-ratelimit-unified-representative-claim'], 'seven_day');
  assert.equal(response.headers['anthropic-ratelimit-unified-reset'], String(RESET_SECONDS));
  assert.equal(response.headers['x-internal-thing'], undefined, 'the allowlist still holds for everything else');
});

// Chicago, 2026-10-18: claude-cheng was refused with a 19:30 reset, answered
// again at 17:00, and was still being skipped as a backup at 18:02.
test('an account that answers again is a backup again, whatever reset it announced', { timeout: 20_000 }, async (t) => {
  const { store, accounts, deviceToken } = await fleet({ backups: ['backup'] });
  const other = await store.issueDeviceCredential({ accountId: accounts.backup.id, memberLabel: 'o@example.com', deviceName: 'on-backup' });
  const exhaustion = new QuotaExhaustion();
  exhaustion.mark(accounts.backup.id, { resetsAtMs: Date.now() + 3 * 3_600_000 });
  const tokens = [];
  const { proxyUrl } = await harness(t, { store, exhaustion }, async (req, res) => {
    await readBody(req);
    tokens.push(bearer(req));
    if (bearer(req) === 'token-home') return refuse(res);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{}');
  });

  // A device already on the backup gets an answer from it...
  assert.equal((await post(`${proxyUrl}/claude/v1/messages`, other.token)).status, 200);
  assert.equal(exhaustion.exhausted(accounts.backup.id), null, 'the success clears the belief');
  // ...so the home account's next refusal moves there.
  const response = await post(`${proxyUrl}/claude/v1/messages`, deviceToken);
  assert.equal(response.status, 200);
  assert.deepEqual(tokens, ['token-backup', 'token-home', 'token-backup']);
});

test('a refused backup is not tried again until it resets, and the refusal is answered here', { timeout: 20_000 }, async (t) => {
  const { store, accounts, deviceToken } = await fleet({ backups: ['backup'] });
  const exhaustion = new QuotaExhaustion();
  exhaustion.mark(accounts.backup.id, { resetsAtMs: Date.now() + 3 * 3_600_000, claim: 'seven_day' });
  const tokens = [];
  const { proxyUrl } = await harness(t, { store, exhaustion }, async (req, res) => {
    await readBody(req);
    tokens.push(bearer(req));
    if (bearer(req) === 'token-home') return refuse(res);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{}');
  });

  // The home account is refused; the refused backup is not asked.
  assert.equal((await post(`${proxyUrl}/claude/v1/messages`, deviceToken)).status, 429);
  assert.deepEqual(tokens, ['token-home']);

  // Now both are known refused: the next request is answered without a round
  // trip, with the same rate-limit headers Claude Code reads.
  const cached = await post(`${proxyUrl}/claude/v1/messages`, deviceToken);
  assert.equal(cached.status, 429);
  assert.equal(cached.headers['x-gateway-cached-refusal'], '1');
  assert.equal(cached.headers['anthropic-ratelimit-unified-status'], 'rejected');
  assert.equal(cached.headers['anthropic-ratelimit-unified-reset'], String(RESET_SECONDS));
  assert.equal(JSON.parse(cached.body).error.type, 'rate_limit_error');
  assert.deepEqual(tokens, ['token-home'], 'nothing reached the upstream');

  // A fresh usage reading shows the backup back early: it is used again.
  await recheckExhaustedAccounts({
    store,
    exhaustion,
    refreshUsage: async (id) => ({
      status: 'available',
      windows: [{ kind: 'weekly', remaining_percent: id === accounts.backup.id ? 40 : 0 }],
    }),
    now: Date.now() + 10 * 60_000,
  });
  assert.equal(exhaustion.exhausted(accounts.backup.id), null);
  assert.equal((await post(`${proxyUrl}/claude/v1/messages`, deviceToken)).status, 200);
  assert.deepEqual(tokens, ['token-home', 'token-backup'], 'the refused home account is not asked again either');
});

test('with failover off, a refused account is answered here until it resets', { timeout: 20_000 }, async (t) => {
  const { store, deviceToken } = await fleet({ failoverEnabled: false });
  const tokens = [];
  const { proxyUrl } = await harness(t, { store }, async (req, res) => {
    await readBody(req);
    tokens.push(bearer(req));
    refuse(res);
  });

  assert.equal((await post(`${proxyUrl}/claude/v1/messages`, deviceToken)).status, 429);
  const again = await post(`${proxyUrl}/claude/v1/messages`, deviceToken);
  assert.equal(again.status, 429);
  assert.equal(again.headers['x-gateway-cached-refusal'], '1');
  assert.deepEqual(tokens, ['token-home'], 'one refusal is enough to know');
});

test('a backup only the usage reading shows used up is still a last resort', { timeout: 20_000 }, async (t) => {
  const { store, accounts, deviceToken } = await fleet({ backups: ['backup'] });
  const usageSnapshotFor = (id) => (id === accounts.backup.id
    ? { windows: [{ kind: 'weekly', remaining_percent: 0, resets_at: new Date(Date.now() + 3_600_000).toISOString() }] }
    : null);
  const tokens = [];
  const { proxyUrl } = await harness(t, { store, usageSnapshotFor }, async (req, res) => {
    await readBody(req);
    tokens.push(bearer(req));
    if (bearer(req) === 'token-home') return refuse(res);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{}');
  });

  // An hour-old reading is not a refusal, and nothing better is left.
  assert.equal((await post(`${proxyUrl}/claude/v1/messages`, deviceToken)).status, 200);
  assert.deepEqual(tokens, ['token-home', 'token-backup']);
});

test('only a usage reading that clearly shows quota left clears a refusal', () => {
  const available = (windows) => ({ status: 'available', windows });
  assert.equal(usageShowsRecovered(available([{ kind: 'weekly', remaining_percent: 30 }]), { provider: 'claude', claim: 'seven_day' }), true);
  assert.equal(usageShowsRecovered(available([{ kind: 'weekly', remaining_percent: 0.5 }]), { provider: 'claude', claim: 'seven_day' }), false, 'a rounding of the limit is not a recovery');
  assert.equal(usageShowsRecovered(available([{ kind: 'weekly', remaining_percent: 30 }]), { provider: 'claude', claim: 'five_hour' }), false, 'the window that refused is the one that counts');
  assert.equal(usageShowsRecovered(available([{ kind: 'weekly', remaining_percent: 30 }]), { provider: 'claude', claim: 'seven_day_opus' }), false, 'a claim the poll cannot see waits for its reset');
  assert.equal(usageShowsRecovered({ status: 'stale', windows: [{ kind: 'weekly', remaining_percent: 30 }] }, { provider: 'claude', claim: 'seven_day' }), false);
  assert.equal(usageShowsRecovered(available([{ kind: 'primary', remaining_percent: 12 }]), { provider: 'codex' }), true);
  assert.equal(usageShowsRecovered(available([{ kind: 'weekly', remaining_percent: 0 }]), { provider: 'codex' }), false);
});

test('a refused account is re-checked at most every few minutes', async () => {
  const exhaustion = new QuotaExhaustion();
  const start = Date.now();
  exhaustion.mark('a', { resetsAtMs: start + 3_600_000, claim: 'seven_day' }, start);
  const reads = [];
  const store = { accountById: (id) => ({ id, provider: 'claude' }) };
  const refreshUsage = async (id) => { reads.push(id); return { status: 'available', windows: [{ kind: 'weekly', remaining_percent: 0 }] }; };
  await recheckExhaustedAccounts({ store, exhaustion, refreshUsage, now: start + 60_000 });
  assert.deepEqual(reads, [], 'not straight after the refusal');
  await recheckExhaustedAccounts({ store, exhaustion, refreshUsage, now: start + 6 * 60_000 });
  await recheckExhaustedAccounts({ store, exhaustion, refreshUsage, now: start + 7 * 60_000 });
  assert.deepEqual(reads, ['a'], 'once per interval');
  assert.ok(exhaustion.exhausted('a', start + 7 * 60_000), 'still used up, so still skipped');
});

test('before sending, only a backup believed usable is moved to', { timeout: 20_000 }, async (t) => {
  const { store, accounts, deviceToken } = await fleet({ backups: ['backup'] });
  const exhaustion = new QuotaExhaustion();
  exhaustion.mark(accounts.home.id, { resetsAtMs: Date.now() + 3_600_000 });
  exhaustion.mark(accounts.backup.id, { resetsAtMs: Date.now() + 3_600_000 });
  const tokens = [];
  const { proxyUrl } = await harness(t, { store, exhaustion }, async (req, res) => {
    await readBody(req);
    tokens.push(bearer(req));
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{}');
  });

  const response = await post(`${proxyUrl}/claude/v1/messages`, deviceToken);

  assert.equal(response.status, 200);
  assert.deepEqual(tokens, ['token-home'], 'the account the device is on is tried, not a guess at another');
  assert.equal(exhaustion.exhausted(accounts.home.id), null, 'and its success is believed');
});

test('a usage reading older than the last success does not count as exhausted', () => {
  const exhaustion = new QuotaExhaustion();
  const later = new Date(Date.now() + 3_600_000).toISOString();
  const snapshot = {
    fetched_at: new Date(Date.now() - 60_000).toISOString(),
    windows: [{ kind: 'five_hour', remaining_percent: 0, resets_at: later }],
  };
  assert.equal(knownExhausted('a', { exhaustion, snapshot }), true);
  exhaustion.succeeded('a');
  assert.equal(knownExhausted('a', { exhaustion, snapshot }), false);
  assert.equal(usageExhaustedUntil(snapshot), Date.parse(later));
});

test('a device moved off an account the usage reading shows exhausted returns when that reading says', { timeout: 20_000 }, async (t) => {
  const { store, accounts, deviceToken, deviceId } = await fleet({ backups: ['backup'] });
  const resetsAt = new Date(Date.now() + 5 * 3_600_000);
  resetsAt.setMilliseconds(0);
  const usageSnapshotFor = (id) => (id === accounts.home.id
    ? { fetched_at: new Date().toISOString(), windows: [{ kind: 'weekly', remaining_percent: 0, resets_at: resetsAt.toISOString() }] }
    : null);
  const { proxyUrl } = await harness(t, { store, usageSnapshotFor }, async (req, res) => {
    await readBody(req);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{}');
  });

  await post(`${proxyUrl}/claude/v1/messages`, deviceToken);
  await settled(store);

  const device = store.state.devices.find((entry) => entry.id === deviceId);
  assert.equal(device.selected_account_id, accounts.backup.id);
  assert.equal(device.account_failover.return_after, resetsAt.toISOString(), 'not a guessed quarter of an hour');
});

// Chicago, 2026-10-25 14:17: one Fable request refused on claude-shawn
// (`seven_day_overage_included`, Fable's weekly allowance) was taken for the
// whole account, so shawn was skipped as everybody's backup until 10-31 with
// its five-hour window unused — and on 10-26 a device whose account ran out of
// its five-hour window had nowhere left to go.
test('a model-scoped refusal moves only that request and leaves the account a backup', { timeout: 20_000 }, async (t) => {
  const { store, accounts, deviceToken, deviceId } = await fleet({ backups: ['backup'] });
  await store.setAccountFailover(accounts.backup.id, {
    enabled: true, backupAccountIds: [accounts.home.id], actor: 'test',
  });
  const onBackup = await store.issueDeviceCredential({
    accountId: accounts.backup.id, memberLabel: 'o@example.com', deviceName: 'on-backup',
  });
  const seen = [];
  const { proxyUrl, exhaustion } = await harness(t, { store }, async (req, res) => {
    const { model } = JSON.parse(await readBody(req));
    seen.push(`${bearer(req)}:${model}`);
    if (bearer(req) === 'token-backup' && /fable/.test(model)) return refuse(res, modelExhaustedHeaders());
    if (bearer(req) === 'token-home' && /opus/.test(model) && seen.length > 2) return refuse(res, {
      ...exhaustedHeaders('five_hour'),
      'anthropic-ratelimit-unified-5h-status': 'rejected',
      'anthropic-ratelimit-unified-7d-status': 'allowed',
    });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ served_by: bearer(req) }));
  });

  // A Fable turn on the backup's own device is refused there: that is all
  // that is known, and only Fable is avoided on it.
  const fable = await post(`${proxyUrl}/claude/v1/messages`, onBackup.token, messagesBody('claude-fable-5-1'));
  assert.equal(fable.status, 200, 'the Fable turn is carried by an account with Fable left');
  assert.equal(JSON.parse(fable.body).served_by, 'token-home');
  assert.equal(exhaustion.exhausted(accounts.backup.id), null, 'the account itself is not exhausted');
  assert.ok(exhaustion.modelExhausted(accounts.backup.id, 'fable'));
  await settled(store);
  const backupDevice = store.state.devices.find((entry) => entry.id === onBackup.device.id);
  assert.equal(backupDevice.selected_account_id, accounts.backup.id, 'a model refusal does not move the device');
  assert.equal(backupDevice.account_failover ?? null, null);

  // The backup still answers other models...
  const opusOnBackup = await post(`${proxyUrl}/claude/v1/messages`, onBackup.token, messagesBody('claude-opus-5-5'));
  assert.equal(JSON.parse(opusOnBackup.body).served_by, 'token-backup');

  // ...so when the home account's five-hour window runs out, the backup takes over.
  const moved = await post(`${proxyUrl}/claude/v1/messages`, deviceToken, messagesBody('claude-opus-5-5'));
  assert.equal(moved.status, 200);
  assert.equal(JSON.parse(moved.body).served_by, 'token-backup');
  assert.deepEqual(seen, [
    'token-backup:claude-fable-5-1',
    'token-home:claude-fable-5-1',
    'token-backup:claude-opus-5-5',
    'token-home:claude-opus-5-5',
    'token-backup:claude-opus-5-5',
  ]);
  await settled(store);
  const device = store.state.devices.find((entry) => entry.id === deviceId);
  assert.equal(device.selected_account_id, accounts.backup.id, 'an account-wide refusal still moves the device');
});

test('a model refusal with nowhere to go is replayed for that model only', { timeout: 20_000 }, async (t) => {
  const { store, deviceToken } = await fleet({ failoverEnabled: false });
  const seen = [];
  const { proxyUrl } = await harness(t, { store }, async (req, res) => {
    const { model } = JSON.parse(await readBody(req));
    seen.push(model);
    if (/fable/.test(model)) return refuse(res, modelExhaustedHeaders());
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{}');
  });

  assert.equal((await post(`${proxyUrl}/claude/v1/messages`, deviceToken, messagesBody('claude-fable-5-1'))).status, 429);
  assert.equal((await post(`${proxyUrl}/claude/v1/messages`, deviceToken, messagesBody('claude-sonnet-5-5'))).status, 200,
    'the account keeps answering other models');
  assert.deepEqual(seen, ['claude-fable-5-1', 'claude-sonnet-5-5']);
});

test('a request whose model is known goes around a model refusal before sending', async () => {
  const { store, accounts, deviceId } = await fleet({ backups: ['backup', 'spare'] });
  const exhaustion = new QuotaExhaustion();
  exhaustion.markModel(accounts.home.id, 'fable', {
    resetsAtMs: Date.now() + 86_400_000,
    reply: { headers: modelExhaustedHeaders(), body: Buffer.from('{}') },
  });
  const device = store.state.devices.find((entry) => entry.id === deviceId);
  const later = new Date(Date.now() + 86_400_000).toISOString();
  const usageSnapshotFor = (id) => (id === accounts.backup.id
    ? { status: 'available', windows: [{ kind: 'fable_weekly', remaining_percent: 0, resets_at: later }] }
    : null);
  const begin = (family) => beginFailover({
    store, device, account: store.accountById(accounts.home.id), exhaustion, usageSnapshotFor, family,
  });

  const fable = begin('fable');
  assert.equal(fable.account.id, accounts.spare.id, 'a backup whose usage shows no Fable left is passed over');
  assert.equal(fable.accountWide, false);
  assert.equal(fable.refusal, null);
  fable.recordMove();
  await settled(store);
  assert.equal(store.state.devices.find((entry) => entry.id === deviceId).selected_account_id, accounts.home.id,
    'the device is not moved for one model');

  assert.equal(begin('opus').account.id, accounts.home.id, 'other models stay on the account');
});

test('a model refusal is cleared once its own window shows room again', async () => {
  const exhaustion = new QuotaExhaustion();
  exhaustion.markModel('acct', 'fable', { resetsAtMs: Date.now() + 5 * 86_400_000, claim: 'seven_day_overage_included' });
  const store = { accountById: () => ({ id: 'acct', provider: 'claude', status: 'healthy' }) };
  const reading = (fable) => async () => ({
    status: 'available',
    windows: [
      { kind: 'five_hour', remaining_percent: 100 },
      { kind: 'weekly', remaining_percent: 40 },
      { kind: 'fable_weekly', remaining_percent: fable },
    ],
  });
  await recheckExhaustedAccounts({ store, exhaustion, refreshUsage: reading(0), now: Date.now() + 10 * 60_000 });
  assert.ok(exhaustion.modelExhausted('acct', 'fable'), 'the base windows having room says nothing about Fable');
  await recheckExhaustedAccounts({ store, exhaustion, refreshUsage: reading(30), now: Date.now() + 20 * 60_000 });
  assert.equal(exhaustion.modelExhausted('acct', 'fable'), null);
});

function revoked(res) {
  res.writeHead(401, { 'content-type': 'application/json' });
  res.end(JSON.stringify({
    type: 'error',
    error: { type: 'authentication_error', message: 'OAuth token revoked. Please log in again.' },
  }));
}

// Chicago, 2026-11-14: a device was sent back to an account whose token had
// been revoked, and every request after that was a 401 the chain never caught.
test('a revoked credential is replaced mid-request and the device moves off it', { timeout: 20_000 }, async (t) => {
  const { store, accounts, deviceToken, deviceId } = await fleet();
  const seen = [];
  const { proxyUrl, exhaustion } = await harness(t, { store }, async (req, res) => {
    const body = await readBody(req);
    seen.push({ token: bearer(req), body });
    if (bearer(req) === 'token-home') return revoked(res);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ served_by: bearer(req) }));
  });

  const response = await post(`${proxyUrl}/claude/v1/messages`, deviceToken);

  assert.equal(response.status, 200, 'the 401 must not reach the client while a backup can answer');
  assert.equal(JSON.parse(response.body).served_by, 'token-backup');
  assert.deepEqual(seen.map((entry) => entry.token), ['token-home', 'token-backup']);
  assert.ok(seen[1].body.equals(PAYLOAD), 'the backup must receive the identical body');
  assert.equal(exhaustion.exhausted(accounts.home.id), null, 'a rejected credential is not exhaustion');

  await settled(store);
  assert.equal(store.accountById(accounts.home.id).status, 'unhealthy');
  const device = store.state.devices.find((entry) => entry.id === deviceId);
  assert.equal(device.selected_account_id, accounts.backup.id);
  assert.equal(device.account_failover.home_account_id, accounts.home.id);
  assert.ok(store.state.audit.some((entry) => entry.event === 'device_account_failover'
    && entry.reason === 'credential rejected on claude-home'));
});

test('a device is not sent back to a home account marked unhealthy, whenever its reset was', { timeout: 20_000 }, async (t) => {
  const { store, accounts, deviceToken, deviceId } = await fleet();
  await store.failoverDeviceAccount({
    deviceId,
    homeAccountId: accounts.home.id,
    fromAccountId: accounts.home.id,
    toAccountId: accounts.backup.id,
    returnAfterMs: Date.now() - 1000,
  });
  await store.recordUsageCredentialAnswer(accounts.home.id, { rejected: true });
  const tokens = [];
  const { proxyUrl } = await harness(t, { store }, async (req, res) => {
    await readBody(req);
    tokens.push(bearer(req));
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{}');
  });

  await post(`${proxyUrl}/claude/v1/messages`, deviceToken);

  assert.deepEqual(tokens, ['token-backup']);
  await settled(store);
  assert.equal(
    store.state.devices.find((entry) => entry.id === deviceId).selected_account_id,
    accounts.backup.id,
  );
});

test('with failover off a 401 reaches the client and marks the account unhealthy', { timeout: 20_000 }, async (t) => {
  const { store, accounts, deviceToken } = await fleet({ failoverEnabled: false });
  const tokens = [];
  const { proxyUrl } = await harness(t, { store }, async (req, res) => {
    await readBody(req);
    tokens.push(bearer(req));
    revoked(res);
  });

  const response = await post(`${proxyUrl}/claude/v1/messages`, deviceToken);

  assert.equal(response.status, 401);
  assert.deepEqual(tokens, ['token-home']);
  await settled(store);
  assert.equal(store.accountById(accounts.home.id).status, 'unhealthy');
});

test('a 403 is passed through without trying a backup', { timeout: 20_000 }, async (t) => {
  const { store, deviceToken } = await fleet();
  const tokens = [];
  const { proxyUrl } = await harness(t, { store }, async (req, res) => {
    await readBody(req);
    tokens.push(bearer(req));
    res.writeHead(403, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ type: 'error', error: { type: 'permission_error', message: 'no' } }));
  });

  const response = await post(`${proxyUrl}/claude/v1/messages`, deviceToken);

  assert.equal(response.status, 403);
  assert.deepEqual(tokens, ['token-home']);
});

// Chicago, 2026-11-17: agent-workstation-2 was switched by hand from its own
// account (which had a chain) to one without a chain, and stopped at "limit
// reached" when that account's five-hour window ran out.
test('a device switched by hand to an account without a chain keeps the chain of the account it was issued for', { timeout: 20_000 }, async (t) => {
  const { store, accounts, deviceToken, deviceId } = await fleet();
  await store.configureDeviceAccount({ deviceId, selectedAccountId: accounts.spare.id, actor: 'admin:test' });
  const tokens = [];
  const { proxyUrl } = await harness(t, { store }, async (req, res) => {
    await readBody(req);
    tokens.push(bearer(req));
    if (bearer(req) === 'token-spare') return refuse(res, exhaustedHeaders('five_hour'));
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ served_by: bearer(req) }));
  });

  const response = await post(`${proxyUrl}/claude/v1/messages`, deviceToken);

  assert.equal(response.status, 200, 'the limit must not reach the client while the inherited chain has room');
  assert.equal(JSON.parse(response.body).served_by, 'token-backup');
  assert.deepEqual(tokens, ['token-spare', 'token-backup']);
  await settled(store);
  const device = store.state.devices.find((entry) => entry.id === deviceId);
  assert.equal(device.selected_account_id, accounts.backup.id);
  assert.equal(device.account_failover.home_account_id, accounts.spare.id, 'it returns to the account it was switched to');
});

test('the inherited chain follows the account\'s own chain, without repeats or the account itself', async () => {
  const { store, accounts, deviceId } = await fleet({ backups: ['backup', 'spare'] });
  await store.setAccountFailover(accounts.spare.id, {
    enabled: true,
    backupAccountIds: [accounts.home.id, accounts.backup.id],
    actor: 'test',
  });
  const device = store.state.devices.find((entry) => entry.id === deviceId);

  assert.deepEqual(
    deviceFailoverChain(store, device, accounts.spare),
    { enabled: true, backup_account_ids: [accounts.home.id, accounts.backup.id] },
  );
  assert.deepEqual(
    deviceFailoverChain(store, device, store.accountById(accounts.home.id)),
    { enabled: true, backup_account_ids: [accounts.backup.id, accounts.spare.id] },
    'on the account it was issued for, a device has just that account\'s chain',
  );
});

test('a chain switched off is not inherited', async () => {
  const { store, accounts, deviceId } = await fleet({ failoverEnabled: false });
  const device = store.state.devices.find((entry) => entry.id === deviceId);

  assert.deepEqual(deviceFailoverChain(store, device, accounts.spare), { enabled: false, backup_account_ids: [] });
});

test('the response names the Claude account that served it after failover', { timeout: 20_000 }, async (t) => {
  const { store, accounts, deviceToken } = await fleet();
  const { proxyUrl } = await harness(t, { store }, async (req, res) => {
    await readBody(req);
    if (bearer(req) === 'token-home') return refuse(res);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
  });

  const response = await post(`${proxyUrl}/claude/v1/messages`, deviceToken);
  assert.equal(response.status, 200);
  assert.equal(response.headers['x-gateway-account-alias'], 'claude-backup');
  assert.equal(response.headers['x-gateway-account-id'], accounts.backup.id);
  assert.equal(response.headers['x-gateway-account-plan'], undefined, 'the Claude usage poll reports no plan');
  assert.ok(!JSON.stringify(response.headers).includes('token-backup'));
});
