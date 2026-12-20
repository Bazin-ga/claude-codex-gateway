import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { zstdDecompressSync } from 'node:zlib';
import { MetricsStore } from '../lib/metrics.js';
import {
  CodexCredentialError,
  handleCodexProxy,
  readPublishedCodexCredential,
} from '../lib/codex-proxy.js';
import {
  DEVICE_CONCURRENCY_LIMIT,
  DEVICE_REQUEST_LIMIT,
  deviceConcurrency,
  deviceRequests,
  parseDeviceConcurrencyLimit,
  parseDeviceRequestLimit,
  rateLimited,
} from '../lib/proxy.js';
import { CodexQuotaSignal } from '../lib/codex-quota-signal.js';
import { normalizeModelBlockRules } from '../lib/model-block-rules.js';
import { uploadThenRead } from './upload-then-read-client.js';

const DEVICE_TOKEN = 'codex-device-test-token';
const ACCESS_TOKEN = 'codex-upstream-access-token';
const UPSTREAM_ACCOUNT_ID = 'chatgpt-account-9999';

const DEVICE = {
  id: 'device-codex-test',
  account_id: 'account-codex-test',
  machine_id: 'machine-codex-test-0001',
  member_label: 'member@example.com',
};

/** A far-future expiry so the clock is never what a test is really asserting. */
function futureIso(msFromNow = 86_400_000) {
  return new Date(Date.now() + msFromNow).toISOString();
}

async function credentialHome(t, {
  accessToken = ACCESS_TOKEN,
  accountId = UPSTREAM_ACCOUNT_ID,
  expiresAt = futureIso(),
  extra = {},
} = {}) {
  const home = await mkdtemp(join(tmpdir(), 'codex-proxy-test-'));
  await mkdir(join(home, 'public'), { recursive: true });
  await writeFile(
    join(home, 'public', 'current.json'),
    JSON.stringify({
      access_token: accessToken,
      id_token: 'id-token-value',
      account_id: accountId,
      expires_at: expiresAt,
      published_at: new Date().toISOString(),
      ...extra,
    }),
  );
  t.after(() => rm(home, { recursive: true, force: true }));
  return home;
}

function codexAccount(home, overrides = {}) {
  return {
    id: DEVICE.account_id,
    provider: 'codex',
    alias: 'codex-test-account',
    status: 'stored',
    external: { kind: 'codex-credential', home },
    ...overrides,
  };
}

function storeFixture(account) {
  return {
    deviceByToken(token) {
      return token === DEVICE_TOKEN ? DEVICE : null;
    },
    accountById(id) {
      return id === account?.id ? account : null;
    },
    resolveDeviceAccount() {
      if (!account) throw Object.assign(new Error('no account'), { code: 'DEVICE_CONFIGURATION_INVALID' });
      return { device: DEVICE, account, effective_account_id: account.id };
    },
    markDeviceSeen() { return Promise.resolve(); },
    updateAccountHealth() { return Promise.resolve(); },
  };
}

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      resolve(`http://127.0.0.1:${server.address().port}`);
    });
  });
}

function close(server) {
  if (!server.listening) return Promise.resolve();
  return new Promise((resolve) => server.close(resolve));
}

async function startHarness(t, {
  upstreamHandler,
  requestMetrics = null,
  store,
  seen = {},
  ...extra
}) {
  const upstream = http.createServer((req, res) => {
    seen.method = req.method;
    seen.url = req.url;
    seen.headers = req.headers;
    // Collected so a test can prove the forwarded body is byte-identical to the
    // one the client sent, including any prefix the guard read on the way past.
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      // What reached chatgpt.com, decoded: the gateway zstd-compresses an
      // inference body on the way, and the bytes that matter are the ones the
      // upstream reads after decoding.
      seen.rawBody = Buffer.concat(chunks);
      seen.encoding = req.headers['content-encoding'] ?? null;
      seen.body = (seen.encoding === 'zstd' ? zstdDecompressSync(seen.rawBody) : seen.rawBody).toString('utf8');
    });
    upstreamHandler(req, res);
  });
  const upstreamUrl = await listen(upstream);
  const proxy = http.createServer((req, res) => {
    Promise.resolve(handleCodexProxy(req, res, {
      store,
      upstreamBaseUrl: upstreamUrl,
      requestMetrics,
      ...extra,
    })).catch((error) => {
      if (!res.headersSent) res.writeHead(500).end();
      else res.destroy(error);
    });
  });
  const proxyUrl = await listen(proxy);
  t.after(async () => { await Promise.all([close(proxy), close(upstream)]); });
  return { proxyUrl, seen };
}

async function waitFor(predicate, timeoutMs = 3_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = predicate();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('timed out waiting for a metric row');
}

function sink() {
  return { rows: [], enqueueRequest(row) { this.rows.push(row); } };
}

const TURN_SSE = [
  'data: {"type":"response.created","response":{"id":"resp_1"}}\n\n',
  'data: {"type":"response.output_text.delta","delta":"hello"}\n\n',
  'data: {"type":"response.completed","response":{"id":"resp_1","usage":'
    + '{"input_tokens":1000,"cached_input_tokens":900,"output_tokens":42}}}\n\n',
].join('');

function sseUpstream(body = TURN_SSE, status = 200) {
  return (req, res) => {
    res.writeHead(status, { 'content-type': 'text/event-stream', 'x-request-id': 'upstream-req-1' });
    res.end(body);
  };
}

function post(url, body, headers = {}, signal = undefined) {
  return fetch(`${url}/codex-api/responses`, {
    method: 'POST',
    headers: { 'x-api-key': DEVICE_TOKEN, 'content-type': 'application/json', ...headers },
    body,
    signal,
  });
}

function getModels(url, query = '', headers = {}) {
  return fetch(`${url}/codex-api/models${query}`, {
    headers: { 'x-api-key': DEVICE_TOKEN, ...headers },
  });
}

test('a device token is exchanged for the subscription credential', async (t) => {
  const home = await credentialHome(t);
  const seen = {};
  const { proxyUrl } = await startHarness(t, {
    store: storeFixture(codexAccount(home)),
    upstreamHandler: sseUpstream(),
    seen,
  });

  const response = await post(proxyUrl, JSON.stringify({ model: 'gpt-5.4', stream: true, input: [] }), {
    originator: 'codex_cli_rs',
    'user-agent': 'codex_cli_rs/0.138.0',
  });

  assert.equal(response.status, 200);
  assert.equal(await response.text(), TURN_SSE, 'the turn is passed through byte for byte');
  assert.equal(seen.url, '/responses', 'the gateway prefix is stripped');
  assert.equal(seen.headers.authorization, `Bearer ${ACCESS_TOKEN}`);
  assert.equal(seen.headers['chatgpt-account-id'], UPSTREAM_ACCOUNT_ID);
  assert.equal(seen.headers.originator, 'codex_cli_rs', 'client identity headers survive');
  assert.equal(seen.headers['user-agent'], 'codex_cli_rs/0.138.0');
});

test('the correlation headers a real CLI sends are forwarded, and quota headers come back', async (t) => {
  const home = await credentialHome(t);
  const seen = {};
  const { proxyUrl } = await startHarness(t, {
    store: storeFixture(codexAccount(home)),
    upstreamHandler: (req, res) => {
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'x-codex-primary-used-percent': '41',
        'x-codex-rate-limit-reached-type': 'none',
        'x-codex-turn-state': 'state-token',
        'x-console-secret': 'must-not-reach-the-client',
      });
      res.end(TURN_SSE);
    },
    seen,
  });

  // Hyphens, not underscores. Node lower-cases header names but does not
  // translate separators, so an allow-list entry spelled `session_id` can never
  // match what the CLI actually sends.
  const response = await post(proxyUrl, '{}', {
    'session-id': '01a02f48-5128-7e00-8b86-3cc24fa376a1',
    'thread-id': 'thread-42',
    'x-codex-turn-state': 'state-token',
  });

  assert.equal(seen.headers['session-id'], '01a02f48-5128-7e00-8b86-3cc24fa376a1');
  assert.equal(seen.headers['thread-id'], 'thread-42');
  assert.equal(seen.headers['x-codex-turn-state'], 'state-token', 'turn state survives outbound');

  // Without these the client's own quota display stays blank and it cannot tell
  // a rate limit from an ordinary failure.
  assert.equal(response.headers.get('x-codex-primary-used-percent'), '41');
  assert.equal(response.headers.get('x-codex-rate-limit-reached-type'), 'none');
  assert.equal(response.headers.get('x-codex-turn-state'), 'state-token');
  assert.equal(response.headers.get('x-console-secret'), null, 'the response list is still closed');
  await response.text();
});

test('the client credential never reaches the upstream', async (t) => {
  const home = await credentialHome(t);
  const seen = {};
  const { proxyUrl } = await startHarness(t, {
    store: storeFixture(codexAccount(home)),
    upstreamHandler: sseUpstream(),
    seen,
  });

  await post(proxyUrl, '{}', { authorization: `Bearer ${DEVICE_TOKEN}` });

  assert.equal(seen.headers['x-api-key'], undefined, 'the device token is stripped');
  assert.equal(
    seen.headers.authorization,
    `Bearer ${ACCESS_TOKEN}`,
    'the client Authorization header is replaced, not appended to',
  );
  assert.ok(!JSON.stringify(seen.headers).includes(DEVICE_TOKEN), 'no header carries the device token');
});

test('only named headers are forwarded, so widening the list stays deliberate', async (t) => {
  const home = await credentialHome(t);
  const seen = {};
  const { proxyUrl } = await startHarness(t, {
    store: storeFixture(codexAccount(home)),
    upstreamHandler: sseUpstream(),
    seen,
  });

  await post(proxyUrl, '{}', {
    cookie: 'console_session=secret-session-value',
    'x-forwarded-for': '203.0.113.9',
    'x-console-internal': 'internal-only',
  });

  for (const header of ['cookie', 'x-forwarded-for', 'x-console-internal']) {
    assert.equal(seen.headers[header], undefined, `${header} is not forwarded`);
  }
  assert.ok(!JSON.stringify(seen.headers).includes('secret-session-value'));
});

test('Codex token accounting is normalised to the columns this console sums', async (t) => {
  const home = await credentialHome(t);
  const metrics = sink();
  const { proxyUrl } = await startHarness(t, {
    store: storeFixture(codexAccount(home)),
    upstreamHandler: sseUpstream(),
    requestMetrics: metrics,
  });

  await post(proxyUrl, JSON.stringify({ model: 'gpt-5.4-codex', stream: true }));
  const row = await waitFor(() => metrics.rows[0]);

  assert.equal(row.model, 'gpt-5.4-codex');
  assert.equal(row.stream, true);
  assert.equal(row.statusCode, 200);
  assert.equal(row.outcome, 'completed');
  assert.equal(row.accountId, DEVICE.account_id);
  assert.equal(row.upstreamRequestId, 'upstream-req-1');
  // Upstream reported input_tokens=1000 *including* 900 cached. Storing 1000
  // beside a 900 cache read would count the cached prefix twice.
  assert.equal(row.inputTokens, 100);
  assert.equal(row.cacheReadInputTokens, 900);
  assert.equal(row.outputTokens, 42);
  assert.equal(row.cacheCreationInputTokens, null, 'the Responses API has no cache-creation figure');
  assert.equal(row.inputTokens + row.cacheReadInputTokens, 1000, 'the prompt is still accounted for once');
  assert.equal(row.usageState, 'complete');
});

test('tokens are still counted when the upstream sends no content-type', async (t) => {
  const home = await credentialHome(t);
  const metrics = sink();
  const { proxyUrl } = await startHarness(t, {
    store: storeFixture(codexAccount(home)),
    upstreamHandler: (req, res) => {
      // Exactly what chatgpt.com does on a streamed turn: SSE with no
      // content-type. Gating the usage parser on that header wrote every Codex
      // row with null tokens.
      res.writeHead(200);
      res.end(TURN_SSE);
    },
    requestMetrics: metrics,
  });

  await post(proxyUrl, JSON.stringify({ model: 'gpt-5.4', stream: true }));
  const row = await waitFor(() => metrics.rows[0]);
  assert.equal(row.inputTokens, 100, 'the turn was metered despite the missing header');
  assert.equal(row.cacheReadInputTokens, 900);
  assert.equal(row.outputTokens, 42);
  assert.equal(row.usageState, 'complete');
});

test('a recorded Codex turn satisfies the real metrics schema', async (t) => {
  const home = await credentialHome(t);
  const metricsHome = await mkdtemp(join(tmpdir(), 'codex-metrics-'));
  t.after(() => rm(metricsHome, { recursive: true, force: true }));
  const metrics = await new MetricsStore({ home: metricsHome, flushIntervalMs: 60_000 }).init();
  t.after(() => metrics.close?.());

  const { proxyUrl } = await startHarness(t, {
    store: storeFixture(codexAccount(home)),
    upstreamHandler: sseUpstream(),
    requestMetrics: metrics,
  });

  const response = await post(proxyUrl, JSON.stringify({ model: 'gpt-5.4', stream: true }));
  assert.equal(response.status, 200);
  await response.text();
  // The CHECK constraints on the token columns are the point here: a negative
  // or non-integer count would be rejected by SQLite rather than by a mock.
  await metrics.flush();
  const rows = metrics.db.prepare(
    'SELECT model, input_tokens, cache_read_input_tokens, output_tokens, usage_state'
    + ' FROM request_metrics ORDER BY id DESC LIMIT 1',
  ).all();
  assert.equal(rows.length, 1, 'the Codex turn reached the database');
  assert.equal(rows[0].model, 'gpt-5.4');
  assert.equal(rows[0].input_tokens, 100);
  assert.equal(rows[0].cache_read_input_tokens, 900);
  assert.equal(rows[0].output_tokens, 42);
  assert.equal(rows[0].usage_state, 'complete');
});

test('an unauthenticated caller is refused before any credential is read', async (t) => {
  const home = await credentialHome(t);
  let upstreamCalls = 0;
  const { proxyUrl } = await startHarness(t, {
    store: storeFixture(codexAccount(home)),
    upstreamHandler: (req, res) => { upstreamCalls += 1; res.writeHead(200).end(); },
  });

  const response = await fetch(`${proxyUrl}/codex-api/responses`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });

  assert.equal(response.status, 401);
  assert.equal((await response.json()).error.type, 'authentication_error');
  assert.equal(upstreamCalls, 0);
});

test('a Claude account cannot be spent through the Codex route', async (t) => {
  const home = await credentialHome(t);
  let upstreamCalls = 0;
  const { proxyUrl } = await startHarness(t, {
    store: storeFixture(codexAccount(home, { provider: 'claude' })),
    upstreamHandler: (req, res) => { upstreamCalls += 1; res.writeHead(200).end(); },
  });

  const response = await post(proxyUrl, '{}');
  assert.equal(response.status, 403);
  assert.equal(upstreamCalls, 0);
});

test('the selected account also serves the Codex model catalog', async (t) => {
  const home = await credentialHome(t, {
    accessToken: 'selected-account-access-token',
    accountId: 'selected-chatgpt-account',
  });
  const seen = {};
  const models = JSON.stringify({ models: [{ slug: 'gpt-5.6-sol' }] });
  const { proxyUrl } = await startHarness(t, {
    store: storeFixture(codexAccount(home, { alias: 'selected-full-quota-account' })),
    upstreamHandler: (req, res) => {
      res.writeHead(200, {
        'content-type': 'application/json',
        etag: '"model-catalog-v1"',
        'x-oai-request-id': 'models-request-1',
      });
      res.end(models);
    },
    seen,
  });

  const response = await getModels(proxyUrl, '?client_version=0.153.2', {
    'if-none-match': '"model-catalog-v0"',
  });

  assert.equal(response.status, 200);
  assert.equal(await response.text(), models);
  assert.equal(seen.method, 'GET');
  assert.equal(seen.url, '/models?client_version=0.153.2');
  assert.equal(seen.headers.authorization, 'Bearer selected-account-access-token');
  assert.equal(seen.headers['chatgpt-account-id'], 'selected-chatgpt-account');
  assert.equal(seen.headers['if-none-match'], '"model-catalog-v0"');
  assert.equal(response.headers.get('etag'), '"model-catalog-v1"');
  assert.equal(response.headers.get('x-oai-request-id'), 'models-request-1');
});

test('only the Codex inference and model-catalog endpoints are reachable', async (t) => {
  const home = await credentialHome(t);
  let upstreamCalls = 0;
  const { proxyUrl } = await startHarness(t, {
    store: storeFixture(codexAccount(home)),
    upstreamHandler: (req, res) => { upstreamCalls += 1; res.writeHead(200).end(); },
  });

  for (const path of ['/codex-api/wham/usage', '/codex-api/analytics-events/events', '/codex-api/']) {
    const response = await fetch(`${proxyUrl}${path}`, {
      method: 'POST',
      headers: { 'x-api-key': DEVICE_TOKEN, 'content-type': 'application/json' },
      body: '{}',
    });
    assert.equal(response.status, 404, `${path} is not proxied`);
  }
  assert.equal(upstreamCalls, 0, 'no unlisted path reached the upstream');
});

test('each Codex gateway endpoint enforces its wire method', async (t) => {
  const home = await credentialHome(t);
  let upstreamCalls = 0;
  const { proxyUrl } = await startHarness(t, {
    store: storeFixture(codexAccount(home)),
    upstreamHandler: (req, res) => { upstreamCalls += 1; res.writeHead(200).end(); },
  });

  const wrongModels = await fetch(`${proxyUrl}/codex-api/models`, {
    method: 'POST',
    headers: { 'x-api-key': DEVICE_TOKEN, 'content-type': 'application/json' },
    body: '{}',
  });
  const wrongResponses = await fetch(`${proxyUrl}/codex-api/responses`, {
    headers: { 'x-api-key': DEVICE_TOKEN },
  });

  assert.equal(wrongModels.status, 405);
  assert.equal(wrongModels.headers.get('allow'), 'GET');
  assert.equal(wrongResponses.status, 405);
  assert.equal(wrongResponses.headers.get('allow'), 'POST');
  assert.equal(upstreamCalls, 0);
});

test('an expired credential is reported here rather than as an opaque upstream failure', async (t) => {
  const home = await credentialHome(t, { expiresAt: new Date(Date.now() - 1000).toISOString() });
  let upstreamCalls = 0;
  const metrics = sink();
  const { proxyUrl } = await startHarness(t, {
    store: storeFixture(codexAccount(home)),
    upstreamHandler: (req, res) => { upstreamCalls += 1; res.writeHead(200).end(); },
    requestMetrics: metrics,
  });

  const response = await post(proxyUrl, '{}');
  assert.equal(response.status, 503);
  assert.match((await response.json()).error.message, /expired/);
  assert.equal(upstreamCalls, 0, 'an expired token is not spent on a doomed upstream call');
  const row = await waitFor(() => metrics.rows[0]);
  assert.equal(row.outcome, 'rejected');
  assert.equal(row.statusCode, 503);
});

test('a missing or unauthorised credential home fails closed', async (t) => {
  await assert.rejects(
    () => readPublishedCodexCredential({ external: { kind: 'codex-credential', home: '/nonexistent-home' } }),
    (error) => error instanceof CodexCredentialError && error.code === 'credential_unavailable',
  );
  await assert.rejects(
    () => readPublishedCodexCredential({ id: 'a', provider: 'codex' }),
    (error) => error instanceof CodexCredentialError && error.code === 'authorization_required',
    'an account that was never authorised is distinguishable from a broken one',
  );
});

test('the reader returns only the two fields it needs, never a refresh token', async (t) => {
  // The published file has no refresh_token by construction. Should a malformed
  // one ever appear, the reader must still not carry it forward.
  const home = await credentialHome(t, { extra: { refresh_token: 'must-never-be-read' } });
  const credential = await readPublishedCodexCredential({
    external: { kind: 'codex-credential', home },
  });
  assert.deepEqual(
    Object.keys(credential).sort(),
    ['accessToken', 'accountId', 'expiresAtMs'],
    'the returned shape cannot carry a refresh token',
  );
  assert.ok(!JSON.stringify(credential).includes('must-never-be-read'));
});

test('an upstream rejection of the subscription token is recorded against the account', async (t) => {
  const home = await credentialHome(t);
  const health = [];
  const store = storeFixture(codexAccount(home));
  store.updateAccountHealth = (id, detail) => { health.push({ id, ...detail }); return Promise.resolve(); };
  const { proxyUrl } = await startHarness(t, {
    store,
    upstreamHandler: (req, res) => {
      // 451 is how this upstream answers a dead subscription credential.
      res.writeHead(451, { 'content-type': 'application/json' });
      res.end('{"error":"no_biscuit_no_service"}');
    },
  });

  const response = await post(proxyUrl, '{}');
  assert.equal(response.status, 451, 'the upstream status reaches the client unchanged');
  await response.text();
  const recorded = await waitFor(() => health[0]);
  assert.equal(recorded.success, false);
  assert.match(recorded.error, /451/);
});

test('a client that gives up while the credential is being read leaks nothing', async (t) => {
  const home = await credentialHome(t);
  const metrics = sink();
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const upstream = http.createServer((req, res) => res.writeHead(200).end());
  const upstreamUrl = await listen(upstream);
  const proxy = http.createServer((req, res) => {
    Promise.resolve(handleCodexProxy(req, res, {
      store: storeFixture(codexAccount(home)),
      upstreamBaseUrl: upstreamUrl,
      requestMetrics: metrics,
      // Stands in for the real readFile, whose libuv round trip is the only
      // await in the handler and therefore the whole window this test is about.
      credentialReader: async (account) => {
        await held;
        return readPublishedCodexCredential(account);
      },
    })).catch(() => {});
  });
  const proxyUrl = await listen(proxy);
  t.after(async () => { await Promise.all([close(proxy), close(upstream)]); });

  const before = deviceConcurrency.get(DEVICE.id) ?? 0;
  // Two more than the cap this console shipped with for years. There is no cap
  // by default now, but an operator can configure one, and a stranded slot
  // would bring that cap forward by one each time.
  const attempts = 10;
  for (let i = 0; i < attempts; i += 1) {
    const controller = new AbortController();
    const pending = post(proxyUrl, '{}', {}, controller.signal).catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, 10));
    controller.abort();
    await pending;
  }
  release();
  await new Promise((resolve) => setTimeout(resolve, 150));

  // The slot map is shared with the Claude proxy, so a leak here would 429 this
  // device on /claude as well, permanently, until the process restarted.
  assert.equal(
    deviceConcurrency.get(DEVICE.id) ?? 0,
    before,
    'no concurrency slot was stranded by the cancellations',
  );

  // And the device must still be servable afterwards.
  const response = await post(proxyUrl, '{}');
  assert.notEqual(response.status, 429, 'the device is not rate-limited by its own cancellations');
  await response.text();
});

test('an oversized chunked upload is refused without taking the process down', async (t) => {
  const home = await credentialHome(t);
  let upstreamCalls = 0;
  const metrics = sink();
  const { proxyUrl } = await startHarness(t, {
    store: storeFixture(codexAccount(home)),
    upstreamHandler: (req, res) => {
      upstreamCalls += 1;
      req.resume();
      req.on('end', () => res.writeHead(200, { 'content-type': 'text/event-stream' }).end(TURN_SSE));
    },
    requestMetrics: metrics,
  });

  // No content-length, so the declared-size guard cannot fire and the byte
  // counter is what stops this. Its 'error' has no default handler: before the
  // listener existed this was an uncaughtException that killed the console — and
  // with it every in-flight Claude turn. node:test fails the file if that
  // happens, so reaching the assertions at all is part of what is being tested.
  //
  // The write loop must respect backpressure. A loop that ignores `write()`'s
  // return value never delivers enough bytes to trip the limit, and the bug
  // hides.
  const { port } = new URL(proxyUrl);
  const status = await new Promise((resolve, reject) => {
    const request = http.request({
      port,
      path: '/codex-api/responses',
      method: 'POST',
      headers: { 'x-api-key': DEVICE_TOKEN, 'content-type': 'application/json' },
    }, (response) => {
      response.resume();
      resolve(response.statusCode);
    });
    request.on('error', (error) => {
      // A reset instead of a reply is an acceptable refusal; a dead process is not.
      if (['ECONNRESET', 'EPIPE'].includes(error.code)) resolve('reset');
      else reject(error);
    });
    const megabyte = Buffer.alloc(1024 * 1024, 'x');
    let written = 0;
    const pump = () => {
      while (written < 40) {
        written += 1;
        if (!request.write(megabyte)) {
          request.once('drain', pump);
          return;
        }
      }
      request.end();
    };
    pump();
  });

  assert.ok([413, 'reset'].includes(status), `refused rather than accepted (got ${status})`);
  assert.equal(upstreamCalls <= 1, true, 'at most one upstream attempt was made');
  const row = await waitFor(() => metrics.rows[0]);
  assert.equal(row.outcome, 'request_too_large', 'the refusal is recorded as what it was');
  if (status === 413) {
    assert.equal(row.statusCode, 413, 'the status the client was sent is the status recorded');
  }
});

test('a large streamed turn arrives intact', async (t) => {
  const home = await credentialHome(t);
  const deltas = Array.from({ length: 500 }, (_, i) => `data: {"type":"response.output_text.delta","delta":"chunk-${i}"}\n\n`);
  const body = deltas.join('') + TURN_SSE;
  const { proxyUrl } = await startHarness(t, {
    store: storeFixture(codexAccount(home)),
    upstreamHandler: (req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      // Written in pieces so the response is genuinely streamed, not buffered.
      let index = 0;
      const write = () => {
        if (index >= deltas.length) { res.end(TURN_SSE); return; }
        res.write(deltas[index++]);
        setImmediate(write);
      };
      write();
    },
  });

  const response = await post(proxyUrl, JSON.stringify({ model: 'gpt-5.4', stream: true }));
  assert.equal(await response.text(), body, 'every chunk survives the proxy in order');
});

const REAL_TURN_BODY = JSON.stringify({
  model: 'gpt-5.4',
  instructions: 'You are Codex.',
  stream: true,
  store: false,
  // The shape a real codex-cli sends: its preamble arrives as separate input
  // items, and the person's prompt is the last user message.
  input: [
    { type: 'message', role: 'developer', content: [{ type: 'input_text', text: '<permissions instructions>…' }] },
    { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<environment_context>…</environment_context>' }] },
    { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'what does this repo do?' }] },
  ],
});

const REPLY_SSE = [
  'data: {"type":"response.created","response":{"id":"r1"}}\n\n',
  'data: {"type":"response.output_text.delta","item_id":"i1","content_index":0,"delta":"It "}\n\n',
  'data: {"type":"response.output_text.delta","item_id":"i1","content_index":0,"delta":"proxies."}\n\n',
  'data: {"type":"response.output_text.done","item_id":"i1","content_index":0,"text":"It proxies."}\n\n',
  'data: {"type":"response.completed","response":{"id":"r1","usage":'
    + '{"input_tokens":50,"input_tokens_details":{"cached_tokens":0,"cache_write_tokens":0},"output_tokens":3}}}\n\n',
].join('');

function conversationSink() {
  return {
    rows: [],
    conversations: [],
    enqueueRequest(row) { this.rows.push(row); },
    enqueueCompletion({ metrics, conversation }) {
      this.rows.push(metrics);
      this.conversations.push(conversation);
    },
  };
}

test('a Codex turn records what was asked and what came back', async (t) => {
  const home = await credentialHome(t);
  const metrics = conversationSink();
  const { proxyUrl } = await startHarness(t, {
    store: {
      ...storeFixture(codexAccount(home)),
      threadKeyForSession: () => 'a'.repeat(64),
    },
    upstreamHandler: (req, res) => {
      res.writeHead(200);
      res.end(REPLY_SSE);
    },
    requestMetrics: metrics,
  });

  const response = await post(proxyUrl, REAL_TURN_BODY, {
    'session-id': '01a031c6-ed33-7523-8259-13caac4b3e8a',
  });
  assert.equal(response.status, 200);
  await response.text();

  const conversation = await waitFor(() => metrics.conversations[0]);
  // The preamble items are not the prompt; the last user message is.
  assert.equal(conversation.promptText, 'what does this repo do?');
  assert.equal(conversation.promptSource, 'captured_api_user_text');
  assert.equal(conversation.promptSuffixOmitted, false);
  assert.equal(conversation.responseText, 'It proxies.');
  assert.equal(conversation.responseState, 'complete');
  assert.equal(conversation.threadKey, 'a'.repeat(64), 'turns are grouped by the CLI session');
});

test('turns without a session id are still recorded, just ungrouped', async (t) => {
  const home = await credentialHome(t);
  const metrics = conversationSink();
  const { proxyUrl } = await startHarness(t, {
    store: storeFixture(codexAccount(home)),
    upstreamHandler: (req, res) => { res.writeHead(200); res.end(REPLY_SSE); },
    requestMetrics: metrics,
  });

  await post(proxyUrl, REAL_TURN_BODY).then((r) => r.text());
  const conversation = await waitFor(() => metrics.conversations[0]);
  assert.equal(conversation.promptText, 'what does this repo do?');
  assert.equal(conversation.threadKey, null, 'no session means no thread, not a dropped turn');
});

test('nothing is captured when there is nowhere to put it', async (t) => {
  const home = await credentialHome(t);
  // A sink with no enqueueCompletion: the tee must not pay to buffer a prompt
  // that has no destination.
  const metrics = sink();
  const { proxyUrl } = await startHarness(t, {
    store: storeFixture(codexAccount(home)),
    upstreamHandler: (req, res) => { res.writeHead(200); res.end(REPLY_SSE); },
    requestMetrics: metrics,
  });

  await post(proxyUrl, REAL_TURN_BODY).then((r) => r.text());
  const row = await waitFor(() => metrics.rows[0]);
  assert.equal(row.outcome, 'completed');
  assert.equal(row.inputTokens, 50, 'usage is still metered');
});

test('a turn carrying no user message records no conversation', async (t) => {
  const home = await credentialHome(t);
  const metrics = conversationSink();
  const { proxyUrl } = await startHarness(t, {
    store: storeFixture(codexAccount(home)),
    upstreamHandler: (req, res) => { res.writeHead(200); res.end(REPLY_SSE); },
    requestMetrics: metrics,
  });

  // A tool-result continuation: no new user message in this request.
  await post(proxyUrl, JSON.stringify({
    model: 'gpt-5.4',
    stream: true,
    input: [{ type: 'function_call_output', call_id: 'c1', output: 'done' }],
  })).then((r) => r.text());

  const row = await waitFor(() => metrics.rows[0]);
  assert.equal(row.outcome, 'completed');
  assert.deepEqual(metrics.conversations, [], 'inventing a prompt would be worse than none');
});

// --- the low-quota model guard -------------------------------------------
//
// The switch is per account and off by default, so every test here has to turn
// it on explicitly. What is being checked is not only that a refusal happens,
// but that a request the guard lets through is forwarded byte for byte: the
// guard reads the head of the body to find `model`, and those bytes have to go
// back in front of the rest before anything reaches the upstream.

function guardedAccount(home, { enabled = true, thresholdPercent = 15 } = {}) {
  return codexAccount(home, {
    codex_guard: { enabled, threshold_percent: thresholdPercent },
  });
}

function weeklySnapshot(remainingPercent) {
  return () => ({
    provider: 'codex',
    status: 'available',
    fetched_at: new Date().toISOString(),
    windows: [{
      kind: 'weekly',
      position: 'secondary',
      used_percent: 100 - remainingPercent,
      remaining_percent: remainingPercent,
      resets_at: null,
      duration_seconds: 7 * 24 * 60 * 60,
    }],
  });
}

test('below the threshold a large model is refused before anything is spent', async (t) => {
  const home = await credentialHome(t);
  const metrics = sink();
  const seen = {};
  let upstreamCalls = 0;
  const { proxyUrl } = await startHarness(t, {
    store: storeFixture(guardedAccount(home)),
    upstreamHandler: (req, res) => { upstreamCalls += 1; res.writeHead(200); res.end(TURN_SSE); },
    requestMetrics: metrics,
    quotaSignal: new CodexQuotaSignal(),
    usageSnapshotFor: weeklySnapshot(3),
    seen,
  });

  const response = await post(proxyUrl, JSON.stringify({
    model: 'gpt-5.6-sol',
    stream: true,
    input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'hello' }] }],
  }));

  assert.equal(response.status, 529);
  const body = await response.json();
  assert.equal(body.error.type, 'overloaded_error');
  assert.match(body.error.message, /luna/, 'the refusal names the model family that still works');
  assert.match(body.error.message, /3%/, 'and the reading the decision rested on');
  assert.equal(upstreamCalls, 0, 'a refused request never reaches chatgpt.com');

  const row = await waitFor(() => metrics.rows[0]);
  assert.equal(row.outcome, 'model_restricted');
  assert.equal(row.statusCode, 529);
  assert.equal(row.model, 'gpt-5.6-sol', 'the blocked model is recorded, not null');
});

test('below the threshold the small model still goes through, byte for byte', async (t) => {
  const home = await credentialHome(t);
  const seen = {};
  const { proxyUrl } = await startHarness(t, {
    store: storeFixture(guardedAccount(home)),
    upstreamHandler: sseUpstream(),
    quotaSignal: new CodexQuotaSignal(),
    usageSnapshotFor: weeklySnapshot(3),
    seen,
  });

  // Long enough to span more than the guard's first chunk in practice, so the
  // prefix it consumed is genuinely a prefix and not the whole body.
  const sent = JSON.stringify({
    model: 'gpt-5.6-luna',
    stream: true,
    input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'x'.repeat(50_000) }] }],
  });
  const response = await post(proxyUrl, sent);

  assert.equal(response.status, 200);
  assert.equal(await response.text(), TURN_SSE);
  await waitFor(() => seen.body);
  assert.equal(seen.body, sent, 'the bytes the guard read are put back in front of the body');
});

test('above the threshold the guard does not look at the request at all', async (t) => {
  const home = await credentialHome(t);
  const seen = {};
  const { proxyUrl } = await startHarness(t, {
    store: storeFixture(guardedAccount(home)),
    upstreamHandler: sseUpstream(),
    quotaSignal: new CodexQuotaSignal(),
    usageSnapshotFor: weeklySnapshot(60),
    seen,
  });

  const sent = JSON.stringify({ model: 'gpt-5.6-sol', stream: true, input: [] });
  const response = await post(proxyUrl, sent);

  assert.equal(response.status, 200);
  await response.text();
  await waitFor(() => seen.body);
  assert.equal(seen.body, sent);
});

test('an unreadable quota lets the request through rather than taking the account down', async (t) => {
  const home = await credentialHome(t);
  const { proxyUrl } = await startHarness(t, {
    store: storeFixture(guardedAccount(home)),
    upstreamHandler: sseUpstream(),
    quotaSignal: new CodexQuotaSignal(),
    // What a failed hourly poll on a never-polled account looks like.
    usageSnapshotFor: () => null,
  });

  const response = await post(proxyUrl, JSON.stringify({ model: 'gpt-5.6-sol', stream: true, input: [] }));
  assert.equal(response.status, 200, 'one broken poll must not ban every large model');
  await response.text();
});

test('an account that never opted in is untouched at zero quota', async (t) => {
  const home = await credentialHome(t);
  const { proxyUrl } = await startHarness(t, {
    store: storeFixture(guardedAccount(home, { enabled: false })),
    upstreamHandler: sseUpstream(),
    quotaSignal: new CodexQuotaSignal(),
    usageSnapshotFor: weeklySnapshot(0),
  });

  const response = await post(proxyUrl, JSON.stringify({ model: 'gpt-5.6-sol', stream: true, input: [] }));
  assert.equal(response.status, 200);
  await response.text();
});

test('a fresh response header outranks an hour-old snapshot', async (t) => {
  const home = await credentialHome(t);
  const quotaSignal = new CodexQuotaSignal();
  // The poll said 60% remaining an hour ago; a response since then said the
  // weekly window is 98% used. The guard must act on the newer number.
  quotaSignal.observe(DEVICE.account_id, { 'x-codex-secondary-used-percent': '98' }, Date.now());
  let upstreamCalls = 0;
  const { proxyUrl } = await startHarness(t, {
    store: storeFixture(guardedAccount(home)),
    upstreamHandler: (req, res) => { upstreamCalls += 1; res.writeHead(200); res.end(TURN_SSE); },
    quotaSignal,
    usageSnapshotFor: () => ({
      provider: 'codex',
      status: 'available',
      fetched_at: new Date(Date.now() - 60 * 60_000).toISOString(),
      windows: [{ kind: 'weekly', position: 'secondary', used_percent: 40, remaining_percent: 60 }],
    }),
  });

  const response = await post(proxyUrl, JSON.stringify({ model: 'gpt-5.6-sol', stream: true, input: [] }));
  assert.equal(response.status, 529);
  await response.json();
  assert.equal(upstreamCalls, 0);
});

test('every proxied answer refreshes what the console knows about the window', async (t) => {
  const home = await credentialHome(t);
  const quotaSignal = new CodexQuotaSignal();
  const { proxyUrl } = await startHarness(t, {
    store: storeFixture(codexAccount(home)),
    upstreamHandler: (req, res) => {
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'x-codex-primary-used-percent': '41',
        'x-codex-secondary-used-percent': '88.5',
      });
      res.end(TURN_SSE);
    },
    quotaSignal,
  });

  await post(proxyUrl, '{"model":"gpt-5.6-sol"}').then((r) => r.text());

  const observation = quotaSignal.observationFor(DEVICE.account_id);
  assert.equal(observation.secondary_used_percent, 88.5);
  assert.equal(observation.primary_used_percent, 41);
  // With a snapshot to say which slot the week arrived in, the observation is
  // usable immediately; without one there is nothing to line the headers up
  // against, and the console says so rather than guessing.
  assert.equal(
    quotaSignal.weeklyRemainingPercent(DEVICE.account_id, {
      fetched_at: new Date(Date.now() - 600_000).toISOString(),
      windows: [{ kind: 'weekly', position: 'secondary', used_percent: 40, remaining_percent: 60 }],
    }),
    11.5,
    'read straight off traffic that was happening anyway',
  );
  assert.equal(quotaSignal.weeklyRemainingPercent(DEVICE.account_id, null), null);
});

// --- bodies whose first `model` is not the one that would run ---------------
//
// The guard reads the head of a body. JSON leaves duplicate keys undefined and
// Python keeps the LAST one, so a body naming luna then sol would pass a guard
// that reads the first and run sol upstream. The same goes for syntax only a
// laxer parser accepts (`NaN`): past it this scanner is blind. Both have to be
// stopped, and when the giveaway arrives in a later chunk, stopped before the
// upstream ever holds a complete body.

/** Send a body in separate writes, so later parts arrive as later chunks. */
function postInChunks(url, parts, { gapMs = 30 } = {}) {
  return new Promise((resolve, reject) => {
    const target = new URL(`${url}/codex-api/responses`);
    const req = http.request(target, {
      method: 'POST',
      headers: { 'x-api-key': DEVICE_TOKEN, 'content-type': 'application/json' },
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
      res.on('error', reject);
    });
    // A refusal closes the connection while later parts may still be queued;
    // that is the behaviour under test, not a failure of the helper.
    req.on('error', (error) => {
      if (error.code === 'ECONNRESET' || error.code === 'EPIPE') return;
      reject(error);
    });
    (async () => {
      for (const part of parts) {
        if (req.destroyed) return;
        req.write(part);
        await new Promise((r) => setTimeout(r, gapMs));
      }
      if (!req.destroyed) req.end();
    })();
  });
}

function guardedHarness(t, { metrics = null } = {}) {
  return (async () => {
    const home = await credentialHome(t);
    const upstream = { calls: 0, completeBodies: [] };
    const harness = await startHarness(t, {
      store: storeFixture(guardedAccount(home)),
      upstreamHandler: (req, res) => {
        upstream.calls += 1;
        const chunks = [];
        req.on('data', (chunk) => chunks.push(chunk));
        req.on('end', () => {
          const raw = Buffer.concat(chunks);
          const body = req.headers['content-encoding'] === 'zstd' ? zstdDecompressSync(raw) : raw;
          upstream.completeBodies.push(body.toString('utf8'));
          res.writeHead(200, { 'content-type': 'text/event-stream' });
          res.end(TURN_SSE);
        });
      },
      requestMetrics: metrics,
      quotaSignal: new CodexQuotaSignal(),
      usageSnapshotFor: weeklySnapshot(3),
    });
    return { ...harness, upstream };
  })();
}

test('a second model key in the head is refused, not decided by the first', async (t) => {
  const metrics = sink();
  const { proxyUrl, upstream } = await guardedHarness(t, { metrics });

  const response = await post(proxyUrl, '{"model":"gpt-5.6-luna","input":[],"model":"gpt-5.6-sol"}');
  assert.equal(response.status, 529);
  assert.match((await response.json()).error.message, /luna/);
  assert.equal(upstream.calls, 0, 'nothing reached chatgpt.com');

  const row = await waitFor(() => metrics.rows[0]);
  assert.equal(row.outcome, 'model_restricted');
  assert.equal(row.model, 'gpt-5.6-sol', 'recorded as the model that would have run');
});

test('a guard refusal lets the CLI finish its upload, so the 529 is read instead of a reset', async (t) => {
  const metrics = sink();
  const { proxyUrl, upstream } = await guardedHarness(t, { metrics });
  const body = JSON.stringify({
    model: 'gpt-5.6-sol',
    input: [{ role: 'user', content: 'c'.repeat(1024 * 1024) }],
  });

  const result = await uploadThenRead(proxyUrl, '/codex-api/responses', {
    'x-api-key': DEVICE_TOKEN,
    'content-type': 'application/json',
  }, body);

  assert.equal(result.closedEarly, false, `the gateway waited for the whole body (error: ${result.error})`);
  assert.equal(result.status, 529);
  assert.match(JSON.parse(result.body).error.message, /luna/);
  assert.equal(upstream.calls, 0, 'nothing reached chatgpt.com');
  const row = await waitFor(() => metrics.rows[0]);
  assert.equal(row.outcome, 'model_restricted');
});

test('syntax only a laxer parser accepts is refused rather than trusted', async (t) => {
  const { proxyUrl, upstream } = await guardedHarness(t);
  // Python's json accepts NaN; this scanner does not, and must not wave through
  // whatever follows a construct it cannot read.
  const response = await post(proxyUrl, '{"model":"gpt-5.6-luna","x":NaN,"model":"gpt-5.6-sol"}');
  assert.equal(response.status, 529);
  await response.json();
  assert.equal(upstream.calls, 0);
});

test('a second model key in a later chunk stops the upload before it completes', async (t) => {
  const metrics = sink();
  const { proxyUrl, upstream } = await guardedHarness(t, { metrics });

  const response = await postInChunks(proxyUrl, [
    `{"model":"gpt-5.6-luna","input":[{"type":"message","role":"user","content":[{"type":"input_text","text":"${'x'.repeat(2_000)}"}]}]`,
    ',"model":"gpt-5.6-sol"',
    '}',
  ]);

  assert.equal(response.status, 529);
  assert.match(response.body, /luna/);
  // The upstream may have seen the head, but it must never have held a body it
  // could run: an incomplete body is the whole point of withholding the chunk.
  await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(upstream.completeBodies, [], 'the upstream never received a complete body');

  const row = await waitFor(() => metrics.rows[0]);
  assert.equal(row.outcome, 'model_restricted');
  assert.equal(row.statusCode, 529);
  assert.equal(row.model, 'gpt-5.6-sol');
});

test('an honest multi-chunk luna upload still goes through byte for byte', async (t) => {
  const { proxyUrl, upstream } = await guardedHarness(t);
  const parts = [
    '{"model":"gpt-5.6-luna","stream":true,',
    `"input":[{"type":"message","role":"user","content":[{"type":"input_text","text":"${'y'.repeat(3_000)}"}]}]`,
    ',"store":false}',
  ];

  const response = await postInChunks(proxyUrl, parts);
  assert.equal(response.status, 200);
  assert.equal(response.body, TURN_SSE);
  assert.deepEqual(upstream.completeBodies, [parts.join('')]);
});

test('an account above its threshold is not held to any of this', async (t) => {
  // The body checks cost a scan of every byte, so they are only paid where the
  // guard is actually biting. A healthy account's body is forwarded untouched.
  const home = await credentialHome(t);
  const seen = {};
  const { proxyUrl } = await startHarness(t, {
    store: storeFixture(guardedAccount(home)),
    upstreamHandler: sseUpstream(),
    quotaSignal: new CodexQuotaSignal(),
    usageSnapshotFor: weeklySnapshot(60),
    seen,
  });
  const sent = '{"model":"gpt-5.6-luna","input":[],"model":"gpt-5.6-sol"}';
  const response = await post(proxyUrl, sent);
  assert.equal(response.status, 200);
  await response.text();
  await waitFor(() => seen.body);
  assert.equal(seen.body, sent);
});

// Each of these slips past every check except the one it names. In the head
// both are also caught by the last-model check, which is why they are sent in
// a later chunk: that is the only place the named check stands alone.

test('a later `"model": null` is caught by the key count alone', async (t) => {
  const { proxyUrl, upstream } = await guardedHarness(t);
  // The last model read is null, which is not a model the guard can refuse by
  // name -- and a parser that keeps the last key hands the upstream a null
  // model, which it may well answer with its default.
  const response = await postInChunks(proxyUrl, [
    '{"model":"gpt-5.6-luna","input":[]',
    ',"model":null',
    '}',
  ]);
  assert.equal(response.status, 529);
  await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(upstream.completeBodies, []);
});

test('later syntax this parser cannot follow is refused, not forwarded', async (t) => {
  const { proxyUrl, upstream } = await guardedHarness(t);
  const response = await postInChunks(proxyUrl, [
    '{"model":"gpt-5.6-luna","x":',
    'NaN,"model":"gpt-5.6-sol"',
    '}',
  ]);
  assert.equal(response.status, 529);
  await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(upstream.completeBodies, []);
});

// --- Console-wide model block rules ---------------------------------------

const GPT56_RULE = {
  id: 'rule-gpt56',
  enabled: true,
  patterns: ['gpt-5.6*'],
  message_zh: '建议使用 GPT 6 下的模型，更便宜且性能更好。',
  message_en: 'Use a GPT 6 model instead: cheaper and better.',
};

function blockingStore(account, rules = [GPT56_RULE]) {
  return { ...storeFixture(account), modelBlockRules: () => normalizeModelBlockRules(rules) };
}

function blockHarness(t, { metrics = null, account = null, rules, ...extra } = {}) {
  return (async () => {
    const home = await credentialHome(t);
    const upstream = { calls: 0, completeBodies: [] };
    const harness = await startHarness(t, {
      store: blockingStore(account ?? codexAccount(home), rules),
      upstreamHandler: (req, res) => {
        upstream.calls += 1;
        const chunks = [];
        req.on('data', (chunk) => chunks.push(chunk));
        req.on('end', () => {
          const raw = Buffer.concat(chunks);
          const body = req.headers['content-encoding'] === 'zstd' ? zstdDecompressSync(raw) : raw;
          upstream.completeBodies.push(body.toString('utf8'));
          res.writeHead(200, { 'content-type': 'text/event-stream' });
          res.end(TURN_SSE);
        });
      },
      requestMetrics: metrics,
      ...extra,
    });
    return { ...harness, upstream, home };
  })();
}

test('a blocked model is refused with the rule\'s own message, before anything is spent', async (t) => {
  const metrics = sink();
  const { proxyUrl, upstream } = await blockHarness(t, { metrics });

  const response = await post(proxyUrl, JSON.stringify({ model: 'gpt-5.6-sol', input: [] }));
  assert.equal(response.status, 529);
  const body = await response.json();
  assert.equal(body.error.type, 'overloaded_error');
  assert.match(body.error.message, /建议使用 GPT 6 下的模型/, 'the Chinese message is shown');
  assert.match(body.error.message, /Use a GPT 6 model instead/, 'and the English one');
  assert.match(body.error.message, /gpt-5\.6-sol/, 'naming the model that was refused');
  assert.equal(upstream.calls, 0, 'a refused request never reaches chatgpt.com');

  const row = await waitFor(() => metrics.rows[0]);
  assert.equal(row.outcome, 'model_blocked');
  assert.equal(row.statusCode, 529);
  assert.equal(row.model, 'gpt-5.6-sol');
});

test('a model no rule names goes through byte for byte while rules are on', async (t) => {
  const { proxyUrl, upstream } = await blockHarness(t);
  const parts = [
    '{"model":"gpt-6-sol","stream":true,',
    `"input":[{"type":"message","role":"user","content":[{"type":"input_text","text":"${'y'.repeat(3_000)}"}]}]`,
    ',"store":false}',
  ];

  const response = await postInChunks(proxyUrl, parts);
  assert.equal(response.status, 200);
  assert.equal(response.body, TURN_SSE);
  assert.deepEqual(upstream.completeBodies, [parts.join('')]);
});

test('a rule that is switched off blocks nothing', async (t) => {
  const { proxyUrl, upstream } = await blockHarness(t, { rules: [{ ...GPT56_RULE, enabled: false }] });
  const response = await post(proxyUrl, JSON.stringify({ model: 'gpt-5.6-sol', input: [] }));
  assert.equal(response.status, 200);
  await response.text();
  assert.equal(upstream.calls, 1);
});

test('the model catalog is not gated by block rules', async (t) => {
  const { proxyUrl } = await blockHarness(t);
  const response = await getModels(proxyUrl);
  assert.notEqual(response.status, 529);
  await response.text();
});

test('a blocked model named a second time later in the body is still stopped', async (t) => {
  const metrics = sink();
  const { proxyUrl, upstream } = await blockHarness(t, { metrics });

  const response = await postInChunks(proxyUrl, [
    `{"model":"gpt-6-sol","input":[{"type":"message","role":"user","content":[{"type":"input_text","text":"${'x'.repeat(2_000)}"}]}]`,
    ',"model":"gpt-5.6-sol"',
    '}',
  ]);

  assert.equal(response.status, 529);
  await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(upstream.completeBodies, [], 'the upstream never received a complete body');
  const row = await waitFor(() => metrics.rows[0]);
  assert.equal(row.outcome, 'model_blocked');
  assert.equal(row.model, 'gpt-5.6-sol');
});

test('a blocked model that only turns up past the head is stopped by the tail', async (t) => {
  const metrics = sink();
  const { proxyUrl, upstream } = await blockHarness(t, { metrics });
  // Over the 64 KiB head the gate reads before ruling, with the model after it.
  const filler = 'z'.repeat(70 * 1024);

  const response = await postInChunks(proxyUrl, [
    `{"input":[{"type":"message","role":"user","content":[{"type":"input_text","text":"${filler}"}]}]`,
    ',"model":"gpt-5.6-terra"',
    '}',
  ]);

  assert.equal(response.status, 529);
  assert.match(response.body, /GPT 6/);
  await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(upstream.completeBodies, []);
  const row = await waitFor(() => metrics.rows[0]);
  assert.equal(row.outcome, 'model_blocked');
  assert.equal(row.model, 'gpt-5.6-terra');
});

test('a biting low-quota guard and a block rule each give their own refusal', async (t) => {
  const home = await credentialHome(t);
  const metrics = sink();
  const { proxyUrl, upstream } = await blockHarness(t, {
    metrics,
    account: guardedAccount(home),
    quotaSignal: new CodexQuotaSignal(),
    usageSnapshotFor: weeklySnapshot(3),
  });

  // Blocked outright and outside the guard: the rule says what to use instead,
  // which is the useful answer whatever the quota does next.
  const blocked = await post(proxyUrl, JSON.stringify({ model: 'gpt-5.6-sol', input: [] }));
  // 529, not 403: a model refusal must not read as the device being refused.
  assert.equal(blocked.status, 529);
  const blockedError = (await blocked.json()).error;
  assert.match(blockedError.message, /GPT 6/);
  assert.equal(blockedError.type, 'overloaded_error');
  assert.equal(blockedError.code, 'model_blocked');
  // Not blocked, but outside the guard: the guard's refusal.
  const guarded = await post(proxyUrl, JSON.stringify({ model: 'gpt-6-sol', input: [] }));
  assert.equal(guarded.status, 529);
  const guardedError = (await guarded.json()).error;
  assert.match(guardedError.message, /3%/);
  assert.equal(guardedError.type, 'overloaded_error');
  assert.equal(guardedError.code, 'model_restricted');
  // Neither: through.
  const allowed = await post(proxyUrl, JSON.stringify({ model: 'gpt-6-luna', input: [] }));
  assert.equal(allowed.status, 200);
  await allowed.text();
  assert.equal(upstream.calls, 1);

  await waitFor(() => metrics.rows.length >= 3 && metrics.rows);
  assert.deepEqual(metrics.rows.slice(0, 2).map((row) => row.outcome), ['model_blocked', 'model_restricted']);
});

test('one device is not capped at eight in-flight requests by default', async (t) => {
  // Its own device, so the per-device request budget other tests in this file
  // draw on cannot make this one flaky.
  const device = { ...DEVICE, id: 'device-codex-fanout' };
  const account = codexAccount(await credentialHome(t));
  const store = {
    ...storeFixture(account),
    deviceByToken(token) { return token === DEVICE_TOKEN ? device : null; },
    resolveDeviceAccount() { return { device, account, effective_account_id: account.id }; },
  };
  const parallel = 16;
  let arrived = 0;
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const { proxyUrl } = await startHarness(t, {
    store,
    upstreamHandler: (req, res) => {
      arrived += 1;
      // Hold every response open until all of them are in flight at once.
      held.then(() => sseUpstream()(req, res));
    },
  });

  assert.equal(DEVICE_CONCURRENCY_LIMIT, Number.POSITIVE_INFINITY, 'no cap unless one is configured');
  const pending = Array.from({ length: parallel }, () => post(proxyUrl, '{}'));
  await waitFor(() => arrived === parallel);
  assert.equal(deviceConcurrency.get(device.id), parallel, 'every request holds a slot at the same time');
  release();
  const responses = await Promise.all(pending);
  for (const response of responses) {
    assert.equal(response.status, 200);
    await response.text();
  }
  await waitFor(() => !deviceConcurrency.has(device.id));
});

test('the concurrency cap is off unless a positive integer is configured', async () => {
  for (const value of [undefined, '', '  ', '0', '-3', '2.5', 'eight', '1e3', '99999999999999999999']) {
    assert.equal(parseDeviceConcurrencyLimit(value), Number.POSITIVE_INFINITY, `value ${value}`);
  }
  assert.equal(parseDeviceConcurrencyLimit('8'), 8);
  assert.equal(parseDeviceConcurrencyLimit(' 32 '), 32);

  // And the environment variable is what the proxies actually read.
  const { execFile } = await import('node:child_process');
  const read = (env) => new Promise((resolve, reject) => {
    execFile(process.execPath, ['--no-warnings', '--input-type=module', '-e',
      "const m = await import('./lib/proxy.js'); process.stdout.write(String(m.DEVICE_CONCURRENCY_LIMIT));"],
    { cwd: new URL('..', import.meta.url), env: { ...process.env, ...env } },
    (error, stdout) => (error ? reject(error) : resolve(stdout)));
  });
  assert.equal(await read({ CREDENTIAL_CONSOLE_DEVICE_CONCURRENCY_LIMIT: '12' }), '12');
  assert.equal(await read({ CREDENTIAL_CONSOLE_DEVICE_CONCURRENCY_LIMIT: '' }), 'Infinity');
});

test('one device is not capped at 120 requests a minute by default', async (t) => {
  // Its own device, so no other test's traffic is counted against it.
  const device = { ...DEVICE, id: 'device-codex-request-budget' };
  const account = codexAccount(await credentialHome(t));
  const store = {
    ...storeFixture(account),
    deviceByToken(token) { return token === DEVICE_TOKEN ? device : null; },
    resolveDeviceAccount() { return { device, account, effective_account_id: account.id }; },
  };
  const { proxyUrl } = await startHarness(t, { store, upstreamHandler: sseUpstream() });

  assert.equal(DEVICE_REQUEST_LIMIT.max, Number.POSITIVE_INFINITY, 'no budget unless one is configured');
  // Well past the old 120, inside one window, in batches so the test is quick.
  const total = 150;
  const statuses = [];
  for (let sent = 0; sent < total; sent += 25) {
    const batch = await Promise.all(Array.from({ length: 25 }, () => post(proxyUrl, '{}')));
    for (const response of batch) {
      statuses.push(response.status);
      await response.text();
    }
  }
  assert.equal(statuses.length, total);
  assert.deepEqual([...new Set(statuses)], [200], 'every request reached upstream; none was refused locally');
  assert.equal(deviceRequests.has(device.id), false, 'an uncapped budget keeps no per-device bookkeeping');
});

test('a finite budget is still enforced, and the request cap is off unless configured', async () => {
  // The same limiter guards failed authentication by source IP; that stays on.
  const bucket = new Map();
  const limit = { windowMs: 60_000, max: 3 };
  const verdicts = Array.from({ length: 5 }, () => rateLimited(bucket, 'key', limit));
  assert.deepEqual(verdicts, [false, false, false, true, true]);
  assert.equal(rateLimited(new Map(), 'key', { windowMs: 60_000, max: Number.POSITIVE_INFINITY }), false);

  for (const value of [undefined, '', '0', '-1', '1.5', 'many']) {
    assert.equal(parseDeviceRequestLimit(value), Number.POSITIVE_INFINITY, `value ${value}`);
  }
  assert.equal(parseDeviceRequestLimit('120'), 120);

  const { execFile } = await import('node:child_process');
  const read = (env) => new Promise((resolve, reject) => {
    execFile(process.execPath, ['--no-warnings', '--input-type=module', '-e',
      "const m = await import('./lib/proxy.js'); process.stdout.write(String(m.DEVICE_REQUEST_LIMIT.max));"],
    { cwd: new URL('..', import.meta.url), env: { ...process.env, ...env } },
    (error, stdout) => (error ? reject(error) : resolve(stdout)));
  });
  assert.equal(await read({ CREDENTIAL_CONSOLE_DEVICE_REQUEST_LIMIT_PER_MINUTE: '120' }), '120');
  assert.equal(await read({ CREDENTIAL_CONSOLE_DEVICE_REQUEST_LIMIT_PER_MINUTE: '' }), 'Infinity');
});

// --- the credit guard ------------------------------------------------------
//
// Past the included quota, chatgpt.com keeps answering and debits credits;
// nothing in the request opts in or out. So the only proof that matters is
// whether the request reached the upstream at all.

function creditGuardedAccount(home, { enabled = true } = {}) {
  return codexAccount(home, { codex_credit_guard: { enabled } });
}

function exhaustedSnapshot({ resetsAt = futureIso(3_600_000) } = {}) {
  return () => ({
    provider: 'codex',
    status: 'available',
    fetched_at: new Date().toISOString(),
    windows: [{
      kind: 'weekly',
      position: 'primary',
      used_percent: 100,
      remaining_percent: 0,
      resets_at: resetsAt,
      duration_seconds: 7 * 24 * 60 * 60,
    }],
  });
}

test('with the credit guard on, a used-up account is refused before anything is spent', async (t) => {
  const home = await credentialHome(t);
  const metrics = sink();
  let upstreamCalls = 0;
  const resetsAt = futureIso(3_600_000);
  const { proxyUrl } = await startHarness(t, {
    store: storeFixture(creditGuardedAccount(home)),
    upstreamHandler: (req, res) => { upstreamCalls += 1; res.writeHead(200); res.end(TURN_SSE); },
    requestMetrics: metrics,
    quotaSignal: new CodexQuotaSignal(),
    usageSnapshotFor: exhaustedSnapshot({ resetsAt }),
  });

  const response = await post(proxyUrl, JSON.stringify({ model: 'gpt-6-luna', stream: true, input: [] }));

  assert.equal(response.status, 429);
  const body = await response.json();
  assert.equal(body.error.type, 'usage_limit_reached', 'the CLI shows its own usage-limit message for this type');
  assert.equal(body.error.resets_at, Math.floor(Date.parse(resetsAt) / 1000));
  assert.equal(upstreamCalls, 0, 'a refused request never reaches chatgpt.com, so no credit is spent');
  const row = await waitFor(() => metrics.rows[0]);
  assert.equal(row.outcome, 'credits_blocked');
  assert.equal(row.statusCode, 429);
});

test('with the credit guard on, an account with quota left is forwarded byte for byte', async (t) => {
  const home = await credentialHome(t);
  const seen = {};
  const { proxyUrl } = await startHarness(t, {
    store: storeFixture(creditGuardedAccount(home)),
    upstreamHandler: sseUpstream(),
    quotaSignal: new CodexQuotaSignal(),
    usageSnapshotFor: weeklySnapshot(1),
    seen,
  });
  const sent = JSON.stringify({ model: 'gpt-6-sol', stream: true, input: [] });
  const response = await post(proxyUrl, sent);
  assert.equal(response.status, 200);
  await response.text();
  await waitFor(() => seen.body);
  assert.equal(seen.body, sent);
});

test('with the credit guard off, a used-up account still goes through as before', async (t) => {
  const home = await credentialHome(t);
  const { proxyUrl } = await startHarness(t, {
    store: storeFixture(creditGuardedAccount(home, { enabled: false })),
    upstreamHandler: sseUpstream(),
    quotaSignal: new CodexQuotaSignal(),
    usageSnapshotFor: exhaustedSnapshot(),
  });
  const response = await post(proxyUrl, JSON.stringify({ model: 'gpt-6-luna', stream: true, input: [] }));
  assert.equal(response.status, 200, 'off is the default, and off changes nothing');
  await response.text();
});

test('a window past its reset time no longer blocks, before the next poll says so', async (t) => {
  const home = await credentialHome(t);
  const { proxyUrl } = await startHarness(t, {
    store: storeFixture(creditGuardedAccount(home)),
    upstreamHandler: sseUpstream(),
    quotaSignal: new CodexQuotaSignal(),
    usageSnapshotFor: exhaustedSnapshot({ resetsAt: new Date(Date.now() - 1_000).toISOString() }),
  });
  const response = await post(proxyUrl, JSON.stringify({ model: 'gpt-6-luna', stream: true, input: [] }));
  assert.equal(response.status, 200);
  await response.text();
});

test('a response reporting the quota used up blocks the next request without waiting for the poll', async (t) => {
  const home = await credentialHome(t);
  const quotaSignal = new CodexQuotaSignal();
  let upstreamCalls = 0;
  const { proxyUrl } = await startHarness(t, {
    store: storeFixture(creditGuardedAccount(home)),
    upstreamHandler: (req, res) => {
      upstreamCalls += 1;
      res.writeHead(200, { 'content-type': 'text/event-stream', 'x-codex-primary-used-percent': '100' });
      res.end(TURN_SSE);
    },
    quotaSignal,
    // The poll is an hour old and still thinks a tenth of the week is left.
    usageSnapshotFor: () => ({
      provider: 'codex',
      status: 'available',
      fetched_at: new Date(Date.now() - 3_600_000).toISOString(),
      windows: [{
        kind: 'weekly',
        position: 'primary',
        used_percent: 90,
        remaining_percent: 10,
        resets_at: futureIso(),
        duration_seconds: 7 * 24 * 60 * 60,
      }],
    }),
  });

  const first = await post(proxyUrl, JSON.stringify({ model: 'gpt-6-luna', stream: true, input: [] }));
  assert.equal(first.status, 200);
  await first.text();
  await waitFor(() => quotaSignal.observationFor(DEVICE.account_id));

  const second = await post(proxyUrl, JSON.stringify({ model: 'gpt-6-luna', stream: true, input: [] }));
  assert.equal(second.status, 429);
  await second.text();
  assert.equal(upstreamCalls, 1);
});

test('the credit guard leaves the model catalog alone', async (t) => {
  const home = await credentialHome(t);
  const { proxyUrl } = await startHarness(t, {
    store: storeFixture(creditGuardedAccount(home)),
    upstreamHandler: (req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"models":[]}');
    },
    quotaSignal: new CodexQuotaSignal(),
    usageSnapshotFor: exhaustedSnapshot(),
  });
  const response = await getModels(proxyUrl);
  assert.equal(response.status, 200, 'listing models costs nothing');
  await response.text();
});


// --- request compression ---------------------------------------------------

test('an inference body reaches chatgpt.com zstd-compressed and decodes to exactly what was sent', async (t) => {
  const home = await credentialHome(t);
  const seen = {};
  const { proxyUrl } = await startHarness(t, {
    store: storeFixture(codexAccount(home)),
    upstreamHandler: sseUpstream(),
    seen,
  });
  const sent = JSON.stringify({
    model: 'gpt-6-luna',
    stream: true,
    input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'context '.repeat(20_000) }] }],
  });
  const response = await post(proxyUrl, sent);
  assert.equal(response.status, 200);
  await response.text();
  await waitFor(() => seen.body);
  assert.equal(seen.encoding, 'zstd');
  assert.equal(seen.headers['content-length'], undefined, 'the client\'s length no longer describes the body');
  assert.ok(seen.rawBody.length * 10 < Buffer.byteLength(sent), 'a repetitive context shrinks many times over');
  assert.equal(seen.body, sent);
});

test('the model catalog request is not touched by compression', async (t) => {
  const home = await credentialHome(t);
  const seen = {};
  const { proxyUrl } = await startHarness(t, {
    store: storeFixture(codexAccount(home)),
    upstreamHandler: (req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"models":[]}'); },
    seen,
  });
  const response = await getModels(proxyUrl);
  assert.equal(response.status, 200);
  await response.text();
  assert.equal(seen.headers['content-encoding'], undefined);
});
