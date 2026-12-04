import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { CredentialStore } from '../lib/store.js';
import { QuotaExhaustion, beginFailover } from '../lib/account-failover.js';

// Expiring quota moves devices proactively, so who may be moved where matters
// more than it does for failover on exhaustion. These cases are the Chicago
// console's: private accounts in each other's chains, a guest pool, a reserve,
// and members who switch devices themselves.

const HOUR = 60 * 60_000;
const MACHINE_A = 'machine-aaaaaaaaaaaaaaaa';
const MACHINE_B = 'machine-bbbbbbbbbbbbbbbb';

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

function begin(store, device, readings, { now = Date.now(), reservedFor } = {}) {
  return beginFailover({
    store,
    device,
    account: store.accountById(device.selected_account_id ?? device.account_id),
    exhaustion: new QuotaExhaustion(),
    usageSnapshotFor: (id) => readings[id] ?? null,
    ...(reservedFor ? { reservedFor } : {}),
    logPrefix: 'test',
    now: () => now,
  });
}

/**
 * Chicago's shape: claude-jinglin (private to machine A) backs up onto
 * claude-atropos (private to machine B) and then the public claude-zucan.
 */
async function privateChain() {
  const store = await newStore();
  const jinglin = await claude(store, 'claude-jinglin');
  const atropos = await claude(store, 'claude-atropos');
  const zucan = await claude(store, 'claude-zucan');
  const onA = await store.issueDeviceCredential({
    accountId: jinglin.id, memberLabel: 'm', deviceName: 'on-a', machineId: MACHINE_A,
  });
  const onB = await store.issueDeviceCredential({
    accountId: jinglin.id, memberLabel: 'm', deviceName: 'on-b', machineId: MACHINE_B,
  });
  await store.setAccountRestriction(jinglin.id, { enabled: true, machineIds: [MACHINE_A, MACHINE_B] });
  await store.setAccountRestriction(atropos.id, { enabled: true, machineIds: [MACHINE_B] });
  await store.setAccountFailover(jinglin.id, {
    enabled: true, backupAccountIds: [atropos.id, zucan.id], actor: 'test',
  });
  return { store, jinglin, atropos, zucan, onA: onA.device.id, onB: onB.device.id };
}

test('a private account in the chain is never a target for a machine it is not kept for', async () => {
  const { store, jinglin, atropos, zucan, onA } = await privateChain();
  const now = Date.now();
  const readings = {
    [jinglin.id]: usage(60, 100, now),
    [atropos.id]: usage(80, 10, now),
    [zucan.id]: usage(50, 100, now),
  };
  assert.equal(begin(store, deviceById(store, onA), readings, { now }).account.id, jinglin.id,
    'atropos is expiring, but machine A may not use it, and zucan is not expiring');
  readings[zucan.id] = usage(70, 12, now);
  assert.equal(begin(store, deviceById(store, onA), readings, { now }).account.id, zucan.id,
    'the private account is skipped and the next expiring account in the chain is taken');
});

test('a private account is a target for the machines it is kept for', async () => {
  const { store, jinglin, atropos, zucan, onB } = await privateChain();
  const now = Date.now();
  const readings = {
    [jinglin.id]: usage(60, 100, now),
    [atropos.id]: usage(80, 10, now),
    [zucan.id]: usage(70, 12, now),
  };
  const state = begin(store, deviceById(store, onB), readings, { now });
  assert.equal(state.account.id, atropos.id);
  state.recordMove();
  await store.serialized(async () => {});
  assert.equal(deviceById(store, onB).selected_account_id, atropos.id);
});

test('a device held on an account that has since been made private to other machines goes home', async () => {
  const { store, jinglin, zucan, onA } = await privateChain();
  const now = Date.now();
  await store.failoverDeviceAccount({
    deviceId: onA,
    homeAccountId: jinglin.id,
    fromAccountId: jinglin.id,
    toAccountId: zucan.id,
    returnAfterMs: now + 5 * HOUR,
    kind: 'expiring',
    resetsAtMs: now + 10 * HOUR,
  });
  // zucan made private to machine B only; device A must not stay on it.
  zucan.restriction = { enabled: true, machine_ids: [MACHINE_B] };
  const readings = { [jinglin.id]: usage(60, 100, now), [zucan.id]: usage(70, 10, now) };
  assert.equal(begin(store, deviceById(store, onA), readings, { now }).account.id, jinglin.id);
});

test('the store refuses to record a move onto a private account for another machine', async () => {
  const { store, jinglin, atropos, onA } = await privateChain();
  await assert.rejects(store.failoverDeviceAccount({
    deviceId: onA,
    homeAccountId: jinglin.id,
    fromAccountId: jinglin.id,
    toAccountId: atropos.id,
    returnAfterMs: Date.now() + HOUR,
    kind: 'expiring',
  }), (error) => error.code === 'ACCOUNT_RESTRICTED');
});

test('a guest key is only moved onto an account open to guests', async () => {
  const store = await newStore();
  const pool = await claude(store, 'claude-pool');
  const team = await claude(store, 'claude-team');
  const otherPool = await claude(store, 'claude-pool-2');
  await store.setAccountGuestPool(pool.id, { enabled: true, actor: 'test' });
  await store.setAccountGuestPool(otherPool.id, { enabled: true, actor: 'test' });
  await store.setAccountFailover(pool.id, {
    enabled: true, backupAccountIds: [team.id, otherPool.id], actor: 'test',
  });
  await store.createGuestKey({
    name: 'visitor', budgetMicroUsd: 20_000_000, accountIds: { claude: pool.id }, actor: 'test',
  });
  const guest = store.state.devices.find((entry) => entry.guest_key_id);
  const member = await store.issueDeviceCredential({ accountId: pool.id, memberLabel: 'm', deviceName: 'member' });
  const now = Date.now();
  const readings = {
    [pool.id]: usage(60, 100, now),
    [team.id]: usage(80, 10, now),
    [otherPool.id]: usage(50, 100, now),
  };
  assert.equal(begin(store, guest, readings, { now }).account.id, pool.id,
    'the team account is expiring, but it is not open to guests');
  assert.equal(begin(store, deviceById(store, member.device.id), readings, { now }).account.id, team.id,
    'a member device on the same account is moved');
  readings[otherPool.id] = usage(70, 12, now);
  assert.equal(begin(store, guest, readings, { now }).account.id, otherPool.id,
    'an expiring account in the guest pool is fine for a guest');
});

test('an account held in reserve for this device is not a target', async () => {
  const store = await newStore();
  const home = await claude(store, 'claude-home');
  const reserved = await claude(store, 'claude-reserved');
  await store.setAccountFailover(home.id, { enabled: true, backupAccountIds: [reserved.id], actor: 'test' });
  const issued = await store.issueDeviceCredential({ accountId: home.id, memberLabel: 'm', deviceName: 'd' });
  const now = Date.now();
  const readings = { [home.id]: usage(60, 100, now), [reserved.id]: usage(35, 10, now) };
  const reservedFor = (candidate) => (candidate.id === reserved.id ? { until: now + 10 * HOUR } : null);
  assert.equal(begin(store, deviceById(store, issued.device.id), readings, { now, reservedFor }).account.id, home.id);
  assert.equal(begin(store, deviceById(store, issued.device.id), readings, { now }).account.id, reserved.id,
    'the same account without the reserve is taken');
});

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
