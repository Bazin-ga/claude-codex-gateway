import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { CredentialStore } from '../lib/store.js';
import { QuotaExhaustion, beginFailover } from '../lib/account-failover.js';

// Expiring quota moves devices proactively, so a person's own choice of
// account has to outrank it for a while. (release/sg has no private accounts,
// guest keys or reserve; main's version of this file also covers those.)

const HOUR = 60 * 60_000;

function usage(weekly, resetsInHours, now = Date.now()) {
  return {
    status: 'available',
    fetched_at: new Date(now).toISOString(),
    windows: [
      { kind: 'five_hour', remaining_percent: 90, resets_at: new Date(now + 2 * HOUR).toISOString() },
      { kind: 'weekly', remaining_percent: weekly, resets_at: new Date(now + resetsInHours * HOUR).toISOString() },
    ],
  };
}

async function newStore() {
  const store = await new CredentialStore(await mkdtemp(join(tmpdir(), 'credential-console-expiring-access-')), {
    allowKeyInit: true,
  }).init();
  await store.setExpiringQuota({
    enabled: true, windowHours: '36', startPercent: '40', endPercent: '0', holdHours: '6', actor: 'test',
  });
  return store;
}

async function claude(store, alias) {
  return store.addAccount({ provider: 'claude', alias, credential: { oauth_token: `token-${alias}` } });
}

function deviceById(store, id) {
  return store.state.devices.find((entry) => entry.id === id);
}

function begin(store, device, readings, { now = Date.now() } = {}) {
  return beginFailover({
    store,
    device,
    account: store.accountById(device.selected_account_id ?? device.account_id),
    exhaustion: new QuotaExhaustion(),
    usageSnapshotFor: (id) => readings[id] ?? null,
    logPrefix: 'test',
    now: () => now,
  });
}

test('an account chosen by hand is not overridden for one hold', async () => {
  const store = await newStore();
  const home = await claude(store, 'claude-home');
  const other = await claude(store, 'claude-other');
  const expiring = await claude(store, 'claude-expiring');
  for (const id of [home.id, other.id]) {
    await store.setAccountFailover(id, { enabled: true, backupAccountIds: [expiring.id], actor: 'test' });
  }
  const issued = await store.issueDeviceCredential({ accountId: home.id, memberLabel: 'm', deviceName: 'd' });
  const id = issued.device.id;
  const now = Date.now();
  const readings = {
    [home.id]: usage(60, 100, now),
    [other.id]: usage(60, 100, now),
    [expiring.id]: usage(70, 10, now),
  };
  assert.equal(begin(store, deviceById(store, id), readings, { now }).account.id, expiring.id,
    'a device nobody touched is moved');

  await store.configureDeviceAccount({ deviceId: id, selectedAccountId: other.id, actor: 'member' });
  assert.equal(begin(store, deviceById(store, id), readings, { now }).account.id, other.id,
    'a member just picked this account');
  assert.equal(begin(store, deviceById(store, id), readings, { now: now + 7 * HOUR }).account.id, expiring.id,
    'after one hold the choice no longer blocks the move');

  await store.switchDeviceAccount({ deviceId: id, selectedAccountId: other.id, actorDeviceId: id });
  assert.equal(begin(store, deviceById(store, id), readings, { now }).account.id, other.id,
    'a switch the device made itself counts too');
});

test('"Return now" from the console sticks instead of bouncing back to the expiring account', async () => {
  const store = await newStore();
  const home = await claude(store, 'claude-home');
  const expiring = await claude(store, 'claude-expiring');
  await store.setAccountFailover(home.id, { enabled: true, backupAccountIds: [expiring.id], actor: 'test' });
  const issued = await store.issueDeviceCredential({ accountId: home.id, memberLabel: 'm', deviceName: 'd' });
  const id = issued.device.id;
  const now = Date.now();
  await store.failoverDeviceAccount({
    deviceId: id, homeAccountId: home.id, fromAccountId: home.id, toAccountId: expiring.id,
    returnAfterMs: now + 6 * HOUR, kind: 'expiring', resetsAtMs: now + 10 * HOUR,
  });
  const result = await store.failbackDeviceAccount({ deviceId: id, reason: 'by hand', actor: 'admin' });
  assert.equal(result.outcome, 'success');
  const readings = { [home.id]: usage(60, 100, now), [expiring.id]: usage(70, 10, now) };
  assert.equal(begin(store, deviceById(store, id), readings, { now }).account.id, home.id);

  // The gateway's own failback is not a person's choice.
  await store.failoverDeviceAccount({
    deviceId: id, homeAccountId: home.id, fromAccountId: home.id, toAccountId: expiring.id,
    returnAfterMs: now + 6 * HOUR, kind: 'expiring', resetsAtMs: now + 10 * HOUR,
  });
  const before = deviceById(store, id).account_chosen_at;
  await store.failbackDeviceAccount({ deviceId: id, reason: 'reset' });
  assert.equal(deviceById(store, id).account_chosen_at, before);
});

test('a device that was already on a backup goes back to it, not to an exhausted home, when the stay ends', async () => {
  const store = await newStore();
  const home = await claude(store, 'claude-home');
  const backup = await claude(store, 'claude-backup');
  const expiring = await claude(store, 'claude-expiring');
  await store.setAccountFailover(home.id, {
    enabled: true, backupAccountIds: [backup.id, expiring.id], actor: 'test',
  });
  const issued = await store.issueDeviceCredential({ accountId: home.id, memberLabel: 'm', deviceName: 'd' });
  const id = issued.device.id;
  const now = Date.now();
  const exhaustion = new QuotaExhaustion();
  exhaustion.mark(home.id, { resetsAtMs: now + 30 * HOUR, claim: 'seven_day' }, now);
  // Home ran out earlier: the device is on its backup.
  await store.failoverDeviceAccount({
    deviceId: id, homeAccountId: home.id, fromAccountId: home.id, toAccountId: backup.id,
    returnAfterMs: now + 30 * HOUR, reason: 'quota exhausted on claude-home',
  });
  const readings = {
    [home.id]: usage(0, 30, now),
    [backup.id]: usage(50, 100, now),
    [expiring.id]: usage(70, 10, now),
  };
  const run = (at) => beginFailover({
    store,
    device: deviceById(store, id),
    account: store.accountById(deviceById(store, id).selected_account_id),
    exhaustion,
    usageSnapshotFor: (accountId) => readings[accountId] ?? null,
    logPrefix: 'test',
    now: () => at,
  });
  const moved = run(now);
  assert.equal(moved.account.id, expiring.id, 'lent to the expiring account');
  moved.recordMove();
  await store.serialized(async () => {});
  assert.equal(deviceById(store, id).account_failover.from_account_id, backup.id);
  assert.equal(deviceById(store, id).account_failover.home_account_id, home.id, 'home is kept');

  // The hold is over and the account is under the line; home is still out.
  readings[expiring.id] = usage(2, 3, now + 7 * HOUR);
  const back = run(now + 7 * HOUR);
  assert.equal(back.account.id, backup.id);
  await store.serialized(async () => {});
  const marker = deviceById(store, id).account_failover;
  assert.equal(deviceById(store, id).selected_account_id, backup.id);
  assert.equal(marker.kind, undefined, 'an ordinary failover marker again');
  assert.equal(marker.home_account_id, home.id, 'and it still returns home once home recovers');
});

test('with neither home nor the earlier backup usable, the device stays where it is', async () => {
  const store = await newStore();
  const home = await claude(store, 'claude-home');
  const backup = await claude(store, 'claude-backup');
  const expiring = await claude(store, 'claude-expiring');
  await store.setAccountFailover(home.id, {
    enabled: true, backupAccountIds: [backup.id, expiring.id], actor: 'test',
  });
  const issued = await store.issueDeviceCredential({ accountId: home.id, memberLabel: 'm', deviceName: 'd' });
  const id = issued.device.id;
  const now = Date.now();
  await store.failoverDeviceAccount({
    deviceId: id, homeAccountId: home.id, fromAccountId: home.id, toAccountId: backup.id,
    returnAfterMs: now + 30 * HOUR,
  });
  await store.failoverDeviceAccount({
    deviceId: id, homeAccountId: home.id, fromAccountId: backup.id, toAccountId: expiring.id,
    returnAfterMs: now - HOUR, kind: 'expiring', resetsAtMs: now + 3 * HOUR,
  });
  const exhaustion = new QuotaExhaustion();
  exhaustion.mark(home.id, { resetsAtMs: now + 30 * HOUR, claim: 'seven_day' }, now);
  exhaustion.mark(backup.id, { resetsAtMs: now + 2 * HOUR, claim: 'five_hour' }, now);
  const state = beginFailover({
    store,
    device: deviceById(store, id),
    account: store.accountById(expiring.id),
    exhaustion,
    usageSnapshotFor: (accountId) => ({ [expiring.id]: usage(2, 3, now) })[accountId] ?? null,
    logPrefix: 'test',
    now: () => now,
  });
  assert.equal(state.account.id, expiring.id);
});
