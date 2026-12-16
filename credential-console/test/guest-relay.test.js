import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { CredentialStore } from '../lib/store.js';
import {
  GUEST_RELAY_FALLBACK_PRICE,
  guestRelayCostMicroUsd,
  guestRelayPrice,
  normalizeGuestRelayModels,
} from '../lib/guest-keys.js';
import { createCredentialConsole } from '../server.js';

const USD = 1_000_000;
const PASSPHRASE = 'open sesame';
const ONE = 'deepseek-1214';
const FLASH = 'deepseek-v4-flash';
const FLASH_ALIAS = 'DeepSeek-V4.1-Flash';
const PRICED = { input_usd_per_m: 0.278, output_usd_per_m: 1.111, cached_input_usd_per_m: 0.0278 };

test('a guest third-party turn is priced by what served it, else the dearest of its chain', () => {
  const chain = {
    sources: [
      { name: 'inhouse', kind: 'endpoint', price: { input_usd_per_m: 0, output_usd_per_m: 0, cached_input_usd_per_m: null } },
      { name: 'cheap', kind: 'endpoint', price: { input_usd_per_m: 0.1, output_usd_per_m: 0.2, cached_input_usd_per_m: null } },
      { name: 'dear', kind: 'endpoint', price: PRICED },
      { name: 'unpriced', kind: 'endpoint', price: null },
    ],
  };
  assert.deepEqual(guestRelayPrice({ servedPrice: chain.sources[1].price, chain }), { row: chain.sources[1].price, priced: true });
  assert.deepEqual(guestRelayPrice({ servedPrice: chain.sources[0].price, chain }), { row: PRICED, priced: true }, 'free to us is not free to a guest');
  assert.deepEqual(guestRelayPrice({ servedPrice: null, chain: { sources: [chain.sources[3]] } }), { row: GUEST_RELAY_FALLBACK_PRICE, priced: false });
  const listed = { input_usd_per_m: 1, output_usd_per_m: 2 };
  assert.deepEqual(guestRelayPrice({ servedPrice: null, chain: null, platformRow: (model) => (model === 'm' ? listed : null), model: 'm' }), { row: listed, priced: true });

  // 1,000 input (of which a 200-token cache write), 5,000 cache reads, 100 out.
  const cost = guestRelayCostMicroUsd(PRICED, { inputTokens: 800, cacheCreationInputTokens: 200, cacheReadInputTokens: 5000, outputTokens: 100 });
  assert.equal(cost, Math.ceil(1000 * 0.278 + 5000 * 0.0278 + 100 * 1.111));
  assert.equal(guestRelayCostMicroUsd(PRICED, { inputTokens: null, outputTokens: null }), 0);

  assert.deepEqual(normalizeGuestRelayModels([ONE, ONE, FLASH]), [ONE, FLASH]);
  assert.deepEqual(normalizeGuestRelayModels(undefined), []);
  assert.throws(() => normalizeGuestRelayModels(['bad name!']), /not a model name/);
});

// --- fixtures ---------------------------------------------------------------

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

const sse = (name, data) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;

function messagesStream(model) {
  const usage = (output) => ({ input_tokens: 1000, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: output });
  return [
    sse('message_start', { type: 'message_start', message: { type: 'message', role: 'assistant', model, content: [], usage: usage(1) } }),
    sse('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }),
    sse('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'hi' } }),
    sse('content_block_stop', { type: 'content_block_stop', index: 0 }),
    sse('message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: usage(100) }),
    sse('message_stop', { type: 'message_stop' }),
  ].join('');
}

const responsesStream = `data: ${JSON.stringify({
  type: 'response.completed',
  response: { id: 'r1', usage: { input_tokens: 1000, input_tokens_details: { cached_tokens: 0 }, output_tokens: 100 } },
})}\n\n`;

/** One fake server answers as every upstream: the subscriptions and each source. */
async function upstreams(t) {
  const seen = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.once('end', () => {
      let body = {};
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      } catch {
        body = {};
      }
      seen.push({ url: req.url, model: body.model ?? null, authorization: req.headers.authorization ?? null });
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(req.url.includes('/messages') ? messagesStream(body.model) : responsesStream);
    });
  });
  const url = await listen(server);
  t.after(() => close(server));
  return { url, seen };
}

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

async function consoleWithRelay(t) {
  const root = await mkdtemp(join(tmpdir(), 'credential-console-guest-relay-'));
  const store = await new CredentialStore(join(root, 'console'), { allowKeyInit: true }).init();
  t.after(async () => {
    await store.flushGuestSpend().catch(() => {});
    await rm(root, { recursive: true, force: true });
  });
  const upstream = await upstreams(t);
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
  await store.importRelayChains({
    chains: [
      {
        model: FLASH,
        aliases: [FLASH_ALIAS],
        sources: [
          { name: 'inhouse', kind: 'endpoint', base_url: `${upstream.url}/inhouse`, upstream_model: 'flash-inhouse', price: { input_usd_per_m: '0', output_usd_per_m: '0' } },
          { name: 'tensoris', kind: 'endpoint', base_url: `${upstream.url}/tensoris`, upstream_model: 'flash-tensoris', price: { input_usd_per_m: '0.278', output_usd_per_m: '1.111', cached_input_usd_per_m: '0.0278' } },
        ],
      },
      {
        model: ONE,
        sources: [{ name: 'intern', kind: 'endpoint', base_url: `${upstream.url}/intern`, upstream_model: 'deepseek-v4.1-flash-1214-official' }],
      },
    ],
  });
  const created = await createCredentialConsole({
    store,
    adminAuth: 'open',
    cookieSecure: false,
    metricsQueryService: false,
    publicBaseUrl: 'http://console.test',
    publicGuest: { port: 1, url: 'https://tokens.example.test', passphrase: PASSPHRASE },
    claudeUpstreamBaseUrl: upstream.url,
    codexUpstreamBaseUrl: upstream.url,
    relayEnabled: true,
    relayCatalog: { row: () => null, remainingUsd: () => null, refreshBalance: async () => {}, stop() {} },
    usageMonitor: { snapshotForAccount: () => null, refreshAccount: async () => null, stop() {} },
    codexManagedRefresher: false,
  });
  const publicServer = http.createServer(created.publicHandler);
  const [consoleUrl, publicUrl] = await Promise.all([listen(created.server), listen(publicServer)]);
  t.after(async () => {
    await Promise.all([close(publicServer), close(created.server)]);
  });
  const send = async (base, path, headers, body) => {
    const response = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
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
  const messages = (token, model, { base = consoleUrl, headers = {}, path = '/claude/v1/messages' } = {}) => send(
    base, path, { 'X-Api-Key': token, ...headers },
    { model, max_tokens: 16, stream: true, messages: [{ role: 'user', content: 'hi' }] },
  );
  const responses = (token, model, { base = consoleUrl, headers = {} } = {}) => send(
    base, '/codex-api/responses', { Authorization: `Bearer ${token}`, ...headers },
    { model, instructions: 'x', input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'hi' }] }], stream: true, store: false },
  );
  const keyOf = (id) => store.publicGuestKeys().find((entry) => entry.id === id);
  const settled = async (id, requests) => {
    for (let attempt = 0; attempt < 200 && keyOf(id).requests < requests; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return keyOf(id);
  };
  return { store, accounts, member, upstream, created, consoleUrl, publicUrl, messages, responses, keyOf, settled };
}

const FALLBACK_TURN = Math.ceil(1000 * GUEST_RELAY_FALLBACK_PRICE.input_usd_per_m + 100 * GUEST_RELAY_FALLBACK_PRICE.output_usd_per_m);
const PRICED_TURN = Math.ceil(1000 * 0.278 + 100 * 1.111);

test('a key with only a third-party model reaches that model and nothing else', { timeout: 30_000 }, async (t) => {
  const app = await consoleWithRelay(t);
  const { key, token } = await app.store.createGuestKey({ name: 'ds-only', budgetMicroUsd: 1 * USD, relayModels: [ONE], actor: 'admin' });
  assert.deepEqual(key.devices, {});
  assert.deepEqual(key.relay_models, [ONE]);

  const claude = await app.messages(token, ONE);
  assert.equal(claude.status, 200);
  assert.match(claude.text, /message_stop/);
  const codex = await app.responses(token, ONE);
  assert.equal(codex.status, 200);
  assert.match(codex.text, /response\.completed/);
  assert.deepEqual(app.upstream.seen.map((entry) => `${entry.url} ${entry.model}`), [
    '/intern/v1/messages deepseek-v4.1-flash-1214-official',
    '/intern/v1/responses deepseek-v4.1-flash-1214-official',
  ]);

  // Charged at the fallback price: nothing in the console prices this chain.
  const charged = await app.settled(key.id, 2);
  assert.equal(charged.spent_by_provider.relay, 2 * FALLBACK_TURN);
  assert.equal(charged.spent_micro_usd, 2 * FALLBACK_TURN);

  // Anything else is refused, and nothing goes to a subscription.
  for (const refused of [
    await app.messages(token, 'claude-haiku-5-5'),
    await app.messages(token, FLASH),
    await app.messages(token, ONE, { path: '/claude/v1/messages/count_tokens' }),
    await app.responses(token, 'gpt-6-luna'),
  ]) {
    assert.equal(refused.status, 403);
    assert.equal(refused.json.error.type, 'permission_error');
    assert.match(refused.json.error.message, /deepseek-1214/);
  }
  assert.equal(app.upstream.seen.length, 2);
});

test('a key with an account sends its own models to the relay and the rest to its account', { timeout: 30_000 }, async (t) => {
  const app = await consoleWithRelay(t);
  const { key, token } = await app.store.createGuestKey({
    name: 'mixed',
    budgetMicroUsd: 1 * USD,
    accountIds: { claude: app.accounts.claude.id },
    relayModels: [FLASH],
    actor: 'admin',
  });

  // By the chain's other name too; served in-house, charged as the dearest source.
  assert.equal((await app.messages(token, FLASH_ALIAS)).status, 200);
  assert.deepEqual(app.upstream.seen.at(-1), { url: '/inhouse/v1/messages', model: 'flash-inhouse', authorization: null });
  assert.equal((await app.settled(key.id, 1)).spent_by_provider.relay, PRICED_TURN);

  // A third-party model not on the key is not relayed: it goes to the account,
  // which is the guest's own business.
  assert.equal((await app.messages(token, ONE)).status, 200);
  assert.deepEqual(app.upstream.seen.at(-1), { url: '/v1/messages', model: ONE, authorization: 'Bearer token-guest' });

  // A member's device is untouched by any of this.
  assert.equal((await app.messages(app.member.token, ONE)).status, 200);
  assert.equal(app.upstream.seen.at(-1).url, '/intern/v1/messages');
});

test('a spent allowance stops third-party turns before they are sent', { timeout: 30_000 }, async (t) => {
  const app = await consoleWithRelay(t);
  const { key, token } = await app.store.createGuestKey({ name: 'tiny', budgetMicroUsd: 10, relayModels: [ONE], actor: 'admin' });
  assert.equal((await app.messages(token, ONE)).status, 200);
  await app.settled(key.id, 1);
  const before = app.upstream.seen.length;
  const refused = await app.messages(token, ONE);
  assert.equal(refused.status, 403);
  assert.equal(refused.headers.get('x-gateway-guest-budget'), 'exhausted');
  const codex = await app.responses(token, ONE);
  assert.equal(codex.status, 403);
  assert.equal(app.upstream.seen.length, before);

  await app.store.topUpGuestKey(key.id, { microUsd: USD, actor: 'admin' });
  assert.equal((await app.messages(token, ONE)).status, 200);
  await app.store.revokeGuestKey(key.id, { actor: 'admin' });
  assert.equal((await app.messages(token, ONE)).status, 401);
});

test('third-party models work for a public key through the public entrance', { timeout: 30_000 }, async (t) => {
  const app = await consoleWithRelay(t);
  const { token } = await app.store.createGuestKey({ name: 'outside', budgetMicroUsd: USD, relayModels: [ONE], publicAccess: true, actor: 'admin' });
  const headers = { 'X-Tokenshare-Passphrase': PASSPHRASE, 'X-Forwarded-For': '203.0.113.9' };
  assert.equal((await app.messages(token, ONE, { base: app.publicUrl, headers })).status, 200);
  assert.equal((await app.responses(token, ONE, { base: app.publicUrl, headers })).status, 200);
  assert.equal((await app.messages(token, ONE, { base: app.publicUrl, headers: { 'X-Forwarded-For': '203.0.113.9' } })).status, 401);
  assert.equal((await app.messages(app.member.token, ONE, { base: app.publicUrl, headers })).status, 401);
});

test('the guest keys tab offers the enabled third-party models and edits them on a key', { timeout: 30_000 }, async (t) => {
  const app = await consoleWithRelay(t);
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
  for (const model of [FLASH, FLASH_ALIAS, ONE]) {
    assert.match(page.body, new RegExp(`name="relay_model__\\d+" value="${model}"`), model);
  }

  // A key with a third-party model only: both setups default to it.
  const created = await post('/guests', { name: 'ds-only', budget: '5', relay_model__2: ONE, public_access: '1' });
  assert.equal(created.response.status, 200);
  assert.match(created.body, /data-i18n="guest-created-relay-only"/);
  assert.match(created.body, /export ANTHROPIC_MODEL=&#39;deepseek-1214&#39;/);
  assert.match(created.body, /export ANTHROPIC_DEFAULT_HAIKU_MODEL=&#39;deepseek-1214&#39;/);
  assert.match(created.body, /id="guest-key-codex-config">model = &quot;deepseek-1214&quot;\n/);
  assert.match(created.body, /id="guest-key-public-claude">[^<]*ANTHROPIC_MODEL=&#39;deepseek-1214&#39;/);
  const [key] = app.store.publicGuestKeys();
  assert.deepEqual(key.relay_models, [ONE]);

  // Neither account nor model: refused.
  const empty = await post('/guests', { name: 'nothing', budget: '5' });
  assert.match(decodeURIComponent(empty.response.headers.get('location')), /account or third-party model/);
  // A model that is not enabled: refused.
  const unknown = await post('/guests', { name: 'other', budget: '5', relay_model__0: 'gpt-made-up' });
  assert.match(decodeURIComponent(unknown.response.headers.get('location')), /not an enabled third-party model/);

  // Editing: add the flash chain, then try to clear everything.
  const listed = await request('/guests');
  assert.match(listed.body, new RegExp(`action="/guests/${key.id}/relay-models"`));
  const edited = await post(`/guests/${key.id}/relay-models`, { relay_model__0: FLASH, relay_model__2: ONE });
  assert.equal(edited.response.status, 303);
  assert.deepEqual(app.keyOf(key.id).relay_models, [FLASH, ONE]);
  const cleared = await post(`/guests/${key.id}/relay-models`, {});
  assert.match(decodeURIComponent(cleared.response.headers.get('location')), /needs at least one third-party model/);
  assert.deepEqual(app.keyOf(key.id).relay_models, [FLASH, ONE]);
  assert.equal(app.store.state.audit.filter((entry) => entry.event === 'guest_key_relay_models_updated').length, 1);
});
