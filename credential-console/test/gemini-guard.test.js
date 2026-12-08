import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createCredentialConsole } from '../server.js';
import { CredentialStore } from '../lib/store.js';
import {
  GEMINI_GUARD_DEFAULTS,
  GeminiGuard,
  formatWait,
  normalizeGeminiGuard,
  parseGeminiGuardInput,
  parseResetDelayMs,
} from '../lib/gemini-guard.js';

const settings = (overrides = {}) => ({ ...GEMINI_GUARD_DEFAULTS, ...overrides });

test('defaults are the agreed ones, and settings are bounded', () => {
  assert.deepEqual(normalizeGeminiGuard(null), { concurrency: 2, per_minute: 12, per_day: 600, reserve_percent: 20 });
  assert.deepEqual(normalizeGeminiGuard({ concurrency: 99, per_minute: 0, per_day: 'x', reserve_percent: 95 }),
    { concurrency: 8, per_minute: 1, per_day: 600, reserve_percent: 90 });
  assert.deepEqual(parseGeminiGuardInput({ concurrency: '1', per_minute: '6', per_day: '300', reserve_percent: '30' }),
    { concurrency: 1, per_minute: 6, per_day: 300, reserve_percent: 30 });
  assert.throws(() => parseGeminiGuardInput({ concurrency: '0', per_minute: '6', per_day: '300', reserve_percent: '30' }), /between 1 and 8/);
  assert.throws(() => parseGeminiGuardInput({ concurrency: '1', per_minute: '6.5', per_day: '300', reserve_percent: '30' }), /whole number/);
});

test('Google reset phrases and waits are read and written for people', () => {
  assert.equal(parseResetDelayMs('Individual quota reached. Resets in 1h35m6s.'), 5_706_000);
  assert.equal(parseResetDelayMs('Resets in 0s.'), 0);
  assert.equal(parseResetDelayMs('no reset here'), null);
  assert.deepEqual(formatWait(45_000), { zh: '45 秒', en: '45s' });
  assert.deepEqual(formatWait(170_000), { zh: '3 分钟', en: '3 min' });
  assert.deepEqual(formatWait(80 * 60_000), { zh: '1 小时 20 分钟', en: '1 h 20 min' });
});

test('per-minute and per-day limits refuse with a message that says which and when', async () => {
  let now = Date.parse('2026-12-02T10:00:00Z');
  const guard = new GeminiGuard({ now: () => now });
  for (let index = 0; index < 3; index += 1) {
    const admitted = await guard.admit('a', 'm', { settings: settings({ per_minute: 3 }) });
    assert.equal(admitted.ok, true);
    admitted.release();
  }
  const refused = await guard.admit('a', 'm', { settings: settings({ per_minute: 3 }) });
  assert.equal(refused.ok, false);
  assert.equal(refused.code, 'per_minute');
  assert.match(refused.message, /^【网关限制】请求太频繁：这个 Gemini 账号每分钟最多 3 次（约 1 分钟后可再试）/);
  assert.equal(refused.retryAfterSeconds, 60);
  now += 61_000;
  assert.equal((await guard.admit('a', 'm', { settings: settings({ per_minute: 3, per_day: 4 }) })).ok, true);
  const day = await guard.admit('a', 'm', { settings: settings({ per_minute: 3, per_day: 4 }) });
  assert.equal(day.code, 'per_day');
  assert.match(day.message, /今天的请求次数已用完：这个 Gemini 账号每天最多 4 次（UTC 0 点重置）/);
  assert.match(day.message, /约 13 小时 59 分钟后可再试/);
  // Another account is counted on its own.
  assert.equal((await guard.admit('b', 'm', { settings: settings({ per_minute: 3, per_day: 4 }) })).ok, true);
});

test('concurrency queues a turn until a slot frees, and refuses one that waits too long', async () => {
  const guard = new GeminiGuard({ slotWaitMs: 50 });
  const one = await guard.admit('a', 'm', { settings: settings({ concurrency: 1 }) });
  const waiting = guard.admit('a', 'm', { settings: settings({ concurrency: 1 }) });
  setTimeout(() => one.release(), 10);
  const two = await waiting;
  assert.equal(two.ok, true);
  const refused = await guard.admit('a', 'm', { settings: settings({ concurrency: 1 }) });
  assert.equal(refused.code, 'concurrency');
  assert.match(refused.message, /同时进行的请求太多：这个 Gemini 账号同时最多处理 1 个请求/);
  two.release();
  assert.equal(guard.snapshot('a').active, 0);
});

test('a model low on quota is held back, and a quota refusal holds the model until its reset', async () => {
  let now = 1_000_000;
  const guard = new GeminiGuard({ now: () => now });
  const reserve = await guard.admit('a', 'gemini-4-neon-high', { settings: settings(), remainingFraction: 0.15 });
  assert.equal(reserve.code, 'reserve');
  assert.match(reserve.message, /模型 gemini-4-neon-high 只剩 15% 额度，低于保留线 20%/);
  const allowed = await guard.admit('a', 'gemini-4-neon-high', { settings: settings(), remainingFraction: 0.5 });
  assert.equal(allowed.ok, true);
  allowed.release();
  guard.noteQuotaRefusal('a', 'gemini-4-neon-high', 'Individual quota reached. Resets in 10m0s.');
  const held = await guard.admit('a', 'gemini-4-neon-high', { settings: settings() });
  assert.equal(held.code, 'cooldown');
  assert.match(held.message, /模型 gemini-4-neon-high 的额度刚被 Google 判定用完/);
  assert.equal(held.retryAfterSeconds, 600);
  const other = await guard.admit('a', 'gemini-3.8-flash-high', { settings: settings() });
  assert.equal(other.ok, true);
  other.release();
  assert.equal(guard.snapshot('a').cooldowns[0].model, 'gemini-4-neon-high');
  now += 601_000;
  assert.equal((await guard.admit('a', 'gemini-4-neon-high', { settings: settings() })).ok, true);
});

async function guardedConsole(t) {
  const home = await mkdtemp(join(tmpdir(), 'gemini-guard-'));
  const store = await new CredentialStore(home, { allowKeyInit: true }).init();
  const account = await store.addAccount({ provider: 'gemini', alias: 'gemini-1', emailLabel: '', credential: { refresh_token: 'rt', project_id: 'p' } });
  account.status = 'healthy';
  const issued = await store.issueDeviceCredential({ accountId: account.id, memberLabel: 'm', deviceName: 'd' });
  const upstream = [];
  let answer = 'ok';
  const fetchImpl = async (url) => {
    const target = String(url);
    if (target.includes('manifest')) return new Response('version: 2.40.0\n');
    if (target.endsWith(':fetchAvailableModels')) return Response.json({ models: { 'gemini-4-neon-high': { quotaInfo: { remainingFraction: 0.9 } } } });
    upstream.push(target);
    if (answer === 'quota') {
      return Response.json({ error: { code: 429, message: 'Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 58m30s.', status: 'RESOURCE_EXHAUSTED' } }, { status: 429 });
    }
    return Response.json({ response: { candidates: [{ content: { role: 'model', parts: [{ text: 'hi' }] }, finishReason: 'STOP' }] } });
  };
  const { server } = await createCredentialConsole({
    geminiEnabled: true,
    store,
    home,
    usageMonitor: { snapshotForAccount: () => null, refreshAccount: async () => null, stop() {} },
    requestMetrics: null,
    metricsQueryService: false,
    adminAuth: 'open',
    cookieSecure: false,
    publicBaseUrl: 'http://credential-console.test',
    geminiFetchImpl: fetchImpl,
    geminiUpstreamBaseUrl: 'https://cloudcode.test',
    geminiTokens: { async credentialFor() { return { accessToken: 'at', projectId: 'p' }; }, forget() {} },
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await rm(home, { recursive: true, force: true });
  });
  const turn = (path = 'gemini-4-neon-high:generateContent') => fetch(`${base}/gemini/v1beta/models/${path}`, {
    method: 'POST',
    headers: { 'x-goog-api-key': issued.token, 'content-type': 'application/json' },
    body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'hi' }] }] }),
  });
  return { base, store, account, turn, upstream, setAnswer: (value) => { answer = value; } };
}

test('an administrator sets the limits on the card, and a turn over them is refused with a readable 429', async (t) => {
  const app = await guardedConsole(t);
  const first = await fetch(`${app.base}/`);
  const cookie = first.headers.get('set-cookie').split(';')[0];
  const html = await first.text();
  assert.match(html, /Gemini guard rails/);
  const csrf = html.match(/name="csrf" value="([^"]+)"/)[1];
  const saved = await fetch(`${app.base}/accounts/${app.account.id}/gemini-guard`, {
    method: 'POST',
    redirect: 'manual',
    headers: { Cookie: cookie, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ csrf, concurrency: '1', per_minute: '2', per_day: '100', reserve_percent: '20' }),
  });
  assert.equal(saved.status, 303);
  assert.deepEqual(normalizeGeminiGuard(app.store.accountById(app.account.id).gemini_guard), { concurrency: 1, per_minute: 2, per_day: 100, reserve_percent: 20 });

  assert.equal((await app.turn()).status, 200);
  assert.equal((await app.turn()).status, 200);
  const refused = await app.turn();
  assert.equal(refused.status, 429);
  assert.equal(refused.headers.get('x-gateway-limit'), 'per_minute');
  assert.ok(Number(refused.headers.get('retry-after')) > 0);
  const body = await refused.json();
  assert.equal(body.error.status, 'RESOURCE_EXHAUSTED');
  assert.match(body.error.message, /请求太频繁：这个 Gemini 账号每分钟最多 2 次/);
  assert.equal(app.upstream.length, 2);
  // countTokens never goes upstream.
  assert.equal((await app.turn('gemini-4-neon-high:countTokens')).status, 200);
  assert.equal(app.upstream.length, 2);
  // The card shows today's count.
  const page = await (await fetch(`${app.base}/`, { headers: { Cookie: cookie } })).text();
  assert.match(page, /today<\/span> 2\/100/);
});

test('after Google refuses a model for quota, further turns stop at the gateway until the reset', async (t) => {
  const app = await guardedConsole(t);
  app.setAnswer('quota');
  const first = await app.turn();
  assert.equal(first.status, 429);
  const second = await app.turn();
  assert.equal(second.status, 429);
  assert.equal(second.headers.get('x-gateway-limit'), 'cooldown');
  assert.match((await second.json()).error.message, /额度刚被 Google 判定用完.*约 59 分钟后可再试/);
  assert.equal(app.upstream.length, 1);
});
