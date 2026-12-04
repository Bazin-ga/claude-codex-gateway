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
