import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { AccountConcurrency, accountLimits, normalizeAccountConcurrency } from '../lib/account-concurrency.js';
import { QuotaExhaustion } from '../lib/account-failover.js';
import { normalizeModelBlockRules } from '../lib/model-block-rules.js';
import { handleClaudeProxy } from '../lib/proxy.js';

const body = '{"model":"claude-opus-5","messages":[]}';
const quota = {
  'anthropic-ratelimit-unified-status': 'rejected',
  'anthropic-ratelimit-unified-representative-claim': 'seven_day',
  'anthropic-ratelimit-unified-7d-status': 'rejected',
  'anthropic-ratelimit-unified-reset': String(Math.floor(Date.now() / 1000) + 3600),
};

async function until(predicate) {
  const deadline = Date.now() + 4500;
  while (!predicate()) {
    assert.ok(Date.now() < deadline, `timed out: ${predicate}`);
    await delay(5);
  }
}

async function listen(context, handler) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  context.after(() => {
    server.close();
    server.closeAllConnections();
  });
  return `http://127.0.0.1:${server.address().port}`;
}

async function fixture(context, respond, options = {}) {
  const concurrency = new AccountConcurrency();
  const exhaustion = new QuotaExhaustion();
  const device = { id: context.name, account_id: 'home', blocked_account_ids: ['blocked'] };
  const ids = ['blocked', 'home', 'backup', 'spare'];
  const accounts = Object.fromEntries(ids.map((id) => [id, { id, alias: id, provider: 'claude', status: 'healthy' }]));
  const settings = normalizeAccountConcurrency({
    enabled: true, default_limit: 1, wait_seconds: 8, spill_seconds: 0,
    accounts: Object.fromEntries(ids.slice(0, 3).map((id) => [id, { balanced: true }])),
    ...options,
  });
  const calls = [];
  const metrics = [];
  const moves = [];
  const store = {
    deviceByToken: () => device,
    accountById: (id) => accounts[id],
    accountCredential: (id) => ({ oauth_token: id }),
    accountConcurrencySettings: () => settings,
    markDeviceSeen: async () => {},
    updateAccountHealth: async () => {},
    failoverDeviceAccount: (move) => moves.push(move),
    failbackDeviceAccount: (move) => moves.push(move),
  };
  const upstreamBaseUrl = await listen(context, (req, res) => {
    const id = req.headers.authorization.slice(7);
    calls.push(id);
    respond(req, res, id, calls.length);
  });
  const url = await listen(context, (req, res) => handleClaudeProxy(req, res, {
    store, concurrency, exhaustion, upstreamBaseUrl, requestMetrics: { enqueueRequest: (row) => metrics.push(row) },
  }));
  const start = ({ payload = body, headers = {}, path = 'messages', partial = false } = {}) => {
    const request = http.request(`${url}/claude/v1/${path}`, {
      method: 'POST', agent: false, headers: { 'x-api-key': 'device', 'content-type': 'application/json', ...headers },
    });
    const done = new Promise((resolve, reject) => {
      request.once('error', reject);
      request.once('response', (response) => {
        let text = '';
        response.on('data', (chunk) => { text += chunk; });
        response.once('end', () => resolve({ status: response.statusCode, headers: response.headers, text }));
      });
    });
    if (partial) request.write(payload);
    else request.end(payload);
    return { request, done };
  };
  const hold = (accountId) => concurrency.tryAcquire({
    accountId, deviceId: 'other', limitsFor: (id) => accountLimits(settings, id),
  });
  const load = (id = 'home') => concurrency.snapshot(id);
  return { start, hold, load, calls, metrics, accounts, settings, store, moves, device, exhaustion, concurrency };
}

test('a burst drains completely without exceeding the upstream cap', async (context) => {
  let active = 0;
  let peak = 0;
  const gateway = await fixture(context, (req, res) => {
    req.resume();
    peak = Math.max(peak, ++active);
    res.once('finish', () => { active -= 1; });
    setTimeout(() => res.end('{}'), 30);
  }, { default_limit: 2 });
  const responses = Array.from({ length: 12 }, () => gateway.start().done);
  await until(() => gateway.load().waiting > 0);
  assert.ok((await Promise.all(responses)).every((result) => result.status === 200));
  assert.equal(peak, 2);
  assert.equal(gateway.load().active, 0);
  assert.equal(gateway.load().waiting, 0);
});

test('disconnect while queued with a small body leaves the queue at once', async (context) => {
  const gateway = await fixture(context, (req, res) => res.end());
  const busy = gateway.hold('home');
  const client = gateway.start({ payload: 'x'.repeat(10) });
  client.done.catch(() => {});
  await until(() => gateway.load().waiting === 1);
  client.request.destroy();
  await until(() => gateway.metrics.some((row) => row.outcome === 'client_disconnected'));
  assert.equal(gateway.load().waiting, 0);
  busy.release();
  assert.equal(gateway.load().active, 0);
  assert.deepEqual(gateway.calls, []);
});

test('a queued client is never sent an interim response', async (context) => {
  const gateway = await fixture(context, (req, res) => res.end('ok'));
  const busy = gateway.hold('home');
  const client = gateway.start({ payload: 'x'.repeat(1300000) });
  let interim = 0;
  client.request.on('information', () => { interim += 1; });
  await until(() => gateway.load().waiting === 1);
  await delay(1200);
  busy.release();
  assert.equal((await client.done).status, 200);
  assert.equal(interim, 0);
});

test('a slot freed just after a large queued client disconnects never sends upstream', async (context) => {
  const gateway = await fixture(context, (req, res) => res.end());
  const busy = gateway.hold('home');
  const client = gateway.start({ payload: 'x'.repeat(1300000) });
  client.done.catch(() => {});
  await until(() => gateway.load().waiting === 1);
  client.request.destroy();
  await delay(20);
  busy.release();
  await until(() => gateway.metrics.length > 0);
  assert.deepEqual(gateway.calls, []);
  assert.equal(gateway.metrics[0].outcome, 'client_disconnected');
  assert.equal(gateway.load().active, 0);
});

test('a large live upload resumes intact when the queue clears', async (context) => {
  const payload = JSON.stringify({ model: 'claude-opus-5', text: 'x'.repeat(1300000) });
  const gateway = await fixture(context, (req, res) => {
    let received = '';
    req.on('data', (chunk) => { received += chunk; });
    req.on('end', () => res.end(received === payload ? 'intact' : 'corrupt'));
  });
  const busy = gateway.hold('home');
  const client = gateway.start({ payload });
  await until(() => gateway.load().waiting === 1);
  await delay(20);
  busy.release();
  assert.equal((await client.done).text, 'intact');
  assert.equal(gateway.load().active, 0);
});

for (const reason of ['timeout', 'full']) {
  test(`queue ${reason} is a local 429, not exhaustion`, async (context) => {
    const gateway = await fixture(context, (req, res) => res.end(),
      reason === 'full' ? { max_waiting: 0 } : { wait_seconds: 1 });
    const busy = gateway.hold('home');
    const result = await gateway.start().done;
    assert.equal(result.status, 429);
    assert.equal(result.headers['x-gateway-queue'], reason);
    assert.ok(Number(result.headers['retry-after']) > 0);
    assert.equal(result.headers.connection, 'close');
    assert.equal(JSON.parse(result.text).error.type, 'rate_limit_error');
    assert.equal(gateway.metrics[0].outcome, `queue_${reason}`);
    assert.ok(!gateway.exhaustion.exhausted('home'));
    assert.deepEqual(gateway.calls, []);
    busy.release();
  });
}

test('upstream failure, 413, model block and streaming disconnect leave no slot', async (context) => {
  const gateway = await fixture(context, (req, res, id, attempt) => {
    req.resume();
    if (attempt === 1) res.destroy();
    else res.write('streaming');
  });
  assert.equal((await gateway.start().done).status, 502);
  assert.equal(gateway.load().active, 0);
  assert.equal((await gateway.start({ headers: { 'content-length': 34000000 } }).done).status, 413);
  assert.equal(gateway.load().active, 0);
  gateway.store.modelBlockRules = () => normalizeModelBlockRules([{
    id: 'opus', enabled: true, patterns: ['claude-opus-5'], message_en: 'blocked', message_zh: '不可用',
  }]);
  assert.equal((await gateway.start().done).status, 403);
  assert.equal(gateway.load().active, 0);
  delete gateway.store.modelBlockRules;
  const client = gateway.start();
  client.done.catch(() => {});
  await new Promise((resolve) => client.request.once('response', resolve));
  assert.equal(gateway.load().active, 1);
  client.request.destroy();
  await until(() => gateway.load().active === 0);
});

test('529 and 503 retries hold the same slot and count one start', async (context) => {
  const gateway = await fixture(context, (req, res, id, attempt) => {
    req.resume();
    assert.equal(gateway.load().active, 1);
    res.writeHead([529, 503, 200][attempt - 1], { 'retry-after': '0' }).end('{}');
  });
  assert.equal((await gateway.start().done).status, 200);
  assert.equal(gateway.calls.length, 3);
  assert.equal(gateway.load().last_minute, 1);
  assert.equal(gateway.load().active, 0);
});

test('quota moves the slot before replaying the complete unfinished upload with fresh credentials', async (context) => {
  let received = '';
  const gateway = await fixture(context, (req, res, id) => {
    if (id === 'home') return res.writeHead(429, quota).end('{}');
    req.on('data', (chunk) => { received += chunk; });
    req.on('end', () => res.end('{}'));
  });
  gateway.accounts.home.failover = { enabled: true, backup_account_ids: ['backup'] };
  const busy = gateway.hold('backup');
  const client = gateway.start({ partial: true, payload: body.slice(0, 20) });
  await until(() => gateway.load('backup').waiting === 1);
  assert.equal(gateway.load().active, 0);
  gateway.store.accountCredential = () => ({ oauth_token: 'refreshed' });
  busy.release();
  await until(() => gateway.load('backup').active === 1);
  client.request.end(body.slice(20));
  assert.equal((await client.done).status, 200);
  assert.equal(received, body);
  assert.deepEqual(gateway.calls, ['home', 'refreshed']);
  assert.equal(gateway.load('backup').active, 0);
});

test('burst 429 passes through unchanged when the backup is full', async (context) => {
  const gateway = await fixture(context, (req, res) => res.writeHead(429, { 'retry-after': '7' }).end('busy'));
  gateway.accounts.home.failover = { enabled: true, backup_account_ids: ['backup'] };
  const busy = gateway.hold('backup');
  const result = await gateway.start().done;
  assert.equal(result.status, 429);
  assert.equal(result.text, 'busy');
  assert.equal(result.headers['retry-after'], '7');
  assert.equal(gateway.load().active, 0);
  assert.deepEqual(gateway.calls, ['home']);
  busy.release();
});

test('disconnect during quota failover cancels the backup wait', async (context) => {
  const gateway = await fixture(context, (req, res) => res.writeHead(429, quota).end('{}'));
  gateway.accounts.home.failover = { enabled: true, backup_account_ids: ['backup'] };
  const busy = gateway.hold('backup');
  const client = gateway.start({ partial: true });
  client.done.catch(() => {});
  await until(() => gateway.load('backup').waiting === 1);
  client.request.destroy();
  await until(() => gateway.load('backup').waiting === 0);
  busy.release();
  assert.equal(gateway.load().active, 0);
  assert.equal(gateway.load('backup').active, 0);
  assert.equal(gateway.metrics.at(-1).outcome, 'client_disconnected');
  assert.deepEqual(gateway.calls, ['home']);
});

test('an oversized upload after waiting for a quota backup cannot replay', async (context) => {
  const gateway = await fixture(context, (req, res) => res.writeHead(429, quota).end('{}'));
  gateway.accounts.home.failover = { enabled: true, backup_account_ids: ['backup'] };
  const busy = gateway.hold('backup');
  const client = gateway.start({ partial: true });
  await until(() => gateway.load('backup').waiting === 1);
  client.request.end(Buffer.alloc(32 * 1024 * 1024));
  busy.release();
  assert.equal((await client.done).status, 413);
  assert.equal(gateway.load().active, 0);
  assert.equal(gateway.load('backup').active, 0);
  assert.deepEqual(gateway.calls, ['home']);
});

test('preflight moves the slot if a pool member runs out while queued', async (context) => {
  const gateway = await fixture(context, (req, res, id) => res.end(id), { balance_enabled: true });
  const home = gateway.hold('home');
  const backup = gateway.hold('backup');
  const client = gateway.start();
  await until(() => gateway.load().waiting === 1);
  gateway.exhaustion.mark('home');
  home.release();
  await until(() => gateway.load().last_minute === 2 && gateway.load().active === 0);
  assert.equal(gateway.load('backup').waiting, 1);
  backup.release();
  assert.equal((await client.done).text, 'backup');
  assert.deepEqual(gateway.calls, ['backup']);
  assert.deepEqual(gateway.moves, []);
  assert.equal(gateway.load('backup').active, 0);
});

test('pool balances, sticks by session and agent, spills, skips blocked accounts and never moves the device', async (context) => {
  const gateway = await fixture(context, (req, res, id) => res.end(id), { balance_enabled: true });
  const before = structuredClone(gateway.device);
  const headers = { 'x-claude-code-session-id': 'session', 'x-claude-code-agent-id': 'agent' };
  const home = gateway.hold('home');
  assert.equal((await gateway.start({ headers }).done).text, 'backup');
  home.release();
  assert.equal((await gateway.start({ headers }).done).text, 'backup');
  assert.equal((await gateway.start({ headers: { ...headers, 'x-claude-code-agent-id': 'other' } }).done).text, 'home');
  const backup = gateway.hold('backup');
  gateway.settings.spill_seconds = 1;
  const spilled = gateway.start({ headers });
  await until(() => gateway.load('backup').waiting === 1);
  assert.equal((await spilled.done).text, 'home');
  backup.release();
  assert.deepEqual(gateway.device, before);
  assert.deepEqual(gateway.moves, []);
  assert.ok(!gateway.calls.includes('blocked'));
});

test('pool quota failover walks members then the home chain without persisting a move', async (context) => {
  const gateway = await fixture(context, (req, res, id) => {
    if (id === 'spare') res.end(id);
    else res.writeHead(429, quota).end('{}');
  }, { balance_enabled: true });
  gateway.accounts.home.failover = { enabled: true, backup_account_ids: ['blocked', 'backup', 'spare'] };
  const headers = { 'x-claude-code-session-id': 'sticky' };
  assert.equal((await gateway.start({ headers }).done).text, 'spare');
  assert.deepEqual(gateway.calls, ['home', 'backup', 'spare']);
  assert.deepEqual(gateway.moves, []);
  assert.equal(gateway.concurrency.sessionAccount(`${gateway.device.id}\nsticky\n`), 'spare');
  for (const id of gateway.calls) assert.equal(gateway.load(id).active, 0);
});

test('balancing off waits for home; token counting bypasses admission', async (context) => {
  const gateway = await fixture(context, (req, res, id) => res.end(id));
  const busy = gateway.hold('home');
  const client = gateway.start();
  await until(() => gateway.load().waiting === 1);
  assert.equal((await gateway.start({ path: 'messages/count_tokens' }).done).text, 'home');
  assert.equal(gateway.load().last_minute, 1);
  busy.release();
  assert.equal((await client.done).text, 'home');
});
