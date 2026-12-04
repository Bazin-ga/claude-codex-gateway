import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CredentialStore } from '../lib/store.js';
import { createCredentialConsole } from '../server.js';

const HOUR = 60 * 60_000;

// Asserted on the rendered page: a setting that saves and routes but shows
// switched off is how quota failover first shipped.

async function fixture(t, readings) {
  const home = await mkdtemp(join(tmpdir(), 'admin-expiring-console-'));
  const store = await new CredentialStore(home, { allowKeyInit: true }).init();
  const accounts = {};
  for (const name of ['home', 'backup', 'spare']) {
    accounts[name] = await store.addAccount({
      provider: 'claude',
      alias: `claude-${name}`,
      credential: { oauth_token: `token-${name}` },
    });
  }
  const created = await createCredentialConsole({
    store,
    adminAuth: 'open',
    cookieSecure: false,
    publicBaseUrl: 'http://console.test',
    usageMonitor: {
      snapshotForAccount: (id) => readings(accounts)[id] ?? null,
      refreshAccount: async () => null,
      stop() {},
    },
    codexManagedRefresher: false,
  });
  await new Promise((resolve) => created.server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise((resolve) => created.server.close(resolve));
    await created.stop?.();
    await rm(home, { recursive: true, force: true });
  });
  const baseUrl = `http://127.0.0.1:${created.server.address().port}`;
  return {
    store,
    accounts,
    baseUrl,
    async page(path = '/admin') {
      const response = await fetch(`${baseUrl}${path}`);
      const cookie = response.headers.getSetCookie()[0].split(';')[0];
      const html = await response.text();
      return { status: response.status, html, cookie, csrf: /name="csrf" value="([^"]+)"/.exec(html)?.[1] };
    },
    async post(path, fields) {
      const { cookie, csrf } = await this.page();
      return fetch(`${baseUrl}${path}`, {
        method: 'POST',
        redirect: 'manual',
        headers: { Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ csrf, ...fields }),
      });
    },
  };
}

function weekly(remaining, resetsInHours) {
  const now = Date.now();
  return {
    status: 'available',
    fetched_at: new Date(now).toISOString(),
    windows: [{ kind: 'weekly', remaining_percent: remaining, resets_at: new Date(now + resetsInHours * HOUR).toISOString() }],
  };
}

function section(html) {
  const start = html.indexOf('id="expiring-quota"');
  assert.notEqual(start, -1, 'the page has the expiring-quota section');
  return html.slice(start, html.indexOf('</article>', start));
}

const FORM = { enabled: '1', window_hours: '36', start_percent: '40', end_percent: '0', hold_hours: '6' };

test('the settings are edited from the Administration tab and the page shows what was saved', async (t) => {
  const app = await fixture(t, () => ({}));
  let html = section((await app.page()).html);
  assert.match(html, /name="enabled" value="1">/, 'off until somebody turns it on');

  let response = await app.post('/admin/expiring-quota', { ...FORM, start_percent: '45', hold_hours: '4.5' });
  assert.equal(response.status, 303);
  assert.equal(response.headers.get('location'), '/admin#expiring-quota');
  const settings = app.store.expiringQuotaSettings();
  assert.equal(settings.enabled, true);
  assert.equal(settings.start_percent, 45);
  assert.equal(settings.hold_hours, 4.5);
  html = section((await app.page()).html);
  assert.match(html, /name="enabled" value="1" checked/);
  assert.match(html, /name="start_percent"[^>]*value="45"/);
  assert.match(html, /name="hold_hours"[^>]*value="4.5"/);

  response = await app.post('/admin/expiring-quota', { ...FORM, window_hours: '500' });
  assert.match(response.headers.get('location'), /error=.*window/);
  assert.equal(app.store.expiringQuotaSettings().window_hours, 36, 'a refused form changes nothing');

  // Unchecking the box arrives as a missing field.
  const { enabled, ...off } = FORM;
  void enabled;
  await app.post('/admin/expiring-quota', off);
  assert.equal(app.store.expiringQuotaSettings().enabled, false);
});

test('each account in its window shows where it stands against the line, and can be excluded', async (t) => {
  const app = await fixture(t, (accounts) => ({
    [accounts.home.id]: weekly(60, 100),
    [accounts.backup.id]: weekly(74, 18),
    [accounts.spare.id]: weekly(5, 18),
  }));
  await app.post('/admin/expiring-quota', FORM);
  let html = section((await app.page()).html);
  const row = (id) => {
    const start = html.indexOf(`id="expiring-${id}"`);
    assert.notEqual(start, -1);
    return html.slice(start, html.indexOf('</tr>', start));
  };
  assert.match(row(app.accounts.backup.id), /74%/);
  assert.match(row(app.accounts.backup.id), /≥ 20%/);
  assert.match(row(app.accounts.backup.id), /data-i18n="expiring-state-on"/);
  assert.match(row(app.accounts.spare.id), /expiring-reason-below_line/);
  assert.equal(html.includes(`id="expiring-${app.accounts.home.id}"`), false, 'an account far from its reset is only counted');
  assert.match(html, /1 <span data-i18n="expiring-outside">/);

  const response = await app.post(`/admin/expiring-quota/accounts/${app.accounts.backup.id}`, { op: 'exclude' });
  assert.equal(response.headers.get('location'), `/admin#expiring-${app.accounts.backup.id}`);
  assert.deepEqual(app.store.expiringQuotaSettings().excluded_account_ids, [app.accounts.backup.id]);
  html = section((await app.page()).html);
  assert.match(row(app.accounts.backup.id), /expiring-reason-excluded/);
  assert.match(row(app.accounts.backup.id), /value="include"/);
  await app.post(`/admin/expiring-quota/accounts/${app.accounts.backup.id}`, { op: 'include' });
  assert.deepEqual(app.store.expiringQuotaSettings().excluded_account_ids, []);
  assert.equal(app.store.expiringQuotaSettings().enabled, true, 'excluding does not touch the other settings');
});

test('the explainer videos are on the page and served with byte ranges', async (t) => {
  const { EXPIRING_QUOTA_EXPLAINER } = await import('../lib/explainer-video.js');
  const app = await fixture(t, () => ({}));
  const page = await fetch(`${app.baseUrl}/admin`);
  assert.match(page.headers.get('content-security-policy'), /media-src 'self'/,
    'without media-src the default-src none policy blocks the video');
  const html = section(await page.text());
  assert.match(html, /preload="none"/, 'nothing is downloaded until somebody plays it');
  for (const language of ['zh', 'en']) {
    const files = EXPIRING_QUOTA_EXPLAINER[language];
    assert.deepEqual(files.map((file) => file.type), ['video/mp4', 'video/webm'],
      `the ${language} video ships in both formats, H.264 first`);
    assert.ok(html.includes(`data-video-lang="${language}"><source src="${files[0].url}" type="video/mp4">`
      + `<source src="${files[1].url}" type="video/webm"></video>`));
  }
  for (const video of Object.values(EXPIRING_QUOTA_EXPLAINER).flat()) {

    const full = await fetch(`${app.baseUrl}${video.url}`);
    assert.equal(full.status, 200);
    assert.equal(full.headers.get('content-type'), video.type);
    assert.equal(full.headers.get('accept-ranges'), 'bytes');
    assert.equal(Number(full.headers.get('content-length')), video.size);
    assert.equal((await full.arrayBuffer()).byteLength, video.size);

    const part = await fetch(`${app.baseUrl}${video.url}`, { headers: { Range: 'bytes=100-199' } });
    assert.equal(part.status, 206);
    assert.equal(part.headers.get('content-range'), `bytes 100-199/${video.size}`);
    assert.equal((await part.arrayBuffer()).byteLength, 100);

    const tail = await fetch(`${app.baseUrl}${video.url}`, { headers: { Range: 'bytes=-10' } });
    assert.equal(tail.status, 206);
    assert.equal(tail.headers.get('content-range'), `bytes ${video.size - 10}-${video.size - 1}/${video.size}`);
    await tail.arrayBuffer();

    const open = await fetch(`${app.baseUrl}${video.url}`, { headers: { Range: 'bytes=0-' } });
    assert.equal(open.status, 206, 'the first request Safari makes');
    assert.equal(Number(open.headers.get('content-length')), video.size);
    await open.arrayBuffer();

    const beyond = await fetch(`${app.baseUrl}${video.url}`, { headers: { Range: `bytes=${video.size}-` } });
    assert.equal(beyond.status, 416);
    assert.equal(beyond.headers.get('content-range'), `bytes */${video.size}`);
    await beyond.arrayBuffer();

    const head = await fetch(`${app.baseUrl}${video.url}`, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(Number(head.headers.get('content-length')), video.size);
  }
  assert.equal((await fetch(`${app.baseUrl}/assets/expiring-quota-explainer-fr.mp4`)).status, 404);
});

test('a malformed or multi-part range is answered with the whole file', async () => {
  const { requestedRange } = await import('../lib/explainer-video.js');
  assert.equal(requestedRange(undefined, 100), null);
  assert.equal(requestedRange('bytes=0-1,5-6', 100), null);
  assert.equal(requestedRange('items=0-1', 100), null);
  assert.equal(requestedRange('bytes=-', 100), null);
  assert.deepEqual(requestedRange('bytes=90-500', 100), { start: 90, end: 99 });
  assert.equal(requestedRange('bytes=50-10', 100), 'unsatisfiable');
  assert.equal(requestedRange('bytes=-0', 100), 'unsatisfiable');
});
