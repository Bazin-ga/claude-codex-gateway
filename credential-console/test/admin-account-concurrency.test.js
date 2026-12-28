import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CredentialStore } from '../lib/store.js';
import { createCredentialConsole } from '../server.js';
import { accountConcurrency } from '../lib/account-concurrency.js';

const path = '/admin/account-concurrency';
const fields = {
  enabled: '1', default_limit: '17', per_minute: '80', wait_seconds: '75',
  max_waiting: '55', balance_enabled: '1', spill_seconds: '6',
};
const override = { limit: '4', per_minute: '0', balanced: '1' };

async function fixture(context) {
  const home = await mkdtemp(join(tmpdir(), 'admin-concurrency-'));
  const store = await new CredentialStore(home, { allowKeyInit: true }).init();
  const { id } = await store.addAccount({ provider: 'claude', alias: 'first', credential: { oauth_token: 'secret-value' } });
  const codex = await store.addAccount({ provider: 'codex', alias: 'second' });
  const app = await createCredentialConsole({
    store, adminAuth: 'tailscale', cookieSecure: false, publicBaseUrl: 'http://console.test',
    codexManagedRefresher: false,
    usageMonitor: {
      snapshotForAccount: (key) => key === id ? { windows: [{ kind: 'weekly', remaining_percent: 71 }] } : null,
      refreshAccount: async () => null, stop() {},
    },
  });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  context.after(async () => {
    await new Promise((resolve) => app.server.close(resolve));
    await app.stop?.();
    await rm(home, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const headers = { 'Tailscale-User-Login': 'owner@example.test' };
  const page = async (url = '/admin') => (await fetch(base + url, { headers })).text();
  const response = await fetch(`${base}/admin`, { headers });
  assert.equal(response.status, 200);
  headers.Cookie = response.headers.getSetCookie()[0].split(';')[0];
  const csrf = /name="csrf" value="([^"]+)"/.exec(await response.text())[1];
  // A browser sends `Origin: null` here: every page carries Referrer-Policy: no-referrer.
  const post = (url, data) => fetch(base + url, {
    method: 'POST', redirect: 'manual', headers: { ...headers, Origin: 'null' }, body: new URLSearchParams({ csrf, ...data }),
  });
  return { home, store, id, codex, base, headers, page, post, accountPath: `${path}/accounts/${id}` };
}

test('both forms show saved values, survive reload and clear overrides on request or deletion', async (context) => {
  const app = await fixture(context);
  const { store, id, accountPath } = app;
  const response = await app.post(path, fields);
  assert.equal(response.status, 303);
  assert.equal(response.headers.get('location'), `/admin#account-concurrency`);
  assert.equal((await app.post(accountPath, override)).headers.get('location'), `/admin#concurrency-${id}`);
  const html = await app.page();
  assert.doesNotMatch(html, /secret-value/);
  const card = html.split('id="account-concurrency"')[1].split('</article>')[0];
  const global = card.split('</form>')[0];
  for (const [name, value] of Object.entries(fields)) {
    assert.match(global, new RegExp(`name="${name}"[^>]*value="${value}"${value === '1' ? ' checked' : ''}`));
  }
  assert.ok(card.includes(`id="concurrency-${app.codex.id}"`));
  const row = (text) => text.split(`id="concurrency-${id}"`)[1].split('</tr>')[0];
  assert.match(row(card), /71%/);
  assert.match(row(card), /0 \/ 4/);
  assert.match(row(card), /name="limit"[^>]*value="4" placeholder="17"/);
  assert.match(row(card), /name="per_minute"[^>]*value="0" placeholder="80"/);
  assert.match(row(card), /name="balanced" value="1" checked/);
  for (const event of ['account_concurrency_updated', 'account_concurrency_account_updated']) {
    assert.ok(store.state.audit.some((entry) => entry.event === event && entry.actor === 'owner@example.test'));
  }
  const reload = async () => (await new CredentialStore(app.home).init()).accountConcurrencySettings();
  assert.deepEqual(await reload(), store.accountConcurrencySettings());
  await app.post(accountPath, { limit: '', per_minute: '' });
  assert.deepEqual(store.accountConcurrencySettings().accounts[id], { limit: null, per_minute: null, balanced: false });
  const cleared = row(await app.page());
  assert.match(cleared, /0 \/ 17/);
  assert.match(cleared, /value="" placeholder="80"/);
  await store.deleteAccount(id, { confirmAlias: 'first' });
  assert.equal(store.accountConcurrencySettings().accounts[id], undefined);
  assert.equal((await reload()).accounts[id], undefined);
});

test('invalid bounds, forged requests and missing admin identity cannot change settings', async (context) => {
  const app = await fixture(context);
  for (const [url, data] of [[path, { ...fields, default_limit: '501' }], [app.accountPath, { ...override, per_minute: '-1' }]]) {
    const location = (await app.post(url, data)).headers.get('location');
    assert.match(location, /^\/admin\?error=.+#/);
    assert.match(await app.page(location), /role="alert">[^<]+/);
    assert.equal((await app.post(url, { ...data, csrf: 'bad' })).status, 403);
    assert.equal((await fetch(app.base + url, { method: 'POST' })).status, 403);
  }
  assert.equal((await fetch(`${app.base}${path}.json`)).status, 403);
  assert.equal(app.store.state.account_concurrency, undefined);
});

test('live readings are uncached and expose only account IDs, limits and counters', async (context) => {
  const app = await fixture(context);
  await app.post(path, fields);
  const slot = accountConcurrency.tryAcquire({ accountId: app.id, deviceId: 'device', limitsFor: () => ({ limit: 17, perMinute: 80 }) });
  context.after(() => slot.release());
  const response = await fetch(`${app.base}${path}.json`, { headers: app.headers });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const { accounts } = await response.json();
  assert.equal(accounts.length, 2);
  const row = accounts.find((entry) => entry.id === app.id);
  assert.ok(Number.isFinite(Date.parse(row.peak_at)));
  assert.deepEqual(row, {
    id: app.id, limit: 17, weekly_remaining: 71, active: 1, waiting: 0, last_minute: 1, peak_active: 1, peak_at: row.peak_at,
  });
});
