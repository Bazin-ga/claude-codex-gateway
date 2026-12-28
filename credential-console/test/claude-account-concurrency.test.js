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
  const start = ({ payload = body, headers = {}, path = 'messages', partial = false, agent = false } = {}) => {
    const request = http.request(`${url}/claude/v1/${path}`, {
      method: 'POST', agent, headers: { 'x-api-key': 'device', 'content-type': 'application/json', ...headers },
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
  assert.equal(gateway.metrics.at(-1).accountId, 'backup');
  assert.equal(gateway.metrics.at(-1).accountAlias, 'backup');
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
  await until(() => gateway.load().waiting === 0 && gateway.load().active === 0);
  // Only the held slot counts: nothing was sent on the one handed back.
  assert.equal(gateway.load().last_minute, 1);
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

for (const status of [529, 503]) {
  test(`truncated ${status} settles once per attempt and frees the slot`, { timeout: 5000 }, async (context) => {
    const gateway = await fixture(context, (req, res, id, attempt) => {
      req.resume();
      req.on('end', () => {
        if (attempt === 3 && status === 529) return res.end('ok');
        res.writeHead(status, { 'content-length': '100', 'retry-after': '0' });
        res.write('x', () => setTimeout(() => res.destroy(), 10));
      });
    });
    const result = await gateway.start().done;
    assert.equal(result.status, status === 529 ? 200 : 502);
    assert.equal(gateway.calls.length, 3);
    assert.equal(gateway.load().last_minute, 1);
    assert.equal(gateway.load().active, 0);
  });
}

for (const reason of ['busy', 'missing credential']) {
  test(`a streaming burst refusal keeps home occupied when backup is ${reason}`, async (context) => {
    let pending;
    const gateway = await fixture(context, (req, res, id, attempt) => {
      req.resume();
      if (attempt > 1) return res.end('ok');
      pending = res;
      res.writeHead(429).write('busy');
    });
    gateway.accounts.home.failover = { enabled: true, backup_account_ids: ['backup'] };
    const busy = reason === 'busy' ? gateway.hold('backup') : null;
    gateway.store.accountCredential = (id) => id === 'home' ? { oauth_token: id } : null;
    const first = gateway.start();
    await new Promise((resolve) => first.request.once('response', resolve));
    assert.equal(gateway.load().active, 1);
    assert.equal(gateway.load('backup').active, busy ? 1 : 0);
    const second = gateway.start();
    await until(() => gateway.load().waiting === 1);
    assert.deepEqual(gateway.calls, ['home']);
    pending.end();
    assert.equal((await first.done).text, 'busy');
    assert.equal((await second.done).status, 200);
    busy?.release();
    assert.equal(gateway.load().active, 0);
  });
}

for (const reason of ['unreadable', 'timeout', 'full']) {
  test(`quota refusal preserves body, headers and metrics when backup is ${reason}`, async (context) => {
    const gateway = await fixture(context, (req, res) => {
      req.resume();
      res.writeHead(429, { ...quota, 'retry-after': '12' }).end('ORIGINAL');
    }, { enabled: reason !== 'unreadable', wait_seconds: 1, max_waiting: reason === 'full' ? 0 : 1 });
    gateway.accounts.home.failover = { enabled: true, backup_account_ids: ['backup'] };
    const busy = reason === 'unreadable' ? null : gateway.hold('backup');
    gateway.store.accountCredential = (id) => {
      if (id === 'backup') throw new Error('credential unavailable');
      return { oauth_token: id };
    };
    const result = await gateway.start().done;
    busy?.release();
    assert.equal(result.status, 429);
    assert.equal(result.text, 'ORIGINAL');
    assert.equal(result.headers['retry-after'], '12');
    assert.equal(result.headers['x-gateway-queue'], undefined);
    await until(() => gateway.metrics.length > 0);
    assert.deepEqual(gateway.metrics.map((row) => [row.accountId, row.outcome]), [['home', 'completed']]);
    assert.deepEqual(gateway.calls, ['home']);
    assert.equal(gateway.load('backup').active, 0);
  });
}

for (const disconnect of [false, true]) {
  test(`preflight backup queue ${disconnect ? 'disconnect' : 'refusal'} identifies the backup`, async (context) => {
    const gateway = await fixture(context, (req, res) => res.end(), { wait_seconds: disconnect ? 5 : 0 });
    gateway.accounts.home.failover = { enabled: true, backup_account_ids: ['backup'] };
    gateway.accounts.backup.alias = 'alternative';
    gateway.exhaustion.mark('home');
    const busy = gateway.hold('backup');
    const client = gateway.start();
    if (disconnect) {
      client.done.catch(() => {});
      await until(() => gateway.load('backup').waiting === 1);
      client.request.destroy();
    } else assert.equal((await client.done).status, 429);
    await until(() => gateway.metrics.length > 0);
    busy.release();
    const row = gateway.metrics[0];
    assert.equal(row.accountId, 'backup');
    assert.equal(row.accountAlias, 'alternative');
    assert.equal(row.outcome, disconnect ? 'client_disconnected' : 'queue_timeout');
    assert.deepEqual(gateway.calls, []);
  });
}

for (const change of ['blocked', 'unhealthy', 'empty']) {
  test(`a queued sticky pool member is rechecked after a ${change} change`, async (context) => {
    const gateway = await fixture(context, (req, res, id) => res.end(id), { balance_enabled: true, spill_seconds: 6 });
    const busy = gateway.hold('backup');
    gateway.concurrency.rememberSession(`${gateway.device.id}\nsticky\n`, 'backup');
    const client = gateway.start({ headers: { 'x-claude-code-session-id': 'sticky' } });
    await until(() => gateway.load('backup').waiting === 1);
    if (change === 'blocked') {
      gateway.store.deviceByToken = () => ({ ...gateway.device, blocked_account_ids: ['blocked', 'backup'] });
    } else if (change === 'unhealthy') gateway.accounts.backup.status = 'unhealthy';
    else gateway.settings.balance_enabled = false;
    const reads = [];
    gateway.store.accountCredential = (id) => { reads.push(id); return { oauth_token: id }; };
    busy.release();
    assert.equal((await client.done).text, 'home');
    assert.deepEqual(reads, ['home']);
    assert.equal(gateway.load('backup').active, 0);
  });
}

test('reselecting a pool member does not restart the queue deadline', async (context) => {
  const gateway = await fixture(context, (req, res) => res.end(), { balance_enabled: true, wait_seconds: 1 });
  const home = gateway.hold('home');
  const backup = gateway.hold('backup');
  const waits = [];
  const acquire = gateway.concurrency.acquire.bind(gateway.concurrency);
  gateway.concurrency.acquire = (options) => { waits.push(options.waitMs); return acquire(options); };
  const client = gateway.start();
  await until(() => gateway.load().waiting === 1);
  await delay(100);
  gateway.accounts.home.status = 'unhealthy';
  home.release();
  assert.equal((await client.done).status, 429);
  assert.equal(waits.length, 2);
  assert.ok(waits[1] <= waits[0] - 80);
  backup.release();
  assert.deepEqual(gateway.calls, []);
});

test('an ordinary admission rechecks a replaced device before using its selected account', async (context) => {
  const gateway = await fixture(context, (req, res) => res.end('unexpected'));
  const busy = gateway.hold('home');
  const client = gateway.start();
  await until(() => gateway.load().waiting === 1);
  gateway.store.deviceByToken = () => ({ ...gateway.device, blocked_account_ids: ['home'] });
  busy.release();
  assert.equal((await client.done).status, 403);
  assert.deepEqual(gateway.calls, []);
  assert.equal(gateway.load().active, 0);
});

test('an incomplete upload abandoned while waiting for a backup is never replayed', async (context) => {
  const gateway = await fixture(context, (req, res) => res.writeHead(429, quota).end('ORIGINAL'));
  gateway.accounts.home.failover = { enabled: true, backup_account_ids: ['backup'] };
  const busy = gateway.hold('backup');
  const client = gateway.start({ partial: true });
  client.done.catch(() => {});
  await until(() => gateway.load('backup').waiting === 1);
  client.request.write(Buffer.alloc(1300000));
  await delay(20);
  client.request.destroy();
  busy.release();
  await until(() => gateway.load('backup').active === 0 && gateway.load('backup').waiting === 0);
  assert.deepEqual(gateway.calls, ['home']);
});

for (const change of ['blocked', 'unhealthy', 'exhausted']) {
  test(`quota backup becoming ${change} during admission is skipped before credential lookup`, async (context) => {
    const gateway = await fixture(context, (req, res, id) => {
      req.resume();
      if (id === 'home') res.writeHead(429, quota).end('ORIGINAL');
      else res.end(id);
    });
    gateway.accounts.home.failover = { enabled: true, backup_account_ids: ['backup', 'spare'] };
    const busy = gateway.hold('backup');
    const client = gateway.start();
    await until(() => gateway.load('backup').waiting === 1);
    if (change === 'blocked') gateway.store.deviceByToken = () => ({ ...gateway.device, blocked_account_ids: ['backup'] });
    else if (change === 'unhealthy') gateway.accounts.backup.status = 'unhealthy';
    else gateway.exhaustion.mark('backup');
    const reads = [];
    gateway.store.accountCredential = (id) => { reads.push(id); return { oauth_token: id }; };
    busy.release();
    assert.equal((await client.done).text, 'spare');
    assert.deepEqual(reads, ['spare']);
    assert.equal(gateway.load('backup').active, 0);
  });
}

test('after a wait an unhealthy account with no backup still answers for itself; a disabled or blocked one does not', async (context) => {
  const gateway = await fixture(context, (req, res) => { req.resume(); res.end('ok'); });
  const cases = [
    [() => { gateway.accounts.home.status = 'unhealthy'; }, 200],
    [() => { gateway.accounts.home.status = 'disabled'; }, 403],
    [() => { gateway.device.blocked_account_ids = ['home']; }, 403],
  ];
  for (const [change, expected] of cases) {
    gateway.accounts.home.status = 'healthy';
    gateway.device.blocked_account_ids = [];
    const busy = gateway.hold('home');
    const client = gateway.start();
    await until(() => gateway.load().waiting === 1);
    change();
    busy.release();
    assert.equal((await client.done).status, expected);
    await until(() => gateway.load().active === 0);
  }
  assert.deepEqual(gateway.calls, ['home']);
});

test('a refusal before the upload ends leaves the keep-alive connection usable and is recorded', async (context) => {
  const gateway = await fixture(context, (req, res) => {
    res.writeHead(400, { 'content-type': 'application/json' });
    res.end('{"refused":true}');
  });
  const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
  context.after(() => agent.destroy());
  for (let turn = 1; turn <= 2; turn += 1) {
    const client = gateway.start({ payload: 'x'.repeat(600000), agent });
    assert.equal((await client.done).status, 400);
    await until(() => gateway.metrics.length === turn);
  }
  assert.equal(gateway.load().active, 0);
});

for (const [kind, headers] of [['quota', quota], ['burst', {}]]) {
  test(`a superseded ${kind} 429 that never ends is closed`, async (context) => {
    let closed = 0;
    const gateway = await fixture(context, (req, res, id) => {
      req.resume();
      if (id !== 'home') { res.end(id); return; }
      res.once('close', () => { closed += 1; });
      res.writeHead(429, headers);
      const timer = setInterval(() => res.write('.'), 20);
      res.once('close', () => clearInterval(timer));
    });
    gateway.accounts.home.failover = { enabled: true, backup_account_ids: ['backup'] };
    assert.equal((await gateway.start().done).text, 'backup');
    await until(() => closed === 1);
  });
}

test('a backup taken out of the pool while a request waits for it is not used', async (context) => {
  const gateway = await fixture(context, (req, res, id) => {
    req.resume();
    if (id === 'home') res.writeHead(429, quota).end('ORIGINAL');
    else res.end(id);
  }, { balance_enabled: true });
  const headers = { 'x-claude-code-session-id': 's' };
  gateway.concurrency.rememberSession(`${context.name}\ns\n`, 'home');
  const busy = gateway.hold('backup');
  const client = gateway.start({ headers });
  await until(() => gateway.load('backup').waiting === 1);
  gateway.settings.accounts.backup.balanced = false;
  busy.release();
  const answer = await client.done;
  assert.equal(answer.status, 429);
  assert.equal(answer.text, 'ORIGINAL');
  assert.deepEqual(gateway.calls, ['home']);
});

test('the only backup becoming unhealthy while queued gives the cached refusal; an unsent slot is not a start', async (context) => {
  const gateway = await fixture(context, (req, res) => { req.resume(); res.end('ok'); });
  gateway.accounts.home.failover = { enabled: true, backup_account_ids: ['backup'] };
  gateway.exhaustion.mark('home', { reply: { headers: {}, body: Buffer.from('original') } });
  const busy = gateway.hold('backup');
  const client = gateway.start();
  await until(() => gateway.load('backup').waiting === 1);
  gateway.accounts.backup.status = 'unhealthy';
  busy.release();
  const answer = await client.done;
  assert.equal(answer.status, 429);
  assert.equal(answer.text, 'original');
  assert.deepEqual(gateway.calls, []);
  assert.equal(gateway.load('backup').active, 0);
  assert.equal(gateway.load('backup').last_minute, 1);
});
