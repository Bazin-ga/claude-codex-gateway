import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { AccountConcurrency, normalizeAccountConcurrency } from '../lib/account-concurrency.js';
import { QuotaExhaustion } from '../lib/account-failover.js';
import { handleCodexProxy } from '../lib/codex-proxy.js';
import { CodexQuotaSignal } from '../lib/codex-quota-signal.js';

async function until(check) {
  const deadline = Date.now() + 3000;
  while (!check()) {
    assert.ok(Date.now() < deadline, `Timed out: ${check}`);
    await delay(5);
  }
}

async function listen(t, handler) {
  const server = http.createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  return `http://127.0.0.1:${server.address().port}`;
}

async function harness(t, options = {}) {
  const concurrency = new AccountConcurrency();
  const exhaustion = new QuotaExhaustion();
  const quotaSignal = new CodexQuotaSignal();
  const device = { id: t.name, account_id: 'home' };
  const accounts = {};
  const remaining = { home: 50, spare: 75, guarded: 90, blocked: 95 };
  for (const id of Object.keys(remaining)) {
    accounts[id] = { id, alias: id, provider: 'codex', status: 'healthy' };
  }
  const settings = normalizeAccountConcurrency({
    enabled: true, default_limit: 1, wait_seconds: 5, spill_seconds: 0,
    accounts: { home: { balanced: true }, spare: { balanced: true } },
    ...options,
  });
  const metrics = [];
  const reads = [];
  const calls = [];
  const arrivals = [];
  const store = {
    deviceByToken: () => device,
    accountById: (id) => accounts[id],
    accountCredential: (id) => ({ api_key: `key-${id}` }),
    accountConcurrencySettings: () => settings,
  };
  const upstreamBaseUrl = await listen(t, (req, res) => {
    arrivals.push(req);
    req.resume();
    req.once('end', () => {
      calls.push({ req, res, id: req.headers.authorization.slice(7) });
    });
  });
  const base = await listen(t, (req, res) => handleCodexProxy(req, res, {
    store, upstreamBaseUrl, openaiApiBaseUrl: `${upstreamBaseUrl}/v1`,
    concurrency, exhaustion, quotaSignal,
    usageSnapshotFor: (id) => ({ windows: [{ kind: 'weekly', remaining_percent: remaining[id] }] }),
    requestMetrics: { enqueueRequest: (row) => metrics.push(row) },
    credentialReader: async ({ id }) => {
      reads.push(id);
      return store.readCredential?.(id) ?? { accessToken: id, expiresAtMs: Infinity };
    },
  }));
  const url = `${base}/codex-api/responses`;
  const post = (headers = {}, signal) => fetch(url, {
    method: 'POST', headers: { authorization: 'Bearer device', 'content-type': 'application/json', ...headers },
    body: '{"model":"gpt-6"}', signal,
  });
  const call = async (index) => {
    await until(() => calls.length > index);
    return calls[index];
  };
  const load = (id = 'home') => concurrency.snapshot(id);
  const hold = (accountId) => concurrency.tryAcquire({
    accountId, deviceId: 'other', limitsFor: () => ({ limit: 1, perMinute: Infinity }),
  });
  return {
    post, url, calls, call, load, accounts, device, settings, remaining, metrics, reads, exhaustion,
    concurrency, store, hold, arrivals,
  };
}

test('burst drains through two slots without reading queued credentials', async (t) => {
  const { post, call, calls, load, reads } = await harness(t, { default_limit: 2 });
  const responses = Promise.all(Array.from({ length: 12 }, () => post().then((res) => res.text())));
  await until(() => load().waiting === 10 && calls.length === 2);
  assert.equal(reads.length, 2);
  for (let index = 0; index < 12; index++) {
    const { res } = await call(index);
    assert.ok(calls.length - index <= 2);
    res.end('ok');
  }
  assert.deepEqual(await responses, Array(12).fill('ok'));
  assert.equal(load().peak_active, 2);
  assert.equal(load().active, 0);
  assert.equal(load().waiting, 0);
});

test('disconnect cancels a queued turn before the active turn ends', async (t) => {
  const { post, call, load, metrics, reads } = await harness(t);
  const first = post();
  const active = await call(0);
  const controller = new AbortController();
  const cancelled = assert.rejects(post({}, controller.signal), { name: 'AbortError' });
  await until(() => load().waiting === 1);
  controller.abort();
  await cancelled;
  await until(() => !load().waiting && metrics.some((row) => row.outcome === 'client_disconnected'));
  assert.deepEqual(reads, ['home']);
  active.res.end();
  assert.equal((await first).status, 200);
  assert.equal(load().active, 0);
});

for (const reason of ['timeout', 'full']) {
  test(`queue ${reason} returns Codex 429 without exhausting the account`, async (t) => {
    const { post, call, metrics, exhaustion, load } = await harness(t,
      reason === 'full' ? { max_waiting: 0 } : { wait_seconds: 1 });
    const first = post();
    const active = await call(0);
    const response = await post();
    assert.equal(response.status, 429);
    assert.equal(response.headers.get('x-gateway-queue'), reason);
    assert.equal(response.headers.get('connection'), 'close');
    assert.ok(Number(response.headers.get('retry-after')) > 0);
    const { error } = await response.json();
    assert.deepEqual(error, { type: 'rate_limit_error', message: error.message, param: null, code: null });
    assert.match(error.message, /queue/i);
    assert.equal(metrics[0].outcome, `queue_${reason}`);
    assert.equal(exhaustion.exhausted('home'), null);
    active.res.end();
    await first;
    assert.equal(load().active, 0);
  });
}

test('upstream socket error and mid-stream client abort both free the slot', async (t) => {
  const { post, call, load } = await harness(t);
  const failed = post();
  (await call(0)).res.destroy();
  assert.equal((await failed).status, 502);
  assert.equal(load().active, 0);
  const controller = new AbortController();
  const streaming = post({}, controller.signal);
  (await call(1)).res.write('data: partial\n\n');
  assert.equal((await streaming).status, 200);
  assert.equal(load().active, 1);
  controller.abort();
  await until(() => load().active === 0);
});

test('declared 413 and selected API-key guard 403 release their slots', async (t) => {
  const { url, post, accounts, settings, load, calls } = await harness(t);
  const request = http.request(url, {
    method: 'POST', headers: { authorization: 'Bearer device', 'content-length': 40_000_000 },
  });
  request.end('{}');
  const [response] = await once(request, 'response');
  response.resume();
  assert.equal(response.statusCode, 413);
  await until(() => load().active === 0);
  settings.balance_enabled = true;
  accounts.spare.codex_auth = 'api-key';
  accounts.spare.codex_guard = { enabled: true, threshold_percent: 10 };
  assert.equal((await post()).status, 403);
  assert.equal(load('spare').peak_active, 1);
  assert.equal(load('spare').active, 0);
  assert.equal(calls.length, 0);
});

function quota(res) {
  res.writeHead(429, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ error: { type: 'usage_limit_reached', resets_in_seconds: 60 } }));
}

test('quota replay waits on the backup, releases the old slot and remembers the winner', async (t) => {
  const { post, call, load, concurrency, reads } = await harness(t, { balance_enabled: true });
  const held = concurrency.tryAcquire({
    accountId: 'home', deviceId: 'other', limitsFor: () => ({ limit: 1, perMinute: Infinity }),
  });
  const result = post({ 'session-id': 'turn' });
  quota((await call(0)).res);
  await until(() => load().waiting === 1);
  assert.equal(load('spare').active, 0);
  assert.deepEqual(reads, ['spare']);
  held.release();
  const backup = await call(1);
  assert.equal(backup.id, 'home');
  assert.equal(load().active, 1);
  backup.res.end('replayed');
  assert.equal(await (await result).text(), 'replayed');
  assert.equal(concurrency.sessionAccount(`${t.name}\nturn\n`), 'home');
  assert.equal(load().active, 0);
});

test('pool filters blocked and guarded rows, sticks then spills without carrying turn state', async (t) => {
  const { post, call, accounts, device, settings, remaining } = await harness(t, { balance_enabled: true });
  settings.accounts.guarded = settings.accounts.blocked = { balanced: true };
  Object.assign(remaining, { home: 10, spare: 20, guarded: 40 });
  accounts.guarded.codex_guard = { enabled: true, threshold_percent: 50 };
  device.blocked_account_ids = ['blocked'];
  const headers = { 'session-id': 'session', 'x-codex-turn-state': 'state' };
  const first = post(headers);
  const chosen = await call(0);
  assert.equal(chosen.id, 'spare');
  assert.equal(chosen.req.headers['x-codex-turn-state'], undefined);
  chosen.res.end();
  await first;
  remaining.home = 80;
  const sticky = post(headers);
  const same = await call(1);
  assert.equal(same.id, 'spare');
  assert.equal(same.req.headers['x-codex-turn-state'], 'state');
  const spill = post(headers);
  const changed = await call(2);
  assert.equal(changed.id, 'home');
  assert.equal(changed.req.headers['x-codex-turn-state'], undefined);
  same.res.end();
  changed.res.end();
  await Promise.all([sticky, spill]);
});

test('preflight transfers a sticky slot exhausted during the wait', async (t) => {
  const { post, call, load, concurrency, exhaustion } = await harness(t, {
    balance_enabled: true, spill_seconds: 5,
  });
  concurrency.rememberSession(`${t.name}\nturn\n`, 'spare');
  const held = concurrency.tryAcquire({
    accountId: 'spare', deviceId: 'other', limitsFor: () => ({ limit: 1, perMinute: Infinity }),
  });
  const result = post({ 'session-id': 'turn', 'x-codex-turn-state': 'old' });
  await until(() => load('spare').waiting === 1);
  exhaustion.mark('spare');
  held.release();
  const chosen = await call(0);
  assert.equal(chosen.id, 'home');
  assert.equal(chosen.req.headers['x-codex-turn-state'], undefined);
  assert.equal(load('spare').active, 0);
  assert.equal(load().active, 1);
  chosen.res.end();
  await result;
  assert.equal(load().active, 0);
});

test('burst tries a free backup but does not queue on a busy one', async (t) => {
  const { post, call, load, exhaustion } = await harness(t, { balance_enabled: true });
  const first = post();
  (await call(0)).res.writeHead(429).end('slow down');
  const backup = await call(1);
  assert.equal(backup.id, 'home');
  const second = post();
  (await call(2)).res.writeHead(429, { 'retry-after': '4' }).end('busy');
  const refused = await second;
  assert.equal(refused.status, 429);
  assert.equal(refused.headers.get('retry-after'), '4');
  assert.equal(await refused.text(), 'busy');
  assert.equal(load().waiting, 0);
  assert.equal(load('spare').active, 0);
  assert.equal(exhaustion.exhausted('spare'), null);
  backup.res.end();
  assert.equal((await first).status, 200);
});

test('balancing off preserves the selected account and its turn state', async (t) => {
  const { post, call } = await harness(t);
  const result = post({ 'x-codex-turn-state': 'state' });
  const chosen = await call(0);
  assert.equal(chosen.id, 'home');
  assert.equal(chosen.req.headers['x-codex-turn-state'], 'state');
  chosen.res.end();
  await result;
});

for (const change of ['blocked', 'unhealthy', 'guarded', 'empty pool']) {
  test(`queued sticky member revalidated: ${change}`, async (t) => {
    const fixture = await harness(t, { balance_enabled: true, spill_seconds: 5 });
    const { store, device, accounts, settings, remaining, load, reads, concurrency } = fixture;
    const held = fixture.hold('spare');
    concurrency.rememberSession(`${t.name}\nturn\n`, 'spare');
    const waits = [];
    const acquire = concurrency.acquire.bind(concurrency);
    concurrency.acquire = (options) => {
      waits.push(options.waitMs);
      return acquire(options);
    };
    const result = fixture.post({ 'session-id': 'turn' });
    await until(() => load('spare').waiting === 1);
    await delay(10);
    if (change === 'blocked') store.deviceByToken = () => ({ ...device, blocked_account_ids: ['spare'] });
    if (change === 'unhealthy') accounts.spare = { ...accounts.spare, status: 'unhealthy' };
    if (change === 'guarded') {
      remaining.spare = 20;
      accounts.spare.codex_guard = { enabled: true, threshold_percent: 40 };
    }
    if (change === 'empty pool') settings.accounts = {};
    held.release();
    const chosen = await fixture.call(0);
    assert.equal(chosen.id, 'home');
    assert.deepEqual(reads, ['home']);
    assert.ok(waits[1] < waits[0]);
    assert.equal(load('spare').active, 0);
    chosen.res.end();
    assert.equal((await result).status, 200);
  });
}

for (const stage of ['preflight', 'replay']) {
  test(`a backup blocked during ${stage} admission is skipped before credential read`, async (t) => {
    const fixture = await harness(t);
    const { accounts, device, store, exhaustion, reads, load } = fixture;
    accounts.home.failover = { enabled: true, backup_account_ids: ['spare', 'guarded'] };
    if (stage === 'preflight') exhaustion.mark('home');
    const held = fixture.hold('spare');
    const result = fixture.post();
    if (stage === 'replay') quota((await fixture.call(0)).res);
    await until(() => load('spare').waiting === 1);
    await delay(10);
    store.deviceByToken = () => ({ ...device, blocked_account_ids: ['spare'] });
    held.release();
    const chosen = await fixture.call(stage === 'preflight' ? 0 : 1);
    assert.equal(chosen.id, 'guarded');
    assert.ok(!reads.includes('spare'));
    assert.equal(load('spare').active, 0);
    chosen.res.end();
    await result;
  });
}

for (const outcome of ['queue_timeout', 'client_disconnected']) {
  test(`sticky ${outcome} names the member waited for`, async (t) => {
    const fixture = await harness(t, {
      balance_enabled: true, spill_seconds: 5, wait_seconds: outcome === 'queue_timeout' ? 0 : 5,
    });
    fixture.accounts.spare.alias = 'secondary';
    fixture.concurrency.rememberSession(`${t.name}\nturn\n`, 'spare');
    const held = fixture.hold('spare');
    const controller = new AbortController();
    const result = fixture.post({ 'session-id': 'turn' }, controller.signal);
    if (outcome === 'client_disconnected') {
      await until(() => fixture.load('spare').waiting === 1);
      controller.abort();
      await assert.rejects(result, { name: 'AbortError' });
    } else {
      assert.equal((await result).status, 429);
    }
    await until(() => fixture.metrics.length === 1);
    held.release();
    const row = fixture.metrics[0];
    assert.deepEqual([row.accountId, row.accountAlias, row.outcome], ['spare', 'secondary', outcome]);
  });
}

test('both switches off preserve release 413 attribution on failback', async (t) => {
  const { device, accounts, url, metrics } = await harness(t, { enabled: false });
  accounts.home.failover = { enabled: true, backup_account_ids: ['spare'] };
  device.account_id = 'spare';
  device.account_failover = { home_account_id: 'home', account_id: 'spare' };
  const request = http.request(url, {
    method: 'POST', headers: { authorization: 'Bearer device', 'content-length': 40_000_000 },
  });
  request.end('{}');
  const [response] = await once(request, 'response');
  response.resume();
  assert.equal(response.statusCode, 413);
  assert.deepEqual(metrics.map((row) => [row.accountId, row.accountAlias, row.outcome]),
    [['spare', 'home', 'request_too_large']]);
});

for (const failure of ['queue timeout', 'credential unavailable']) {
  test(`quota refusal survives backup ${failure} unchanged`, async (t) => {
    const fixture = await harness(t, { enabled: failure === 'queue timeout', wait_seconds: 0 });
    fixture.accounts.home.failover = { enabled: true, backup_account_ids: ['spare'] };
    const held = failure === 'queue timeout' ? fixture.hold('spare') : null;
    fixture.store.readCredential = (id) => {
      if (id === 'spare') throw new Error('missing');
    };
    const result = fixture.post();
    const original = '{"error":{"type":"usage_limit_reached","resets_in_seconds":60,"message":"original"}}';
    (await fixture.call(0)).res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '60' }).end(original);
    const response = await result;
    assert.equal(response.status, 429);
    assert.equal(response.headers.get('retry-after'), '60');
    assert.equal(response.headers.get('x-gateway-queue'), null);
    assert.equal(await response.text(), original);
    await until(() => fixture.metrics.length > 0);
    assert.deepEqual(fixture.metrics.map((row) => [row.accountId, row.outcome]), [['home', 'completed']]);
    held?.release();
    assert.equal(fixture.load('spare').active, 0);
  });
}

test('burst holds home through backup credential failure and forwarding the original reply', async (t) => {
  const fixture = await harness(t);
  fixture.accounts.home.failover = { enabled: true, backup_account_ids: ['spare'] };
  const credential = Promise.withResolvers();
  fixture.store.readCredential = (id) => id === 'spare' ? credential.promise : undefined;
  const result = fixture.post();
  (await fixture.call(0)).res.writeHead(429).end('original');
  await until(() => fixture.reads.includes('spare'));
  assert.equal(fixture.load().active, 1);
  assert.equal(fixture.load('spare').active, 1);
  const second = fixture.post();
  await until(() => fixture.load().waiting === 1);
  credential.reject(new Error('missing'));
  assert.equal(await (await result).text(), 'original');
  const next = await fixture.call(1);
  assert.equal(next.id, 'home');
  assert.equal(fixture.load('spare').active, 0);
  next.res.end();
  await second;
});

for (const complete of [false, true]) {
  test(`paused queued upload ${complete ? 'reaches upstream only when complete' : 'aborted before admission never reaches upstream'}`, async (t) => {
    const fixture = await harness(t);
    const held = fixture.hold('home');
    const request = http.request(fixture.url, {
      method: 'POST', headers: { authorization: 'Bearer device', 'content-length': 512 * 1024 },
    });
    request.on('error', () => {});
    request.write(Buffer.alloc(256 * 1024, 65));
    await until(() => fixture.load().waiting === 1);
    await delay(20);
    if (!complete) request.destroy();
    held.release();
    if (!complete) {
      await until(() => fixture.load().active === 0 && fixture.load().waiting === 0);
      assert.equal(fixture.arrivals.length, 0);
      await until(() => fixture.metrics.some((row) => row.outcome === 'client_disconnected'));
      return;
    }
    await until(() => fixture.load().waiting === 0);
    await delay(30);
    assert.equal(fixture.arrivals.length, 0);
    const response = once(request, 'response');
    request.end(Buffer.alloc(256 * 1024, 66));
    (await fixture.call(0)).res.end('ok');
    const [reply] = await response;
    reply.resume();
    assert.equal(reply.statusCode, 200);
  });
}

test('queued turns with a model block rule on all reach upstream', async (t) => {
  const gateway = await harness(t, { default_limit: 2 });
  gateway.store.modelBlockRules = () => [{ id: 'r', enabled: true, patterns: ['deny-model'], message_en: 'no', message_zh: 'no' }];
  const agent = new http.Agent({ keepAlive: true });
  t.after(() => agent.destroy());
  const send = () => new Promise((resolve, reject) => {
    const request = http.request(gateway.url, {
      method: 'POST', agent, headers: { authorization: 'Bearer device', 'content-type': 'application/json' },
    }, (response) => { response.resume(); response.once('end', () => resolve(response.statusCode)); });
    request.once('error', reject);
    request.end('{"model":"gpt-6"}');
  });
  const answers = Promise.all(Array.from({ length: 10 }, send));
  for (let index = 0; index < 10; index += 1) (await gateway.call(index)).res.end('ok');
  assert.deepEqual(await answers, Array(10).fill(200));
  assert.equal(gateway.load().active, 0);
});

for (const change of ['unhealthy', 'exhausted', 'guarded']) {
  test(`the only backup becoming ${change} while queued gives the cached refusal, as for a new request`, async (t) => {
    const gateway = await harness(t);
    gateway.accounts.home.failover = { enabled: true, backup_account_ids: ['spare'] };
    gateway.exhaustion.mark('home', { reply: { headers: {}, body: Buffer.from('original') } });
    const lock = gateway.hold('spare');
    const pending = gateway.post();
    await until(() => gateway.load('spare').waiting === 1);
    if (change === 'unhealthy') gateway.accounts.spare.status = 'unhealthy';
    if (change === 'exhausted') gateway.exhaustion.mark('spare');
    if (change === 'guarded') {
      gateway.remaining.spare = 20;
      gateway.accounts.spare.codex_guard = { enabled: true, threshold_percent: 50 };
    }
    lock.release();
    const answer = await pending;
    assert.equal(answer.status, 429);
    assert.equal(await answer.text(), 'original');
    assert.deepEqual(gateway.calls, []);
    assert.equal(gateway.load('spare').active, 0);
    assert.equal(gateway.load().active, 0);
  });
}

test('balancing switched off during a wait counts one start, not two', async (t) => {
  const gateway = await harness(t, {
    balance_enabled: true, accounts: { home: { balanced: true } }, per_minute: 2, wait_seconds: 1,
  });
  const first = gateway.post();
  const one = await gateway.call(0);
  const second = gateway.post();
  await until(() => gateway.load().waiting === 1);
  gateway.settings.balance_enabled = false;
  one.res.end();
  await first;
  (await gateway.call(1)).res.end();
  assert.equal((await second).status, 200);
  assert.equal(gateway.load().last_minute, 2);
});
