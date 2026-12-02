import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { handleClaudeProxy } from '../lib/proxy.js';
import { CredentialStore } from '../lib/store.js';
import { QuotaExhaustion, beginFailover } from '../lib/account-failover.js';
import {
  EXPIRING_QUOTA_DEFAULTS,
  expiringMoveHolds,
  expiringQuotaStatus,
  expiringThresholdPercent,
  normalizeExpiringQuota,
  parseExpiringQuotaInput,
} from '../lib/expiring-quota.js';

const HOUR = 60 * 60_000;
const ON = { ...EXPIRING_QUOTA_DEFAULTS, enabled: true };

/** A usage reading: `weekly`% left of a week resetting in `resetsInHours`. */
function usage(weekly, resetsInHours, { fiveHour = 90, now = Date.now() } = {}) {
  return {
    status: 'available',
    fetched_at: new Date(now).toISOString(),
    windows: [
      { kind: 'five_hour', remaining_percent: fiveHour, resets_at: new Date(now + 2 * HOUR).toISOString() },
      { kind: 'weekly', remaining_percent: weekly, resets_at: new Date(now + resetsInHours * HOUR).toISOString() },
    ],
  };
}

async function fleet({ backups = ['backup', 'spare'], settings = ON } = {}) {
  const home = await mkdtemp(join(tmpdir(), 'credential-console-expiring-'));
  const store = await new CredentialStore(home, { allowKeyInit: true }).init();
  const accounts = {};
  for (const name of ['home', 'backup', 'spare']) {
    accounts[name] = await store.addAccount({
      provider: 'claude',
      alias: `claude-${name}`,
      credential: { oauth_token: `token-${name}` },
    });
  }
  await store.setAccountFailover(accounts.home.id, {
    enabled: true,
    backupAccountIds: backups.map((name) => accounts[name].id),
    actor: 'test',
  });
  if (settings) {
    await store.setExpiringQuota({
      enabled: settings.enabled,
      windowHours: String(settings.window_hours),
      startPercent: String(settings.start_percent),
      endPercent: String(settings.end_percent),
      holdHours: String(settings.hold_hours),
      actor: 'test',
    });
  }
  const issued = await store.issueDeviceCredential({
    accountId: accounts.home.id,
    memberLabel: 'member@example.com',
    deviceName: 'member-laptop',
  });
  const device = () => store.state.devices.find((entry) => entry.id === issued.device.id);
  return { store, accounts, device, deviceToken: issued.token };
}

/** The store persists on its own queue; wait for anything already scheduled. */
async function settled(store) {
  await store.serialized(async () => {});
}

function begin({ store, device, account, readings, exhaustion = new QuotaExhaustion(), now = Date.now() }) {
  return beginFailover({
    store,
    device,
    account,
    exhaustion,
    usageSnapshotFor: (id) => readings[id] ?? null,
    logPrefix: 'test',
    now: () => now,
  });
}

/** Put the device on `to` the way a recorded expiring move would. */
async function moveForExpiring(store, device, from, to, { holdUntil, resetsAt }) {
  await store.failoverDeviceAccount({
    deviceId: device.id,
    homeAccountId: from.id,
    fromAccountId: from.id,
    toAccountId: to.id,
    returnAfterMs: holdUntil,
    kind: 'expiring',
    resetsAtMs: resetsAt,
    reason: 'test',
  });
}

test('the threshold falls linearly from the start of the window to the reset', () => {
  assert.equal(expiringThresholdPercent(ON, 36), 40);
  assert.equal(expiringThresholdPercent(ON, 18), 20);
  assert.equal(expiringThresholdPercent(ON, 9), 10);
  assert.equal(expiringThresholdPercent(ON, 0.5), 0.6);
  assert.equal(expiringThresholdPercent(ON, 36.5), null, 'outside the window there is no threshold');
  assert.equal(expiringThresholdPercent({ ...ON, start_percent: 50, end_percent: 10 }, 18), 30);
});

test('an account qualifies only inside the window, above the line, with room in its five-hour window', () => {
  const now = Date.now();
  const account = { id: 'a' };
  assert.equal(expiringQuotaStatus(account, usage(74, 17, { now }), ON, now).qualifies, true,
    'the Singapore case: 74% left 17 hours before the reset');
  assert.equal(expiringQuotaStatus(account, usage(31, 39, { now }), ON, now).reason, 'not_yet');
  assert.equal(expiringQuotaStatus(account, usage(15, 18, { now }), ON, now).reason, 'below_line');
  assert.equal(expiringQuotaStatus(account, usage(0, 1, { now }), ON, now).reason, 'below_line',
    'nothing left is nothing to spend, even where the line is at zero');
  assert.equal(expiringQuotaStatus(account, usage(80, 10, { now, fiveHour: 1 }), ON, now).reason, 'five_hour_used_up');
  assert.equal(expiringQuotaStatus(account, usage(80, -1, { now }), ON, now).reason, 'no_reading',
    'a reading of a week that has already reset says nothing about the new one');
  assert.equal(expiringQuotaStatus(account, usage(80, 10, { now }), { ...ON, excluded_account_ids: ['a'] }, now).reason,
    'excluded');
});

test('settings that cannot be understood read as off, and the form is validated', () => {
  assert.deepEqual(normalizeExpiringQuota({ enabled: 'yes', window_hours: 900, start_percent: -1 }), {
    ...EXPIRING_QUOTA_DEFAULTS,
    excluded_account_ids: [],
  });
  assert.throws(() => parseExpiringQuotaInput({
    enabled: true, windowHours: '0', startPercent: '40', endPercent: '0', holdHours: '6',
  }), /window/);
  assert.throws(() => parseExpiringQuotaInput({
    enabled: true, windowHours: '36', startPercent: '140', endPercent: '0', holdHours: '6',
  }), /starting threshold/);
  assert.deepEqual(parseExpiringQuotaInput({
    enabled: true, windowHours: '36', startPercent: '40', endPercent: '0', holdHours: '1.5',
  }), { enabled: true, window_hours: 36, start_percent: 40, end_percent: 0, hold_hours: 1.5 });
});

test('a device moves to a chain account whose week is about to reset unused, and is held there', async () => {
  const { store, accounts, device } = await fleet();
  const now = Date.now();
  const readings = {
    [accounts.home.id]: usage(60, 100, { now }),
    [accounts.backup.id]: usage(20, 30, { now }),
    [accounts.spare.id]: usage(74, 17, { now }),
  };
  const state = begin({ store, device: device(), account: store.accountById(accounts.home.id), readings, now });
  assert.equal(state.account.id, accounts.spare.id,
    'the expiring account is taken even though it comes second in the chain');
  assert.equal(state.preflight, true);
  state.recordMove();
  await settled(store);
  const marker = device().account_failover;
  assert.equal(device().selected_account_id, accounts.spare.id);
  assert.equal(marker.kind, 'expiring');
  assert.equal(marker.home_account_id, accounts.home.id);
  assert.equal(Date.parse(marker.hold_until), now + 6 * HOUR);
  assert.equal(Date.parse(marker.resets_at), now + 17 * HOUR);
  const audit = store.state.audit.at(-1);
  assert.equal(audit.type ?? audit.event, 'device_account_failover');
});

test('the hold never outlasts the weekly reset', async () => {
  const { store, accounts, device } = await fleet();
  const now = Date.now();
  const readings = {
    [accounts.home.id]: usage(60, 100, { now }),
    [accounts.backup.id]: usage(30, 2, { now }),
  };
  const state = begin({ store, device: device(), account: store.accountById(accounts.home.id), readings, now });
  assert.equal(state.account.id, accounts.backup.id);
  state.recordMove();
  await settled(store);
  assert.equal(Date.parse(device().account_failover.hold_until), now + 2 * HOUR);
});

test('nothing moves when the feature is off, when the home account is expiring itself, or for an excluded account', async () => {
  const now = Date.now();
  {
    const { store, accounts, device } = await fleet({ settings: { ...ON, enabled: false } });
    const readings = { [accounts.home.id]: usage(60, 100, { now }), [accounts.backup.id]: usage(74, 17, { now }) };
    assert.equal(begin({ store, device: device(), account: store.accountById(accounts.home.id), readings, now })
      .account.id, accounts.home.id);
  }
  {
    const { store, accounts, device } = await fleet();
    const readings = { [accounts.home.id]: usage(50, 10, { now }), [accounts.backup.id]: usage(74, 17, { now }) };
    assert.equal(begin({ store, device: device(), account: store.accountById(accounts.home.id), readings, now })
      .account.id, accounts.home.id, 'an expiring home is already the right place to be');
  }
  {
    const { store, accounts, device } = await fleet({ backups: ['backup'] });
    await store.setExpiringQuotaExclusion(accounts.backup.id, { excluded: true, actor: 'test' });
    const readings = { [accounts.home.id]: usage(60, 100, { now }), [accounts.backup.id]: usage(74, 17, { now }) };
    assert.equal(begin({ store, device: device(), account: store.accountById(accounts.home.id), readings, now })
      .account.id, accounts.home.id);
    assert.deepEqual(store.expiringQuotaSettings().excluded_account_ids, [accounts.backup.id]);
  }
});

test('an account outside every chain the device has is never a target', async () => {
  const { store, accounts, device } = await fleet({ backups: ['backup'] });
  const now = Date.now();
  const readings = {
    [accounts.home.id]: usage(60, 100, { now }),
    [accounts.backup.id]: usage(10, 100, { now }),
    [accounts.spare.id]: usage(90, 5, { now }),
  };
  assert.equal(begin({ store, device: device(), account: store.accountById(accounts.home.id), readings, now })
    .account.id, accounts.home.id);
});

test('within its hold a device stays even after the account dips under the line', async () => {
  const { store, accounts, device } = await fleet();
  const now = Date.now();
  await moveForExpiring(store, device(), accounts.home, accounts.backup, {
    holdUntil: now + 3 * HOUR,
    resetsAt: now + 10 * HOUR,
  });
  const readings = {
    [accounts.home.id]: usage(60, 100, { now }),
    // 5% left with ten hours to go is under the line (11.1%).
    [accounts.backup.id]: usage(5, 10, { now }),
  };
  const state = begin({ store, device: device(), account: store.accountById(accounts.backup.id), readings, now });
  assert.equal(state.account.id, accounts.backup.id);
  await settled(store);
  assert.equal(device().selected_account_id, accounts.backup.id);
});

test('after the hold a device stays while the account still qualifies and goes home once it does not', async () => {
  const now = Date.now();
  {
    const { store, accounts, device } = await fleet();
    await moveForExpiring(store, device(), accounts.home, accounts.backup, {
      holdUntil: now - HOUR,
      resetsAt: now + 10 * HOUR,
    });
    const readings = { [accounts.home.id]: usage(60, 100, { now }), [accounts.backup.id]: usage(40, 10, { now }) };
    assert.equal(begin({ store, device: device(), account: store.accountById(accounts.backup.id), readings, now })
      .account.id, accounts.backup.id);
  }
  {
    const { store, accounts, device } = await fleet();
    await moveForExpiring(store, device(), accounts.home, accounts.backup, {
      holdUntil: now - HOUR,
      resetsAt: now + 10 * HOUR,
    });
    const readings = { [accounts.home.id]: usage(60, 100, { now }), [accounts.backup.id]: usage(5, 10, { now }) };
    const state = begin({ store, device: device(), account: store.accountById(accounts.backup.id), readings, now });
    assert.equal(state.account.id, accounts.home.id);
    await settled(store);
    assert.equal(device().selected_account_id, accounts.home.id);
    assert.equal(device().account_failover, undefined);
  }
});

test('the weekly reset, a refusal or switching the feature off ends the hold at once', async () => {
  const now = Date.now();
  const cases = [
    ['reset', { resetsAt: now - 1000 }, {}],
    ['refused', {}, { refused: true }],
    ['off', {}, { off: true }],
  ];
  for (const [name, markerOverrides, { refused = false, off = false }] of cases) {
    const { store, accounts, device } = await fleet();
    await moveForExpiring(store, device(), accounts.home, accounts.backup, {
      holdUntil: now + 3 * HOUR,
      resetsAt: now + 10 * HOUR,
      ...markerOverrides,
    });
    if (off) {
      await store.setExpiringQuota({
        enabled: false, windowHours: '36', startPercent: '40', endPercent: '0', holdHours: '6', actor: 'test',
      });
    }
    const exhaustion = new QuotaExhaustion();
    if (refused) exhaustion.mark(accounts.backup.id, { resetsAtMs: now + HOUR, claim: 'five_hour' }, now);
    const readings = {
      [accounts.home.id]: usage(60, 100, { now }),
      // Past its reset the account starts a fresh week.
      [accounts.backup.id]: name === 'reset' ? usage(100, 168, { now }) : usage(70, 10, { now }),
    };
    const state = begin({
      store, device: device(), account: store.accountById(accounts.backup.id), readings, exhaustion, now,
    });
    assert.equal(state.account.id, accounts.home.id, name);
  }
});

test('the hold check itself: hold first, then the line', () => {
  const now = Date.now();
  const marker = {
    kind: 'expiring',
    hold_until: new Date(now + HOUR).toISOString(),
    resets_at: new Date(now + 5 * HOUR).toISOString(),
  };
  assert.equal(expiringMoveHolds(marker, { settings: ON, status: { qualifies: false }, now }), true);
  assert.equal(expiringMoveHolds(marker, { settings: ON, status: { qualifies: false }, now: now + 2 * HOUR }), false);
  assert.equal(expiringMoveHolds(marker, { settings: ON, status: { qualifies: true }, now: now + 2 * HOUR }), true);
  assert.equal(expiringMoveHolds({ ...marker, kind: undefined }, { settings: ON, status: { qualifies: true }, now }),
    false, 'an ordinary failover is not held');
});

test('an exhausted home fails over to the expiring backup first', async () => {
  const { store, accounts, device } = await fleet();
  const now = Date.now();
  const exhaustion = new QuotaExhaustion();
  exhaustion.mark(accounts.home.id, { resetsAtMs: now + HOUR, claim: 'five_hour' }, now);
  const readings = {
    [accounts.home.id]: usage(60, 100, { now }),
    [accounts.backup.id]: usage(50, 100, { now }),
    [accounts.spare.id]: usage(74, 17, { now }),
  };
  const state = begin({ store, device: device(), account: store.accountById(accounts.home.id), readings, exhaustion, now });
  assert.equal(state.account.id, accounts.spare.id);
});

test('through the proxy: the request is answered by the expiring account and the device stays there', { timeout: 20_000 }, async (t) => {
  const { store, accounts, device, deviceToken } = await fleet();
  const now = Date.now();
  const readings = {
    [accounts.home.id]: usage(60, 100, { now }),
    [accounts.backup.id]: usage(20, 100, { now }),
    [accounts.spare.id]: usage(74, 17, { now }),
  };
  const seen = [];
  const upstream = http.createServer(async (req, res) => {
    for await (const chunk of req) void chunk;
    seen.push(String(req.headers.authorization ?? '').replace(/^Bearer /, ''));
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ id: 'msg', type: 'message', content: [] }));
  });
  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  const proxy = http.createServer((req, res) => {
    handleClaudeProxy(req, res, {
      store,
      upstreamBaseUrl: `http://127.0.0.1:${upstream.address().port}`,
      exhaustion: new QuotaExhaustion(),
      usageSnapshotFor: (id) => readings[id] ?? null,
    }).catch(() => res.destroy());
  });
  await new Promise((resolve) => proxy.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    upstream.closeAllConnections?.();
    proxy.closeAllConnections?.();
    upstream.close();
    proxy.close();
  });
  const body = Buffer.from(JSON.stringify({ model: 'claude-opus-5-5', max_tokens: 8, messages: [] }));
  const send = () => new Promise((resolve, reject) => {
    const request = http.request(`http://127.0.0.1:${proxy.address().port}/claude/v1/messages`, {
      method: 'POST',
      headers: { 'X-Api-Key': deviceToken, 'Content-Type': 'application/json', 'Content-Length': body.length },
    }, (res) => {
      res.resume();
      res.once('end', () => resolve(res.statusCode));
    });
    request.once('error', reject);
    request.end(body);
  });
  assert.equal(await send(), 200);
  await settled(store);
  assert.equal(device().selected_account_id, accounts.spare.id);
  assert.equal(device().account_failover.kind, 'expiring');
  // Under the line now, but the hold keeps the next request there too.
  readings[accounts.spare.id] = usage(3, 16, { now });
  assert.equal(await send(), 200);
  await settled(store);
  assert.deepEqual(seen, ['token-spare', 'token-spare']);
  assert.equal(device().selected_account_id, accounts.spare.id);
});
