import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ACCOUNT_CONCURRENCY_DEFAULTS, AccountConcurrency, accountLimits, balancePool,
  normalizeAccountConcurrency, parseAccountConcurrencyInput, parseAccountConcurrencyAccountInput, queueRefusal,
} from '../lib/account-concurrency.js';

function fixture(context, limit = 1, perMinute = Infinity) {
  context.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
  const gate = new AccountConcurrency();
  const limits = { limit, perMinute };
  const options = {
    accountIds: ['a'], deviceId: 'fan', limitsFor: () => limits, waitMs: 120_000, maxWaiting: 300,
  };
  context.after(() => assert.equal(gate.timer, null));
  return {
    gate, limits, take: (extra) => gate.acquire({ ...options, ...extra }),
    attempt: () => gate.tryAcquire({ ...options, accountId: 'a' }),
    tick: (ms) => context.mock.timers.tick(ms),
    load: (id = 'a') => gate.snapshot(id),
  };
}

test('300 simultaneous requests stay under the cap and drain FIFO', async (context) => {
  const { take, load } = fixture(context, 7);
  const order = [];
  const requests = Array.from({ length: 300 }, async (_, index) => {
    const slot = await take();
    order.push(index);
    assert.ok(load().active <= 7);
    slot.release();
  });
  assert.equal(load().waiting, 293);
  await Promise.all(requests);
  assert.deepEqual(order, Array.from({ length: 300 }, (_, index) => index));
  assert.equal(load().peak_active, 7);
  assert.equal(load().active, 0);
  assert.equal(load().last_minute, 300);
});

test('one idle device wins a release ahead of 100 waits from a busy device', async (context) => {
  const { take, load } = fixture(context, 2);
  const first = await take();
  const second = await take();
  const backlog = Array.from({ length: 100 }, () => take());
  const other = take({ deviceId: 'other' });
  first.release();
  first.release();
  assert.equal(load().waiting, 100);
  (await other).release();
  second.release();
  for (const request of backlog) (await request).release();
  assert.equal(load().active, 0);
});

test('rolling minute opens exactly 60 seconds after each start, not its release', async (context) => {
  const { take, tick, load } = fixture(context, 2, 2);
  const first = await take();
  tick(500);
  first.release();
  (await take()).release();
  const third = take();
  const fourth = take();
  tick(59499);
  assert.equal(load().waiting, 2);
  tick(1);
  assert.equal(load().waiting, 1);
  assert.equal((await third).waitedMs, 59500);
  (await third).release();
  tick(500);
  (await fourth).release();
  assert.equal(load().last_minute, 2);
});

test('preference is kept until spill, then alternatives count as waiting and can win', async (context) => {
  const { take, tick, load } = fixture(context);
  const options = { accountIds: ['b', 'a'], preferredId: 'a', spillMs: 100 };
  const first = await take(options);
  assert.equal(first.accountId, 'a');
  const second = take(options);
  tick(99);
  assert.equal(load('b').waiting, 0);
  assert.equal(load().waiting, 1);
  first.release();
  assert.equal((await second).accountId, 'a');
  const third = take(options);
  tick(99);
  assert.equal(load('b').active, 0);
  tick(1);
  assert.equal((await third).accountId, 'b');
  assert.equal((await third).waitedMs, 100);
  const fourth = take(options);
  tick(100);
  assert.equal(load('b').waiting, 1);
  (await third).release();
  (await fourth).release();
  (await second).release();
});

test('least loaded uses ratios, then input order; stale preferences do not delay', async (context) => {
  const { take } = fixture(context);
  const options = { accountIds: ['a', 'b'], limitsFor: (id) => ({ limit: id === 'a' ? 2 : 4, perMinute: Infinity }) };
  const slots = [];
  for (const id of ['a', 'b', 'b', 'a']) {
    const slot = await take({ ...options, preferredId: 'gone', spillMs: 100 });
    assert.equal(slot.accountId, id);
    slots.push(slot);
  }
  for (const slot of slots) slot.release();
});

test('abort frees a global queue place; full and timeout give local 429s', async (context) => {
  const { take, tick, load } = fixture(context);
  const first = await take();
  const second = await take({ accountIds: ['b'] });
  const controller = new AbortController();
  const waiting = take({ signal: controller.signal, maxWaiting: 1 });
  const full = await take({ accountIds: ['b'], maxWaiting: 1 });
  assert.equal(full.code, 'queue_full');
  assert.equal((await take({ waitMs: 0 })).code, 'queue_timeout');
  controller.abort();
  assert.equal(load().waiting, 0);
  assert.equal((await waiting).code, 'aborted');
  const next = take({ maxWaiting: 1, waitMs: 10 });
  tick(10);
  const timeout = await next;
  assert.equal(timeout.code, 'queue_timeout');
  assert.equal(timeout.waitedMs, 10);
  for (const result of [full, timeout]) {
    const response = queueRefusal(result, { limit: 1 });
    assert.equal(response.status, 429);
    assert.ok(response.retryAfterSeconds > 0);
    assert.match(response.message, /^\p{Script=Han}.*[a-z]/u);
  }
  first.release();
  second.release();
});

test('wake applies increases and decreases; tryAcquire cannot jump the queue', async (context) => {
  const { gate, limits, take, attempt, load } = fixture(context);
  const first = await take();
  const second = take();
  limits.limit = 2;
  gate.wake();
  assert.equal(load().active, 2);
  limits.limit = 1;
  gate.wake();
  const third = take();
  first.release();
  assert.equal(load().waiting, 1);
  limits.limit = 2;
  assert.equal(attempt(), null);
  (await second).release();
  (await third).release();
  attempt().release();
});

test('disabled still counts and balances by plain active without waiting', async (context) => {
  const { take, load } = fixture(context);
  const options = {
    accountIds: ['a', 'b'], waitMs: 0, maxWaiting: 0,
    limitsFor: (id) => accountLimits({ enabled: false, default_limit: 1, per_minute: 1 }, id),
  };
  const slots = await Promise.all([take(options), take(options), take(options)]);
  assert.deepEqual(slots.map((slot) => slot.accountId), ['a', 'b', 'a']);
  assert.equal(load().active, 2);
  assert.equal(load().last_minute, 2);
  for (const slot of slots) slot.release();
});

test('session affinity uses idle expiry and LRU eviction', () => {
  let now = 0;
  const gate = new AccountConcurrency({ now: () => now });
  for (let index = 0; index < 10000; index++) gate.rememberSession(String(index), 'a');
  now = 3599999;
  assert.equal(gate.sessionAccount('0'), 'a');
  gate.rememberSession('extra', 'b');
  assert.equal(gate.sessionAccount('1'), null);
  assert.equal(gate.sessionAccount('2'), 'a');
  now++;
  assert.equal(gate.sessionAccount('3'), null);
  assert.equal(gate.sessionAccount('0'), 'a');
  now += 3600000;
  assert.equal(gate.sessionAccount('0'), null);
});

test('peak falls back to the next highest start in the last hour', async (context) => {
  const { take, tick, load } = fixture(context, 2);
  const first = await take();
  (await take()).release();
  first.release();
  tick(100);
  (await take()).release();
  tick(3599899);
  assert.equal(load().peak_active, 2);
  tick(1);
  assert.equal(load().peak_active, 1);
  assert.equal(load().peak_at, new Date(100).toISOString());
  tick(100);
  assert.equal(load().peak_active, 0);
});

test('a peak remains visible for an hour after a long request releases', async (context) => {
  const { take, tick, load } = fixture(context);
  const slot = await take();
  tick(3600001);
  slot.release();
  tick(3599999);
  assert.equal(load().peak_active, 1);
  tick(1);
  assert.equal(load().peak_active, 0);
});

test('settings reject invalid forms, normalize corrupt data and respect explicit zero', () => {
  const defaults = ACCOUNT_CONCURRENCY_DEFAULTS;
  assert.deepEqual(normalizeAccountConcurrency(null), { ...defaults, accounts: {}, updated_at: null, updated_by: null });
  const form = { ...defaults, enabled: 'on', balance_enabled: 'true' };
  for (const [key, min, max] of [
    ['default_limit', 1, 500], ['per_minute', 0, 10000], ['wait_seconds', 0, 600],
    ['max_waiting', 0, 2000], ['spill_seconds', 0, 600],
  ]) {
    for (const value of [min, max]) assert.equal(parseAccountConcurrencyInput({ ...form, [key]: String(value) })[key], value);
    for (const value of [min - 1, max + 1, '', '1.5', 'bad']) {
      assert.throws(() => parseAccountConcurrencyInput({ ...form, [key]: value }), new RegExp(key));
      assert.equal(normalizeAccountConcurrency({ [key]: value })[key], defaults[key]);
    }
  }
  assert.equal(normalizeAccountConcurrency({ enabled: 'false' }).enabled, false);
  assert.deepEqual(parseAccountConcurrencyAccountInput({ limit: '', per_minute: '', balanced: 'on' }),
    { limit: null, per_minute: null, balanced: true });
  for (const bad of [{ limit: '0' }, { limit: '501' }, { per_minute: '-1' }, { per_minute: '10001' }]) {
    assert.throws(() => parseAccountConcurrencyAccountInput(bad));
  }
  const settings = normalizeAccountConcurrency({ enabled: true, per_minute: 15, accounts: {
    a: { limit: 8, per_minute: 0 }, b: { limit: -1, per_minute: null },
  } });
  assert.deepEqual(accountLimits(settings, 'a'), { limit: 8, perMinute: Infinity });
  assert.deepEqual(accountLimits(settings, 'b'), { limit: 12, perMinute: 15 });
});

test('balance pool filters membership and exhaustion before ranking by weekly allowance', () => {
  const ids = ['home', 'best', 'unknown', 'off', 'provider', 'expired', 'status', 'blocked', 'problem',
    'rejected', 'exhausted', 'model', 'usage', 'family'];
  const accounts = Object.fromEntries(ids.map((id) => [id, { id, provider: 'claude', status: 'healthy' }]));
  accounts.best.status = 'stored';
  accounts.provider.provider = 'codex';
  accounts.expired.expires_at = new Date(0).toISOString();
  accounts.status.status = 'disabled';
  const settings = { balance_enabled: true, accounts: Object.fromEntries(ids.map((id) => [id, { balanced: id !== 'off' }])) };
  const options = {
    settings, now: 100, homeAccount: accounts.home, family: 'opus', device: { blocked_account_ids: ['blocked'] },
    store: { accountById: (id) => accounts[id], failoverCandidateProblem: (account) => account.id === 'problem' },
    acceptCandidate: (account) => account.id !== 'rejected',
    exhaustion: { exhausted: (id) => id === 'exhausted', modelExhausted: (id, family) => id === 'model' && family === 'opus' },
    usageSnapshotFor(id) {
      if (id === 'unknown') throw new Error('no reading');
      return { windows: [{ kind: id === 'family' ? 'opus_weekly' : 'weekly',
        remaining_percent: { best: 80, home: 20, family: 0, usage: 0 }[id] ?? 50 }] };
    },
  };
  assert.deepEqual(balancePool(options).map(({ id }) => id), ['best', 'home', 'unknown']);
  assert.deepEqual(balancePool({ ...options, homeAccount: accounts.off }), []);
  assert.deepEqual(balancePool({ ...options, settings: { ...settings, balance_enabled: false } }), []);
});
