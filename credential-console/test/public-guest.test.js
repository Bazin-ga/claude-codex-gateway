import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { CredentialStore } from '../lib/store.js';
import {
  PUBLIC_GUEST_FAILURE_LIMIT,
  passphraseMatches,
  publicGuestSettings,
  publicGuestSetup,
} from '../lib/public-guest.js';
import { createCredentialConsole } from '../server.js';

const USD = 1_000_000;
const PASSPHRASE = 'open sesame';
const PUBLIC_URL = 'https://tokens.example.test';

test('the entrance is on only with a port, an https address and a passphrase', () => {
  const env = {
    CREDENTIAL_CONSOLE_PUBLIC_GUEST_PORT: '9081',
    CREDENTIAL_CONSOLE_PUBLIC_GUEST_URL: 'https://tokens.example.test/',
    CREDENTIAL_CONSOLE_PUBLIC_GUEST_PASSPHRASE: 'zefan',
  };
  assert.deepEqual(publicGuestSettings(env), { port: 9081, url: 'https://tokens.example.test', passphrase: 'zefan' });
  assert.equal(publicGuestSettings({}), null);
  assert.equal(publicGuestSettings({ ...env, CREDENTIAL_CONSOLE_PUBLIC_GUEST_PORT: 'x' }), null);
  assert.equal(publicGuestSettings({ ...env, CREDENTIAL_CONSOLE_PUBLIC_GUEST_URL: 'http://tokens.example.test' }), null);
  assert.equal(publicGuestSettings({ ...env, CREDENTIAL_CONSOLE_PUBLIC_GUEST_URL: 'https://tokens.example.test/sub' }), null);
  assert.equal(publicGuestSettings({ ...env, CREDENTIAL_CONSOLE_PUBLIC_GUEST_PASSPHRASE: '  ' }), null);
  assert.equal(passphraseMatches('zefan', 'zefan'), true);
  assert.equal(passphraseMatches('zefan ', 'zefan'), false);
  assert.equal(passphraseMatches('', 'zefan'), false);
  assert.equal(passphraseMatches(undefined, 'zefan'), false);
});

test('the settings a public guest pastes carry the key and the passphrase', () => {
  const setup = publicGuestSetup({ url: PUBLIC_URL, passphrase: "it's", token: 'sk-ant-api03-abc' });
  assert.equal(setup.claude, [
    "export ANTHROPIC_BASE_URL='https://tokens.example.test/claude'",
    "export ANTHROPIC_AUTH_TOKEN='sk-ant-api03-abc'",
    "export ANTHROPIC_CUSTOM_HEADERS='X-Tokenshare-Passphrase: it'\\''s'",
    'claude',
  ].join('\n'));
  assert.match(setup.codexConfig, /^model_provider = "tokenshare"$/m);
  assert.match(setup.codexConfig, /^base_url = "https:\/\/tokens\.example\.test\/codex-api"$/m);
  assert.match(setup.codexConfig, /^http_headers = \{ "X-Tokenshare-Passphrase" = "it's" \}$/m);
  assert.equal(setup.codexEnv, "export CODEX_GATEWAY_TOKEN='sk-ant-api03-abc'\ncodex");
  const claudeOnly = publicGuestSetup({ url: PUBLIC_URL, passphrase: 'p', providers: ['claude'] });
  assert.match(claudeOnly.claude, /<KEY>/);
  assert.equal(claudeOnly.codexConfig, null);
  assert.equal(claudeOnly.codexEnv, null);
});

// --- fixtures ---------------------------------------------------------------

async function codexHome(root, name) {
  const home = join(root, name);
  await mkdir(join(home, 'public'), { recursive: true });
  await writeFile(join(home, 'public', 'current.json'), JSON.stringify({
    access_token: `access-${name}`,
    account_id: `chatgpt-${name}`,
    expires_at: new Date(Date.now() + 86_400_000).toISOString(),
  }));
  return home;
}

async function fleet(t) {
  const root = await mkdtemp(join(tmpdir(), 'credential-console-public-guest-'));
  const store = await new CredentialStore(join(root, 'console'), { allowKeyInit: true }).init();
  t.after(async () => {
    await store.flushGuestSpend().catch(() => {});
    await rm(root, { recursive: true, force: true });
  });
  const accounts = {
    claude: await store.addAccount({ provider: 'claude', alias: 'claude-guest', credential: { oauth_token: 'token-guest' } }),
    codex: await store.addAccount({ provider: 'codex', alias: 'codex-guest', external: { kind: 'codex-credential', home: await codexHome(root, 'guest') } }),
  };
  await store.setAccountGuestPool(accounts.claude.id, { enabled: true, actor: 'test' });
  await store.setAccountGuestPool(accounts.codex.id, { enabled: true, actor: 'test' });
  const member = await store.issueDeviceCredential({
    accountId: accounts.claude.id,
    memberLabel: 'member@example.com',
    deviceName: 'member-laptop',
    machineId: 'machine-aaaaaaaaaaaaaaaa',
  });
  const issue = (name, publicAccess) => store.createGuestKey({
    name,
    budgetMicroUsd: 20 * USD,
    accountIds: { claude: accounts.claude.id, codex: accounts.codex.id },
    publicAccess,
    actor: 'admin',
  });
  return { store, accounts, member, issue };
}

test('through the public entrance only a guest key opened to it is a device', async (t) => {
  const { store, member, issue } = await fleet(t);
  const open = await issue('open-key', true);
  const closed = await issue('closed-key', false);
  const publicEntrance = { publicEntrance: true };

  assert.equal(open.key.public_access, true);
  assert.equal(closed.key.public_access, false);
  assert.equal(store.deviceByToken(open.token, 'claude', publicEntrance).name, 'open-key');
  assert.equal(store.deviceByToken(open.token, 'codex', publicEntrance).name, 'open-key');
  assert.equal(store.deviceByToken(closed.token, 'claude', publicEntrance), null);
  assert.equal(store.deviceByToken(member.token, 'claude', publicEntrance), null, 'a member device never works publicly');
  assert.equal(store.deviceByToken(open.token, null, publicEntrance), null);

  // On the tailnet nothing changes: every key, and the member, still work.
  assert.equal(store.deviceByToken(closed.token, 'claude').name, 'closed-key');
  assert.equal(store.deviceByToken(open.token, 'claude').name, 'open-key');
  assert.equal(store.deviceByToken(member.token, 'claude').name, 'member-laptop');

  // Turned on and off later, with an audit record each way.
  await store.setGuestKeyPublicAccess(closed.key.id, { enabled: true, actor: 'admin' });
  assert.equal(store.deviceByToken(closed.token, 'claude', publicEntrance).name, 'closed-key');
  await store.setGuestKeyPublicAccess(closed.key.id, { enabled: false, actor: 'admin' });
  assert.equal(store.deviceByToken(closed.token, 'claude', publicEntrance), null);
  const audits = store.state.audit.filter((entry) => entry.event === 'guest_key_public_access_updated');
  assert.deepEqual(audits.map((entry) => entry.enabled), [true, false]);

  // A revoked key is gone from both.
  await store.revokeGuestKey(open.key.id, { actor: 'admin' });
  assert.equal(store.deviceByToken(open.token, 'claude', publicEntrance), null);
  await assert.rejects(store.setGuestKeyPublicAccess(open.key.id, { enabled: false }), /revoked/);
});

// --- the listener -----------------------------------------------------------

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`));
  });
}

function close(server) {
  if (!server.listening) return Promise.resolve();
  server.closeAllConnections?.();
  return new Promise((resolve) => server.close(resolve));
}

function claudeStream() {
  const event = (name, data) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
  const usage = (output) => ({ input_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: output });
  return [
    event('message_start', { type: 'message_start', message: { type: 'message', role: 'assistant', content: [], usage: usage(1) } }),
    event('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }),
    event('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'hello' } }),
    event('content_block_stop', { type: 'content_block_stop', index: 0 }),
    event('message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: usage(5) }),
    event('message_stop', { type: 'message_stop' }),
  ].join('');
}

const CODEX_TURN = `data: ${JSON.stringify({
  type: 'response.completed',
  response: { id: 'r1', usage: { input_tokens: 100, output_tokens: 5 } },
})}\n\n`;

async function entrance(t) {
  const fixture = await fleet(t);
  const seen = [];
  const upstream = http.createServer((req, res) => {
    req.resume();
    req.once('end', () => {
      seen.push({ path: req.url, headers: { ...req.headers } });
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(req.url.includes('/messages') ? claudeStream() : CODEX_TURN);
    });
  });
  const upstreamUrl = await listen(upstream);
  const created = await createCredentialConsole({
    store: fixture.store,
    adminAuth: 'open',
    cookieSecure: false,
    metricsQueryService: false,
    publicBaseUrl: 'http://console.test',
    publicGuest: { port: 1, url: PUBLIC_URL, passphrase: PASSPHRASE },
    claudeUpstreamBaseUrl: upstreamUrl,
    codexUpstreamBaseUrl: upstreamUrl,
    usageMonitor: { snapshotForAccount: () => null, refreshAccount: async () => null, stop() {} },
    codexManagedRefresher: false,
  });
  assert.equal(typeof created.publicHandler, 'function');
  const publicServer = http.createServer(created.publicHandler);
  const [consoleUrl, publicUrl] = await Promise.all([listen(created.server), listen(publicServer)]);
  t.after(async () => {
    await Promise.all([close(publicServer), close(created.server), close(upstream)]);
  });
  let address = 0;
  const call = async (path, { method = 'GET', headers = {}, body = undefined, ip = null } = {}) => {
    // Each call comes from its own address unless told otherwise, so the
    // wrong-passphrase limit is exercised only where a test means to.
    address += 1;
    const response = await fetch(`${publicUrl}${path}`, {
      method,
      redirect: 'manual',
      headers: { 'X-Forwarded-For': ip ?? `203.0.113.${address % 250}`, ...headers },
      body,
    });
    const text = await response.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    return { status: response.status, headers: response.headers, text, json };
  };
  const messages = (headers, path = '/claude/v1/messages') => call(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ model: 'claude-haiku-5-5', max_tokens: 16, stream: true, messages: [{ role: 'user', content: 'hi' }] }),
  });
  const responses = (headers) => call('/codex-api/responses', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ model: 'gpt-6-luna', instructions: 'x', input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'hi' }] }], stream: true, store: false }),
  });
  return { ...fixture, created, consoleUrl, call, messages, responses, seen };
}

const pass = { 'X-Tokenshare-Passphrase': PASSPHRASE };

test('a public guest needs the passphrase and a key opened to public use', { timeout: 30_000 }, async (t) => {
  const app = await entrance(t);
  const open = await app.issue('open-key', true);
  const closed = await app.issue('closed-key', false);

  // No passphrase, a wrong one: refused before the key is even looked at.
  for (const headers of [{ 'X-Api-Key': open.token }, { 'X-Api-Key': open.token, 'X-Tokenshare-Passphrase': 'nope' }]) {
    const refused = await app.messages(headers);
    assert.equal(refused.status, 401);
    assert.equal(refused.json.error.type, 'authentication_error');
    assert.match(refused.json.error.message, /X-Tokenshare-Passphrase/);
    assert.equal(refused.headers.get('x-should-retry'), 'false', 'Claude Code shows it at once instead of retrying');
  }
  const codexRefused = await app.responses({ Authorization: `Bearer ${open.token}` });
  assert.equal(codexRefused.status, 401);
  assert.equal(codexRefused.json.error.type, 'authentication_error');

  // The passphrase alone is not enough, nor with a member's token or a key
  // kept to the tailnet.
  assert.equal((await app.messages(pass)).status, 401);
  assert.equal((await app.messages({ ...pass, 'X-Api-Key': app.member.token })).status, 401);
  assert.equal((await app.messages({ ...pass, 'X-Api-Key': closed.token })).status, 401);
  assert.equal((await app.responses({ ...pass, Authorization: `Bearer ${closed.token}` })).status, 401);
  assert.equal(app.seen.length, 0, 'nothing refused reached the upstream');

  // Both together: answered and charged like any guest request.
  const claude = await app.messages({ ...pass, 'X-Api-Key': open.token });
  assert.equal(claude.status, 200);
  assert.match(claude.text, /message_stop/);
  const codex = await app.responses({ ...pass, Authorization: `Bearer ${open.token}` });
  assert.equal(codex.status, 200);
  assert.match(codex.text, /response\.completed/);
  assert.equal(app.seen.length, 2);
  for (const { headers } of app.seen) {
    assert.equal(headers['x-tokenshare-passphrase'], undefined, 'the passphrase never goes upstream');
  }
  assert.equal(app.seen[0].headers.authorization, 'Bearer token-guest');
  for (let attempt = 0; attempt < 200 && app.store.publicGuestKeys().find((key) => key.id === open.key.id).requests < 2; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  const charged = app.store.publicGuestKeys().find((key) => key.id === open.key.id);
  assert.equal(charged.requests, 2);
  assert.ok(charged.spent_micro_usd > 0);

  // The same key on the tailnet listener still works without any passphrase.
  const tailnet = await fetch(`${app.consoleUrl}/claude/v1/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Api-Key': closed.token },
    body: JSON.stringify({ model: 'claude-haiku-5-5', max_tokens: 16, stream: true, messages: [{ role: 'user', content: 'hi' }] }),
  });
  assert.equal(tailnet.status, 200);
  await tailnet.text();
});

test('the public entrance serves nothing of the console', { timeout: 30_000 }, async (t) => {
  const app = await entrance(t);
  const identity = { ...pass, 'Tailscale-User-Login': 'admin@example.com' };
  for (const path of [
    '/guests', '/admin', '/login', '/accounts', '/metrics', '/relay', '/relay/v1/chat/completions',
    '/claude', '/codex-api', '/bedrock/v1/messages', '/gemini/v1/models', '/machine-control/v1/status',
    '/claude/../guests', '/claude/%2e%2e/admin', '/assets/app.js', '/favicon.ico',
  ]) {
    const response = await app.call(path, { headers: identity });
    assert.equal(response.status, 404, path);
    assert.doesNotMatch(response.text, /csrf|data-tab/i, path);
  }
  const post = await app.call('/guests', { method: 'POST', headers: { ...identity, 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'name=x&budget=1' });
  assert.equal(post.status, 404);
  assert.deepEqual(app.store.publicGuestKeys(), []);
});

test('the page at the root asks for the passphrase before it explains anything', { timeout: 30_000 }, async (t) => {
  const app = await entrance(t);
  const form = await app.call('/');
  assert.equal(form.status, 200);
  assert.match(form.text, /name="passphrase"/);
  assert.doesNotMatch(form.text, /tokens\.example\.test|ANTHROPIC/);
  assert.match(form.headers.get('cache-control'), /no-store/);

  const post = (passphrase, ip) => app.call('/', {
    method: 'POST',
    ip,
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ passphrase }).toString(),
  });
  const wrong = await post('guess');
  assert.equal(wrong.status, 401);
  assert.match(wrong.text, /Wrong passphrase/);
  assert.doesNotMatch(wrong.text, /ANTHROPIC/);
  const right = await post(PASSPHRASE);
  assert.equal(right.status, 200);
  assert.match(right.text, /ANTHROPIC_BASE_URL=&#39;https:\/\/tokens\.example\.test\/claude&#39;/);
  assert.match(right.text, /X-Tokenshare-Passphrase: open sesame/);
  assert.match(right.text, /&lt;KEY&gt;/);
});

test('an address that keeps guessing the passphrase is turned away', { timeout: 30_000 }, async (t) => {
  const app = await entrance(t);
  const open = await app.issue('open-key', true);
  const ip = '198.51.100.7';
  for (let attempt = 0; attempt < PUBLIC_GUEST_FAILURE_LIMIT.max; attempt += 1) {
    const response = await app.call('/claude/v1/models', { ip, headers: { 'X-Tokenshare-Passphrase': `guess-${attempt}` } });
    assert.equal(response.status, 401);
  }
  const limited = await app.call('/claude/v1/messages', { ip, method: 'POST', headers: { ...pass, 'X-Api-Key': open.token, 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get('retry-after'), '600');
  // Another address is unaffected.
  assert.equal((await app.messages({ ...pass, 'X-Api-Key': open.token })).status, 200);
});

test('the guest keys tab shows the entrance and issues and toggles public keys', { timeout: 30_000 }, async (t) => {
  const app = await entrance(t);
  let cookie = null;
  const request = async (path, { method = 'GET', form = null } = {}) => {
    const response = await fetch(`${app.consoleUrl}${path}`, {
      method,
      redirect: 'manual',
      headers: {
        'Tailscale-User-Login': 'member@example.com',
        ...(cookie ? { Cookie: cookie } : {}),
        ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
      },
      body: form ? new URLSearchParams(form).toString() : undefined,
    });
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';')[0];
    return { response, body: await response.text() };
  };
  const csrf = async () => (await request('/guests')).body.match(/name="csrf" value="([^"]+)"/)[1];
  const post = async (path, fields) => request(path, { method: 'POST', form: { csrf: await csrf(), ...fields } });

  const page = await request('/guests');
  assert.equal(page.response.status, 200);
  assert.match(page.body, /id="guest-public"/);
  assert.match(page.body, /<code>https:\/\/tokens\.example\.test<\/code>/);
  assert.match(page.body, /<code>open sesame<\/code>/);
  assert.match(page.body, /name="public_access" value="1"/);

  const created = await post('/guests', {
    name: 'outside',
    budget: '5',
    claude_account_id: app.accounts.claude.id,
    codex_account_id: app.accounts.codex.id,
    public_access: '1',
  });
  assert.equal(created.response.status, 200);
  const token = created.body.match(/<pre id="guest-key-token">([^<]+)<\/pre>/)[1];
  assert.match(created.body, /id="guest-key-public-claude">export ANTHROPIC_BASE_URL=&#39;https:\/\/tokens\.example\.test\/claude&#39;/);
  assert.ok(created.body.includes(`export ANTHROPIC_AUTH_TOKEN=&#39;${token}&#39;`));
  assert.match(created.body, /ANTHROPIC_CUSTOM_HEADERS=&#39;X-Tokenshare-Passphrase: open sesame&#39;/);
  assert.match(created.body, /id="guest-key-public-codex-config"/);
  const [key] = app.store.publicGuestKeys();
  assert.equal(key.public_access, true);

  // A tailnet-only key shows no public settings.
  const inside = await post('/guests', { name: 'inside', budget: '5', claude_account_id: app.accounts.claude.id });
  assert.equal(inside.response.status, 200);
  assert.doesNotMatch(inside.body, /guest-key-public-/);

  const listed = await request('/guests');
  assert.match(listed.body, /data-i18n="guest-public-on"/);
  assert.match(listed.body, new RegExp(`action="/guests/${key.id}/public"`));
  const toggled = await post(`/guests/${key.id}/public`, { enabled: '0' });
  assert.equal(toggled.response.status, 303);
  assert.equal(app.store.publicGuestKeys().find((entry) => entry.id === key.id).public_access, false);
  assert.equal(app.store.deviceByToken(token, 'claude', { publicEntrance: true }), null);
  await post(`/guests/${key.id}/public`, { enabled: '1' });
  assert.equal(app.store.deviceByToken(token, 'claude', { publicEntrance: true }).name, 'outside');
});

test('without the entrance configured the tab says so and nothing listens', { timeout: 30_000 }, async (t) => {
  const { store } = await fleet(t);
  const created = await createCredentialConsole({
    store,
    adminAuth: 'open',
    cookieSecure: false,
    metricsQueryService: false,
    publicBaseUrl: 'http://console.test',
    publicGuest: false,
    usageMonitor: { snapshotForAccount: () => null, refreshAccount: async () => null, stop() {} },
    codexManagedRefresher: false,
  });
  assert.equal(created.publicHandler, null);
  const url = await listen(created.server);
  t.after(() => close(created.server));
  const page = await fetch(`${url}/guests`, { headers: { 'Tailscale-User-Login': 'member@example.com' } });
  assert.match(await page.text(), /data-i18n="guest-public-off"/);
});

test('a public guest can look the key up, on the page and at key-info', { timeout: 30_000 }, async (t) => {
  const app = await entrance(t);
  const open = await app.issue('open-key', true);
  const closed = await app.issue('closed-key', false);

  // key-info is behind the passphrase like everything else, and answers only
  // to a key opened to public use.
  assert.equal((await app.call('/claude/key-info', { headers: { Authorization: `Bearer ${open.token}` } })).status, 401);
  const info = await app.call('/claude/key-info', { headers: { ...pass, Authorization: `Bearer ${open.token}` } });
  assert.equal(info.status, 200);
  assert.equal(info.json.name, 'open-key');
  assert.equal(info.json.remaining_usd, 20);
  assert.equal(info.json.public_access, true);
  assert.ok(info.json.models.some((model) => model.kind === 'claude'));
  assert.ok(info.json.models.some((model) => model.kind === 'codex'));
  const codexInfo = await app.call('/codex-api/key-info', { headers: { ...pass, Authorization: `Bearer ${open.token}` } });
  assert.equal(codexInfo.status, 200);
  assert.equal((await app.call('/claude/key-info', { headers: { ...pass, Authorization: `Bearer ${closed.token}` } })).status, 401);
  assert.equal((await app.call('/claude/key-info', { headers: { ...pass, Authorization: `Bearer ${app.member.token}` } })).status, 401);
  assert.equal(app.seen.length, 0, 'key-info never goes upstream');

  // The page: a full guide, and with a key the guide is filled in.
  const post = (fields) => app.call('/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(fields).toString(),
  });
  const guide = await post({ passphrase: PASSPHRASE });
  assert.equal(guide.status, 200);
  for (const section of [/查询我的 Key/, /安装客户端/, /npm install -g @anthropic-ai\/claude-code/, /Windows PowerShell/, /\/claude\/key-info/, /常见问题/]) {
    assert.match(guide.text, section);
  }
  assert.match(guide.text, /name="key"/);

  const looked = await post({ passphrase: PASSPHRASE, key: open.token });
  assert.equal(looked.status, 200);
  assert.match(looked.headers.get('cache-control'), /no-store/);
  assert.match(looked.text, /剩余额度/);
  assert.match(looked.text, /\$20\.00/);
  assert.match(looked.text, /claude-sonnet-5-5/);
  assert.match(looked.text, new RegExp(`ANTHROPIC_AUTH_TOKEN=&#39;${open.token}&#39;`));
  assert.match(looked.text, new RegExp(`\\$env:ANTHROPIC_AUTH_TOKEN=&#39;${open.token}&#39;`));

  for (const key of [closed.token, app.member.token, 'sk-ant-api03-nope']) {
    const refused = await post({ passphrase: PASSPHRASE, key });
    assert.equal(refused.status, 401);
    assert.match(refused.text, /Key 无效/);
    assert.equal(refused.text.includes(key), false);
  }
  // A wrong passphrase is refused before the key is looked at.
  const wrong = await post({ passphrase: 'guess', key: open.token });
  assert.equal(wrong.status, 401);
  assert.doesNotMatch(wrong.text, /剩余额度/);
});
