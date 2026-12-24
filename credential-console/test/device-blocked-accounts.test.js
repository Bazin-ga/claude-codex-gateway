import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { QuotaExhaustion, beginFailover } from '../lib/account-failover.js';
import { handleClaudeProxy } from '../lib/proxy.js';
import { CredentialStore } from '../lib/store.js';
import { createCredentialConsole } from '../server.js';

const RESET_SECONDS = Math.floor(Date.now() / 1000) + 3600;
const REFUSAL = {
  'content-type': 'application/json',
  'anthropic-ratelimit-unified-status': 'rejected',
  'anthropic-ratelimit-unified-representative-claim': 'seven_day',
  'anthropic-ratelimit-unified-reset': String(RESET_SECONDS),
  'anthropic-ratelimit-unified-5h-status': 'allowed',
  'anthropic-ratelimit-unified-7d-status': 'rejected',
};

async function fixture(t) {
  const home = await mkdtemp(join(tmpdir(), 'device-block-'));
  // The device's move is persisted after the answer is sent, so a write can still be landing.
  t.after(() => rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));
  const store = await new CredentialStore(home, { allowKeyInit: true }).init();
  const ids = {};
  for (const name of ['home', 'gm', 'spare']) {
    ids[name] = (await store.addAccount({
      provider: 'claude', alias: `claude-${name}`, credential: { oauth_token: `token-${name}` },
    })).id;
  }
  await store.setAccountFailover(ids.home, { enabled: true, backupAccountIds: [ids.gm, ids.spare] });
  const issue = (name) => store.issueDeviceCredential({
    accountId: ids.home, memberLabel: 'member', deviceName: name,
  });
  const { device: { id: deviceId }, token } = await issue('laptop');
  const other = await issue('other');
  const row = (id = deviceId) => store.state.devices.find((entry) => entry.id === id);
  const choose = (name) => store.configureDeviceAccount({ deviceId, selectedAccountId: ids[name] });
  const block = (name, blocked = true) => store.setDeviceAccountBlocked({
    deviceId, accountId: ids[name], blocked, actor: 'admin',
  });
  return { home, store, ids, deviceId, token, other, row, choose, block };
}

const failover = (f, exhaustion, id = f.deviceId) => beginFailover({
  store: f.store,
  device: f.row(id),
  account: f.store.resolveDeviceAccount(id).account,
  exhaustion,
  logPrefix: 'test',
});

test('blocking removes the account for one device, survives a restart, and can be undone', async (t) => {
  const f = await fixture(t);
  await f.choose('gm');
  await f.choose('home');
  assert.deepEqual(f.row().allowed_account_ids, [f.ids.home, f.ids.gm]);
  assert.deepEqual(await f.block('gm'), { changed: true });
  assert.deepEqual(await f.block('gm'), { changed: false });
  assert.deepEqual(f.row().allowed_account_ids, [f.ids.home]);
  assert.equal(f.row(f.other.device.id).blocked_account_ids, undefined);

  await assert.rejects(f.choose('gm'), { code: 'ACCOUNT_NOT_ALLOWED' });
  await assert.rejects(f.store.switchDeviceAccount({
    deviceId: f.deviceId, selectedAccountId: f.ids.gm, actorDeviceId: f.deviceId,
  }), { code: 'ACCOUNT_NOT_ALLOWED' });
  const bulk = await f.store.bulkConfigureDeviceAccount({ fromAccountId: f.ids.home, selectedAccountId: f.ids.gm });
  assert.deepEqual(bulk.switched, [f.other.device.id]);
  assert.match(bulk.skipped[0].reason, /blocked for this device/);

  const reopened = await new CredentialStore(f.home).init();
  assert.deepEqual(reopened.publicDevices().find((d) => d.id === f.deviceId).blocked_account_ids, [f.ids.gm]);

  await f.block('gm', false);
  assert.equal(f.row().blocked_account_ids, undefined);
  await f.choose('gm');
  assert.deepEqual(f.store.state.audit.filter((e) => /_(un)?blocked$/.test(e.event)).map((e) => [e.event, e.actor]),
    [['device_account_blocked', 'admin'], ['device_account_unblocked', 'admin']]);
});

test('failover passes over a blocked account, for that device only, even as the last resort', async (t) => {
  const f = await fixture(t);
  await f.block('gm');
  const exhaustion = new QuotaExhaustion();
  const until = Date.now() + 3600_000;
  exhaustion.mark(f.ids.home, { until });
  assert.equal(failover(f, exhaustion).account.id, f.ids.spare);
  assert.equal(failover(f, exhaustion, f.other.device.id).account.id, f.ids.gm);
  exhaustion.mark(f.ids.spare, { until });
  const last = failover(f, exhaustion);
  assert.equal(last.account.id, f.ids.home);
  assert.equal(last.nextBackup(), null);
  // The move a request in flight had already picked.
  assert.deepEqual(await f.store.failoverDeviceAccount({
    deviceId: f.deviceId, homeAccountId: f.ids.home, fromAccountId: f.ids.home, toAccountId: f.ids.gm,
  }), { outcome: 'blocked' });
  assert.ok(!(f.row().allowed_account_ids ?? []).includes(f.ids.gm));
});

test('blocking the home a moved device would return to leaves it where it is', async (t) => {
  const f = await fixture(t);
  await f.choose('gm');
  await f.store.failoverDeviceAccount({
    deviceId: f.deviceId, homeAccountId: f.ids.gm, fromAccountId: f.ids.gm, toAccountId: f.ids.spare,
  });
  await f.block('gm');
  assert.equal(f.row().account_failover, undefined);
  assert.equal(failover(f, new QuotaExhaustion()).account.id, f.ids.spare);
  assert.deepEqual(f.row().allowed_account_ids, [f.ids.home, f.ids.spare]);
});

test('a move recorded by a request that began before the block cannot lead back to the account', async (t) => {
  const f = await fixture(t);
  await f.choose('gm');
  await f.store.failoverDeviceAccount({
    deviceId: f.deviceId, homeAccountId: f.ids.gm, fromAccountId: f.ids.gm, toAccountId: f.ids.spare,
  });
  await f.block('gm');
  await f.store.failoverDeviceAccount({
    deviceId: f.deviceId, homeAccountId: f.ids.gm, fromAccountId: f.ids.spare, toAccountId: f.ids.home,
  });
  assert.equal(f.row().account_failover.home_account_id, f.ids.gm);
  assert.equal(failover(f, new QuotaExhaustion()).account.id, f.ids.home);
  await f.store.failbackDeviceAccount({ deviceId: f.deviceId });
  assert.equal(f.row().selected_account_id, f.ids.home);
});

test('the account in use and unknown accounts cannot be blocked', async (t) => {
  const f = await fixture(t);
  await f.choose('gm');
  await assert.rejects(f.block('gm'), /switch the device/);
  await assert.rejects(f.store.setDeviceAccountBlocked({
    deviceId: f.deviceId, accountId: 'nope', blocked: true,
  }), /account not found/);
  assert.equal(f.row().blocked_account_ids, undefined);
});

test('a device can be held to a single account by blocking every other one, its original included', async (t) => {
  const f = await fixture(t);
  await f.store.setAccountFailover(f.ids.spare, { enabled: true, backupAccountIds: [f.ids.home, f.ids.gm] });
  await f.choose('spare');
  await f.block('gm');
  await f.block('home');
  assert.equal(f.row().account_id, f.ids.spare);
  assert.deepEqual(f.row().allowed_account_ids, [f.ids.spare]);
  const exhaustion = new QuotaExhaustion();
  exhaustion.mark(f.ids.spare, { until: Date.now() + 3600_000 });
  const only = failover(f, exhaustion);
  assert.equal(only.account.id, f.ids.spare);
  assert.equal(only.nextBackup(), null);
  await assert.rejects(f.store.switchDeviceAccount({
    deviceId: f.deviceId, selectedAccountId: f.ids.home, actorDeviceId: f.deviceId,
  }), { code: 'ACCOUNT_NOT_ALLOWED' });
  assert.equal(f.row(f.other.device.id).account_id, f.ids.home);
  const reopened = await new CredentialStore(f.home).init();
  assert.equal(reopened.resolveDeviceAccount(f.deviceId).account.id, f.ids.spare);
});

test('a failed write leaves the device as it was', async (t) => {
  const f = await fixture(t);
  await f.choose('gm');
  await f.choose('home');
  const before = structuredClone(f.row());
  const persist = f.store.persist;
  f.store.persist = async () => { throw new Error('disk full'); };
  await assert.rejects(f.block('gm'), /disk full/);
  assert.deepEqual(f.row(), before);
  f.store.persist = persist;
  await f.choose('gm');
  Object.assign(before, structuredClone(f.row()));
  f.store.persist = async () => { throw new Error('disk full'); };
  await assert.rejects(f.block('home'), /disk full/);
  f.store.persist = persist;
  assert.deepEqual(f.row(), before);
});

test('through the proxy: a refused request never reaches the blocked account', async (t) => {
  const f = await fixture(t);
  await f.block('gm');
  const used = [];
  const upstream = http.createServer((req, res) => {
    used.push(req.headers.authorization);
    req.resume().on('end', () => {
      const spent = req.headers.authorization === 'Bearer token-home';
      res.writeHead(spent ? 429 : 200, spent ? REFUSAL : { 'content-type': 'application/json' });
      res.end(spent ? '{"type":"error","error":{"type":"rate_limit_error","message":"limit"}}' : '{"ok":true}');
    });
  });
  const listen = (server) => new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`));
  });
  const upstreamBaseUrl = await listen(upstream);
  const proxy = http.createServer((req, res) => handleClaudeProxy(req, res, {
    store: f.store, upstreamBaseUrl, exhaustion: new QuotaExhaustion(),
  }));
  const proxyUrl = await listen(proxy);
  t.after(() => { for (const s of [upstream, proxy]) { s.closeAllConnections(); s.close(); } });
  const response = await fetch(`${proxyUrl}/claude/v1/messages`, {
    method: 'POST',
    headers: { authorization: `Bearer ${f.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ model: 'claude-opus-5-5', max_tokens: 1, messages: [{ role: 'user', content: 'x' }] }),
  });
  assert.equal(response.status, 200);
  assert.deepEqual(used, ['Bearer token-home', 'Bearer token-spare']);
});

test('the dashboard blocks and unblocks, and stops offering a blocked account', async (t) => {
  const f = await fixture(t);
  const { server, stop } = await createCredentialConsole({
    store: f.store,
    adminAuth: 'open',
    cookieSecure: false,
    publicBaseUrl: 'http://console.test',
    usageMonitor: { snapshotForAccount: () => null, refreshAccount: async () => null, stop() {} },
    codexManagedRefresher: false,
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await new Promise((resolve) => server.close(resolve)); await stop?.(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const page = async () => {
    const response = await fetch(`${base}/`);
    const html = await response.text();
    const start = html.indexOf(`data-device-row="${f.deviceId}"`);
    return {
      cookie: response.headers.getSetCookie()[0].split(';')[0],
      csrf: /name="csrf" value="([^"]+)"/.exec(html)[1],
      row: html.slice(start, html.indexOf('</tr>', start)),
    };
  };
  const post = async (fields, csrf) => {
    const session = await page();
    return fetch(`${base}/devices/${f.deviceId}/blocked-accounts`, {
      method: 'POST',
      redirect: 'manual',
      headers: { Cookie: session.cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ csrf: csrf ?? session.csrf, account_id: f.ids.gm, ...fields }),
    });
  };
  const offered = (html) => /<select name="selected_account_id"[\s\S]*?<\/select>/.exec(html)[0].includes(f.ids.gm);

  assert.equal((await post({ op: 'block' }, 'wrong')).status, 403);
  assert.match((await post({ op: 'explode' })).headers.get('location'), /error=/);
  assert.equal(f.row().blocked_account_ids, undefined);
  assert.equal(offered((await page()).row), true);

  assert.equal((await post({ op: 'block' })).headers.get('location'), '/');
  assert.deepEqual(f.row().blocked_account_ids, [f.ids.gm]);
  const blocked = (await page()).row;
  assert.equal(offered(blocked), false);
  assert.match(blocked, /value="unblock"/);

  await post({ op: 'unblock' });
  assert.equal(f.row().blocked_account_ids, undefined);
});
