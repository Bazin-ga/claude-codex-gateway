#!/usr/bin/env node
import { APP_ASSET_SHA256, APP_ASSET_SOURCE, APP_ASSET_URL } from './lib/app-asset.js';
import { EXPIRING_QUOTA_EXPLAINER, explainerForPath, sendExplainer } from './lib/explainer-video.js';
import http from 'node:http';
import https from 'node:https';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve as resolvePath } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomToken } from './lib/security.js';
import {
  baseHeaders,
  compressFor,
  negotiateEncoding,
  parseCookies,
  readForm,
  redirect,
  sendHtml as sendHtmlBase,
  sendJson,
  sendText,
  readBody,
} from './lib/http.js';
import { ADMIN_REMEMBER_TTL_MS, CredentialStore, MACHINE_ID_PATTERN } from './lib/store.js';
import { accountUsableByDevice, isRestrictedAccount } from './lib/account-restriction.js';
import { acquireHomeLock } from './lib/home-lock.js';
import { AUTH_FAILURE_LIMIT, authFailures, handleClaudeProxy, rateLimited, sourceIp } from './lib/proxy.js';
import { deviceToken } from './lib/device-auth.js';
import { GUEST_DEFAULT_MODELS, GUEST_INFO_PATHS, guestKeyInfo, guestModelList } from './lib/guest-info.js';
import { CODEX_PROXY_PREFIX, handleCodexProxy } from './lib/codex-proxy.js';
import { codexQuotaSignal } from './lib/codex-quota-signal.js';
import { claudeQuotaSignal } from './lib/claude-quota-signal.js';
import { normalizeClaudeReserve, reserveRestricts } from './lib/claude-reserve.js';
import { applyFailoverEdit, quotaExhaustion, recheckExhaustedAccounts } from './lib/account-failover.js';
import { isCodexApiKeyAccount, parseApiKeyModels } from './lib/codex-api-key.js';
import { GUEST_PROVIDERS, parseUsdAmount } from './lib/guest-keys.js';
import { createPublicGuestHandler, isPublicEntrance, publicGuestSettings } from './lib/public-guest.js';
import { OPENAI_LONG_CONTEXT_ABOVE, summarizeApiSpend } from './lib/openai-api-pricing.js';
import { BEDROCK_PROXY_PREFIX, handleBedrockProxy } from './lib/bedrock-proxy.js';
import { GEMINI_PROXY_PREFIX, GeminiModelCache, handleGeminiProxy } from './lib/gemini-proxy.js';
import { createGeminiBridge } from './lib/gemini-anthropic.js';
import { GeminiGuard } from './lib/gemini-guard.js';
import {
  GEMINI_UPSTREAM_BASE_URL,
  GeminiTokenCache,
  completeGeminiAuthorization as exchangeGeminiAuthorization,
  createGeminiAuthorizationRequest,
  discoverGeminiProject,
  fetchGeminiUserEmail,
} from './lib/gemini-oauth.js';
import { readPublishedCodexCredential } from './lib/codex-proxy.js';
import { isCodexGatewayAccount } from './lib/codex-api-key.js';
import { RELAY_PROXY_PREFIX, RelayCatalog } from './lib/relay.js';
import {
  RELAY_STAT_DEFAULT_WINDOW,
  createRelayStatsCache,
  relayPricer,
  summarizeRelayDaily,
  summarizeRelaySources,
  summarizeRelaySpend,
} from './lib/relay-stats.js';
import { createRelay, parseRelayRoutes } from './lib/relay-proxy.js';
import { parseRelayBalanceInput } from './lib/relay-chain.js';
import { handleMachineControl, MACHINE_CONTROL_PREFIX } from './lib/machine-control.js';
import { MetricsStore } from './lib/metrics.js';
import { queryMetricsDataset } from './lib/metrics-page-query.js';
import { MetricsQueryService } from './lib/metrics-query-service.js';
import { CLIENT_CONFIG_VERSION } from './lib/client-config-version.js';
import { buildOnboardingGuideUrl, buildOnboardingMarkdown } from './lib/onboarding.js';
import { UsageMonitor, fetchCodexUsage, freshestGeminiUsage } from './lib/usage.js';
import { modelBlockRuleFor } from './lib/model-block-rules.js';
import { codexModelRuleFor, codexPlanOf } from './lib/codex-model-policy.js';
import {
  CODEX_RESET_QUOTA_CEILING,
  CodexResetError,
  codexResetEligibility,
  consumeCodexResetCredit,
  listCodexResetCredits,
  usableResetCredit,
} from './lib/codex-reset.js';
import {
  ClaudeFableResetError,
  claimFableReset,
  fableResetEligibility,
  fetchClaudeOrganizationUuid,
  fetchFableResetStatus,
} from './lib/claude-fable-reset.js';
import { safeTimestamp } from './lib/credential-alerts.js';
import { externalAccountStatus } from './lib/external-account-status.js';
import { buildMetricsChartPayload } from './lib/metrics-chart-data.js';
import {
  createClaudeAuthorizationRequest,
  exchangeClaudeAuthorization,
  parseClaudeAuthorizationCode,
} from './lib/claude-oauth.js';
import {
  buildCodexAuthJson,
  codexIdentityFrom,
  completeCodexAuthorization as exchangeCodexAuthorization,
  createCodexAuthorizationRequest,
  parseCodexAuthorizationRedirect,
  parseCodexAuthJson,
} from './lib/codex-oauth.js';
import { assertCodexSeedHomeWritable, seedCodexCredentialHome } from './lib/codex-seed.js';
import {
  CodexManagedDomainRefresher,
  codexSeedHomeForAccount,
  validateManagedCodexRoot,
} from './lib/codex-managed-domains.js';
import {
  claudeAuthorizationView,
  adminView,
  adminLoginView,
  accountRestrictionView,
  dashboardView,
  docsView,
  bedrockDeviceConfiguredView,
  codexDeviceConfiguredView,
  geminiDeviceConfiguredView,
  geminiAuthorizationView,
  deviceConfiguredView,
  enrollmentCreatedView,
  enrollmentView,
  messageView,
  accountDeleteView,
  relayView,
  guestsView,
  guestKeyCreatedView,
  withRelayTab,
  withViewerChrome,
  codexAuthorizationView,
  codexCredentialView,
  metricsView,
  conversationsView,
  conversationDetailView,
  conversationSessionsView,
  conversationSessionDetailView,
  conversationRoundDetailView,
} from './lib/views.js';

const HOME = process.env.CREDENTIAL_CONSOLE_HOME ?? '/var/lib/credential-console';
const BIND = process.env.CREDENTIAL_CONSOLE_BIND ?? '127.0.0.1';
const PORT = Number(process.env.CREDENTIAL_CONSOLE_PORT ?? 9443);
const PUBLIC_BASE_URL = process.env.CREDENTIAL_CONSOLE_PUBLIC_URL ?? `https://127.0.0.1:${PORT}`;
const CLAUDE_GATEWAY_URL = process.env.CREDENTIAL_CONSOLE_CLAUDE_GATEWAY_URL;
const CODEX_GATEWAY_URL = process.env.CREDENTIAL_CONSOLE_CODEX_GATEWAY_URL;
const GEMINI_GATEWAY_URL = process.env.CREDENTIAL_CONSOLE_GEMINI_GATEWAY_URL;
const TLS_CERT = process.env.CREDENTIAL_CONSOLE_TLS_CERT;
const TLS_KEY = process.env.CREDENTIAL_CONSOLE_TLS_KEY;
const COOKIE_SECURE = process.env.CREDENTIAL_CONSOLE_COOKIE_SECURE !== '0';
// Fail closed: an unconfigured deployment refuses unidentified requests rather than
// handing credential issuance to whoever can route to the listener. `open` is a
// deliberate choice, never a default.
const ADMIN_AUTH = process.env.CREDENTIAL_CONSOLE_ADMIN_AUTH ?? 'tailscale';
// Off unless a deployment explicitly turns it on, and off for any value other
// than exactly "1" so a typo fails closed rather than open. This is the whole
// difference between the two consoles: only one of them is supposed to know
// that a paste-a-key login path exists at all, and an empty registration form
// on the other one still announces the mechanism to everyone who can reach it.
const BEDROCK_ENABLED = process.env.CREDENTIAL_CONSOLE_BEDROCK_ENABLED === '1';
// Gemini rides Google AI Pro / Ultra through Antigravity's sign-in, and Google
// suspended both accounts tried that way (2026-12-01, 2026-12-08). Off unless
// the environment opts in: pages hide it and every Gemini route refuses.
const GEMINI_ENABLED = process.env.CREDENTIAL_CONSOLE_GEMINI_ENABLED === '1';
// The same rule for registering a Codex account with an OpenAI API key: only the
// console that pays for one shows the field or accepts it.
const CODEX_API_KEY_ENABLED = process.env.CREDENTIAL_CONSOLE_CODEX_API_KEY_ENABLED === '1';
// Which model families an API-key account may be spent on while its guard is on
// (comma-separated substrings, e.g. "luna,terra"). Unset means Luna only.
const CODEX_API_KEY_MODELS = parseApiKeyModels(process.env.CREDENTIAL_CONSOLE_CODEX_API_KEY_MODELS);
// And for third-party models: the tab, the routes and the in-channel hand-off
// exist only where this is exactly "1".
const RELAY_ENABLED = process.env.CREDENTIAL_CONSOLE_RELAY_ENABLED === '1';
// Fixed `model=url` routes beside the platform (e.g. a self-hosted model only this host
// can reach), or `model=other-model` to send that model's turns on as another one
// (e.g. onto the platform). Only read where the relay is on; unset means none.
const RELAY_ROUTES = parseRelayRoutes(process.env.CREDENTIAL_CONSOLE_RELAY_ROUTES);
// And for Claude Code's own WebSearch: the Claude installer leaves Claude Code
// out of its gateway mode, where WebSearch is switched off, only here.
const CLAUDE_WEB_SEARCH_ENABLED = process.env.CREDENTIAL_CONSOLE_CLAUDE_WEB_SEARCH_ENABLED === '1';
// CREDENTIAL_CONSOLE_CODEX_ENDPOINT, _CODEX_CERT_PIN and _CODEX_ENROLLMENT_KEY_FILE
// are no longer read. They configured the console's side of dispenser
// enrollment, which is retired (see the /codex/self-service route); leaving
// them set in a unit file is harmless.
// Setting this elevates the console from read-only importer to writer of that
// codex-credential home. See README "Codex account authorization".
const CODEX_SEED_HOME = process.env.CREDENTIAL_CONSOLE_CODEX_SEED_HOME;
// New web-authorized accounts receive one isolated home below this root. An
// existing binding never moves and stays read-only unless an explicit writer
// mode covers that exact path.
const CODEX_MANAGED_ROOT = process.env.CREDENTIAL_CONSOLE_CODEX_MANAGED_ROOT;
const CODEX_MANAGED_REFRESH_INTERVAL_MS = Number(
  process.env.CREDENTIAL_CONSOLE_CODEX_MANAGED_REFRESH_INTERVAL_SECONDS ?? 6 * 60 * 60,
) * 1_000;
const USAGE_REFRESH_INTERVAL_MS = Number(
  process.env.CREDENTIAL_CONSOLE_USAGE_REFRESH_INTERVAL_MS ?? 60 * 60_000,
);
const CLAUDE_USAGE_REFRESH_INTERVAL_MS = process.env.CREDENTIAL_CONSOLE_CLAUDE_USAGE_REFRESH_INTERVAL_MS === undefined
  ? null
  : Number(process.env.CREDENTIAL_CONSOLE_CLAUDE_USAGE_REFRESH_INTERVAL_MS);
const SESSION_TTL_MS = 12 * 60 * 60_000;
// Password mode: the cookie that keeps an administrator's browser signed in.
const ADMIN_REMEMBER_COOKIE = 'credential_console_admin';
// Open mode mints a session for any visitor, so the map needs a ceiling that does
// not depend on someone authenticating first. The main isolate is capped at 96
// MB of old-space; an unbounded map is an OOM plus a restart loop.
const MAX_SESSIONS = 4_096;
// Administrator sign-in attempts (password mode), per tailnet identity: a few
// typos are fine, a guessing loop is not.
const ADMIN_LOGIN_FAILURE_LIMIT = 5;
const ADMIN_LOGIN_FAILURE_WINDOW_MS = 15 * 60_000;
const HOUR_MS = 60 * 60_000;
// Matches the hourly bucket ceiling in metrics-chart-data.js. A wider window does
// not draw more of the range, it draws the same chart with holes in it.
const METRICS_MAX_WINDOW_HOURS = 720;
// The chart bundle loads after the HTML. Five seconds regularly expired before
// a remote browser could ask for chart-data, especially after a cold read, and
// forced the same aggregates to run twice. One minute still keeps an
// operational dashboard fresh while spanning the complete page-load handshake.
const METRICS_PAGE_CACHE_TTL_MS = 60_000;
const MAX_METRICS_PAGE_CACHE_ENTRIES = 8;
const MAX_METRICS_PAGE_CACHE_BYTES = 12 * 1024 * 1024;
const METRICS_CHART_RATE_WINDOW_MS = 60_000;
const METRICS_CHART_RATE_LIMIT = 120;
const MAX_METRICS_CHART_RATE_KEYS = 1_024;
const COMPLETED_DRAFTS = new Set([
  'claude-self-service',
  'codex-self-service',
  'register-claude-account',
  'register-codex-account',
  'register-gemini-account',
]);
const DEVICE_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const BOUNDED_CONVERSATION_SEARCH_ERRORS = new Set([
  'search_query_too_short',
  'search_query_requires_indexed_terms',
]);
const CONVERSATION_PERIODS = new Set(['24', '168', '720', 'all']);
const CONVERSATION_LIMITS = new Set([25, 50]);
const CONVERSATION_RESPONSE_STATES = new Set([
  'complete',
  'incomplete',
  'truncated',
  'unavailable',
]);
const CONVERSATION_ROUND_RESPONSE_STATES = new Set([
  'pending',
  'complete',
  'failed',
  'unavailable',
]);
const CONVERSATION_QUERY_MAX_BYTES = 256;
const CONVERSATION_MEMBER_MAX_BYTES = 160;
// Password mode: the account authorization pages a member may open (for rows
// they registered; see allowAuthorization).
const MEMBER_ACCOUNT_GET_ROUTES = [
  '/accounts/:id/claude-authorization',
  '/accounts/:id/codex-authorization',
  '/accounts/:id/gemini-authorization',
];
const MEMBER_ACCOUNT_POST_ROUTES = [
  '/accounts/:id/claude-authorization/start',
  '/accounts/:id/claude-authorization/complete',
  '/accounts/:id/codex-authorization/start',
  '/accounts/:id/codex-authorization/complete',
  '/accounts/:id/codex-authorization/paste',
  '/accounts/:id/gemini-authorization/start',
  '/accounts/:id/gemini-authorization/complete',
];
// A member may hold this many registered rows that are still waiting for
// authorization; enough to retry a typo, not enough to litter the account list.
const MEMBER_PENDING_ACCOUNT_LIMIT = 3;
const CONVERSATION_IDENTIFIER_MAX_BYTES = 128;
const CONVERSATION_MODEL_MAX_BYTES = 256;
export const SHUTDOWN_DEADLINE_MS = 1_000;
const CODEX_AGENT_ROOT = fileURLToPath(new URL('../codex-credential/client-agent/', import.meta.url));
/**
 * Compressed forms of the immutable metrics bundle, built on first use.
 *
 * Keyed by encoding and bounded by the number of encodings we negotiate (two),
 * so this is a couple of hundred kilobytes held for the process lifetime rather
 * than 15 ms of CPU burned per request.
 */
const appAssetVariants = new Map();

/** Compressed forms of the client script, built once per encoding. */
function appAssetVariant(encoding) {
  const key = encoding ?? 'identity';
  const cached = appAssetVariants.get(key);
  if (cached) return cached;
  const raw = Buffer.from(APP_ASSET_SOURCE, 'utf8');
  const body = encoding ? compressFor(encoding, raw) : raw;
  const variant = { body, encoding: body === raw ? null : encoding };
  appAssetVariants.set(key, variant);
  return variant;
}

const metricsAssetVariants = new WeakMap();

function metricsAssetVariant(asset, encoding) {
  let byEncoding = metricsAssetVariants.get(asset);
  if (!byEncoding) {
    byEncoding = new Map();
    metricsAssetVariants.set(asset, byEncoding);
  }
  const key = encoding ?? 'identity';
  const cached = byEncoding.get(key);
  if (cached) return cached;

  const raw = Buffer.from(asset.body, 'utf8');
  const body = encoding ? compressFor(encoding, raw) : raw;
  const variant = { body, encoding: body === raw ? null : encoding };
  byEncoding.set(key, variant);
  return variant;
}

const METRICS_ASSET_ROOT = fileURLToPath(new URL('./assets/', import.meta.url));
const METRICS_ASSET_MANIFEST = `${METRICS_ASSET_ROOT}metrics-echarts-manifest.json`;
export const CODEX_AGENT_ASSETS = new Map([
  ['pull.js', 'pull.js'],
  ['profiles.js', 'profiles.js'],
  ['codex-gateway.js', 'codex-gateway.js'],
  ['package.json', 'package.json'],
  ['lib/pinned-request.js', 'lib/pinned-request.js'],
  ['lib/profile-store.js', 'lib/profile-store.js'],
  ['install/install.sh', 'install/install.sh'],
  ['install/systemd/codex-credential.service', 'install/systemd/codex-credential.service'],
  ['install/systemd/codex-credential.timer', 'install/systemd/codex-credential.timer'],
  ['install/systemd/codex-credential-profiles.service', 'install/systemd/codex-credential-profiles.service'],
  ['install/systemd/codex-credential-profiles.timer', 'install/systemd/codex-credential-profiles.timer'],
  ['install/launchd/com.claude-codex-gateway.codex-credential.plist', 'install/launchd/com.claude-codex-gateway.codex-credential.plist'],
  ['install/launchd/com.claude-codex-gateway.codex-credential-profiles.plist', 'install/launchd/com.claude-codex-gateway.codex-credential-profiles.plist'],
  ['install/windows/install.ps1', 'install/windows/install.ps1'],
  ['install/windows/diagnose.ps1', 'install/windows/diagnose.ps1'],
  // install.sh execs both of these. Omitting them produced an installer that
  // completed "successfully" and left the machine unable to renew: with no
  // systemd user session it falls back to start-container-loop.sh, which was not
  // there, so nothing ever pulled again and the credential died days later —
  // exactly the silent, delayed, all-at-once failure this project exists to
  // prevent. `installer embeds every asset install.sh execs` pins the set.
  ['install/start-container-loop.sh', 'install/start-container-loop.sh'],
  ['install/diagnose.sh', 'install/diagnose.sh'],
]);

function log(event, detail = {}) {
  console.log(JSON.stringify({ at: new Date().toISOString(), event, ...detail }));
}

function tailnetIdentity(req) {
  const peer = req.socket.remoteAddress ?? 'unknown';
  const loopback = peer === '127.0.0.1' || peer === '::1' || peer === '::ffff:127.0.0.1';
  if (!loopback) return null;
  const login = req.headers['tailscale-user-login'];
  return typeof login === 'string' && login.trim() ? login.trim() : null;
}

// `datetime-local` submits "2026-08-25T14:00" with no zone. Read it as UTC so a
// shared link means the same window to whoever opens it, on both the metrics and
// the conversation pages.
function parseUtcBound(raw) {
  if (raw === null || raw === undefined || raw === '') return { value: null, invalid: false };
  const parsed = Date.parse(/[Zz]|[+-]\d{2}:?\d{2}$/.test(raw) ? raw : `${raw}Z`);
  if (!Number.isFinite(parsed)) return { value: null, invalid: true };
  return { value: parsed, invalid: false };
}

function routeMatch(path, pattern) {
  const actual = path.split('/').filter(Boolean);
  const expected = pattern.split('/').filter(Boolean);
  if (actual.length !== expected.length) return null;
  const params = {};
  for (let index = 0; index < expected.length; index += 1) {
    if (expected[index].startsWith(':')) params[expected[index].slice(1)] = actual[index];
    else if (expected[index] !== actual[index]) return null;
  }
  return params;
}

function expectsAsyncJson(req, operation) {
  const requested = req.headers['x-credential-console-async'];
  const accept = String(req.headers.accept ?? '').toLowerCase();
  return requested === operation && accept.split(',').some((entry) => (
    entry.trim().startsWith('application/json')
  ));
}

// Moved to lib/external-account-status.js so the Store's account-switch guard
// can read the same sanitized surface; re-exported here because this module
// has always been its public entry point.
export { externalAccountStatus };

async function loadMetricsAsset() {
  const manifest = JSON.parse(await readFile(METRICS_ASSET_MANIFEST, 'utf8'));
  if (manifest?.version !== 1
    || typeof manifest.file !== 'string'
    || !/^metrics-echarts\.[0-9a-f]{12}\.js$/.test(manifest.file)
    || manifest.url !== `/assets/${manifest.file}`
    || typeof manifest.sha256 !== 'string'
    || !/^[0-9a-f]{64}$/.test(manifest.sha256)
    || typeof manifest.integrity !== 'string'
    || !/^sha384-[A-Za-z0-9+/]+={0,2}$/.test(manifest.integrity)
    || !Number.isSafeInteger(manifest.bytes)
    || manifest.bytes < 1
    || manifest.bytes > 700 * 1024) {
    throw new Error('metrics asset manifest is invalid');
  }
  const body = await readFile(`${METRICS_ASSET_ROOT}${manifest.file}`);
  const sha256 = createHash('sha256').update(body).digest('hex');
  const integrity = `sha384-${createHash('sha384').update(body).digest('base64')}`;
  if (body.length !== manifest.bytes || sha256 !== manifest.sha256 || integrity !== manifest.integrity) {
    throw new Error('metrics asset digest does not match its manifest');
  }
  return { ...manifest, body };
}


/**
 * The Codex machines a dispenser knows about, read out of the credential home
 * this console imported.
 *
 * A Codex machine never talks to the console: it enrols against the dispenser and
 * pulls from it directly, so `clients.json` is the only place its existence is
 * recorded and this read is the only way the inventory can show it. Read-only and
 * best-effort, exactly like the expiry read beside it — the recommended systemd
 * hardening puts `clients/` out of the console's reach, and an inventory that
 * 500s because of that would be worse than one that says so.
 *
 * `token_sha256` is dropped here rather than at the view. It is a digest of a
 * live bearer token; nothing downstream needs it, and the surest way to keep it
 * out of a rendered page is for the page never to be handed it.
 *
 * A missing file is "no machine has enrolled yet", not a home this console could
 * not read. `clients/` is created by the first `/enroll` or `add-client.js`, and
 * a home the console seeded itself has only `secret/` and `public/` until then —
 * so reporting ENOENT as degradation put a permanent warning on every freshly
 * authorized Codex account and taught operators to ignore the banner that flags
 * a genuinely unreadable one. The sibling read in `externalAccountStatus` has
 * always treated it this way.
 *
 * @returns {Promise<{clients: object[], error: string|null}>}
 */
async function codexClientsFor(account) {
  try {
    const parsed = JSON.parse(
      await readFile(`${account.external.home}/clients/clients.json`, 'utf8'),
    );
    const clients = Array.isArray(parsed.clients) ? parsed.clients : [];
    return {
      error: null,
      clients: clients.map((client) => ({
        account_id: account.id,
        name: typeof client.name === 'string' ? client.name : '',
        // Validated on the way in, like every other handle: this file is written
        // by another process and a malformed value must not be rendered as if it
        // identified something.
        machine_id: typeof client.machine_id === 'string' && MACHINE_ID_PATTERN.test(client.machine_id)
          ? client.machine_id
          : null,
        revoked: Boolean(client.revoked),
        added_at: typeof client.added_at === 'string' ? client.added_at : null,
        revoked_at: typeof client.revoked_at === 'string' ? client.revoked_at : null,
        revoked_reason: typeof client.revoked_reason === 'string' ? client.revoked_reason : null,
      })),
    };
  } catch (error) {
    if (error.code === 'ENOENT') return { clients: [], error: null };
    return { clients: [], error: error.message };
  }
}

export async function createCredentialConsole(options = {}) {
  const store = options.store ?? await new CredentialStore(options.home ?? HOME).init();
  const metricsHome = options.home ?? store.home ?? HOME;
  let requestMetrics = null;
  let metricsInitFailed = false;
  if (Object.hasOwn(options, 'requestMetrics')) {
    requestMetrics = options.requestMetrics;
  } else {
    try {
      requestMetrics = await new MetricsStore({
        home: metricsHome,
        log,
      }).init();
    } catch (error) {
      metricsInitFailed = true;
      log('metrics_init_failed', {
        code: error?.code ?? error?.name ?? 'unknown',
      });
    }
  }
  let metricsQueryService = options.metricsQueryService ?? null;
  let metricsQueryWorkerInitError = null;
  // Gemini access tokens live an hour and are minted from the stored refresh
  // token on demand; the model list doubles as the account's quota reading.
  const geminiEnabled = options.geminiEnabled ?? GEMINI_ENABLED;
  const geminiFetch = options.geminiFetchImpl ?? fetch;
  const geminiUpstreamBaseUrl = options.geminiUpstreamBaseUrl ?? GEMINI_UPSTREAM_BASE_URL;
  const geminiTokens = options.geminiTokens ?? new GeminiTokenCache({ store, fetchImpl: geminiFetch });
  const geminiModels = new GeminiModelCache({ tokens: geminiTokens, fetchImpl: geminiFetch, baseUrl: geminiUpstreamBaseUrl });
  // `/model gemini-...` inside a Claude Code session: the Claude route hands
  // such a turn to this bridge, which answers it on a Gemini account.
  const geminiGuard = options.geminiGuard ?? new GeminiGuard();
  const geminiBridge = createGeminiBridge({
    // Off unless a caller asks (tests do); see gemini-anthropic.js.
    enabled: options.geminiClaudeCodeEnabled === true,
    store,
    tokens: geminiTokens,
    models: geminiModels,
    upstreamBaseUrl: geminiUpstreamBaseUrl,
    requestMetrics,
    fetchImpl: geminiFetch,
  });
  const usageMonitor = options.usageMonitor ?? await new UsageMonitor({
    store,
    // Switched off, a Gemini row is not read at all: no call reaches Google.
    geminiModels: geminiEnabled ? geminiModels : null,
    home: options.home ?? store.home ?? HOME,
    refreshIntervalMs: options.usageRefreshIntervalMs ?? USAGE_REFRESH_INTERVAL_MS,
    claudeRefreshIntervalMs: options.claudeUsageRefreshIntervalMs ?? CLAUDE_USAGE_REFRESH_INTERVAL_MS,
    fetchImpl: options.usageFetchImpl,
    log,
  }).init();
  // An account the upstream refused for quota is skipped until it resets. The
  // reset it announced is only an upper bound, so the refused accounts are
  // re-read from the free usage endpoint every few minutes, and one that has
  // come back early is used again without a member's request having to find out.
  let closing = false;
  let exhaustionRecheckPromise = null;
  let exhaustionRecheckTimer = null;
  const stopExhaustionRechecks = () => {
    closing = true;
    if (exhaustionRecheckTimer) clearInterval(exhaustionRecheckTimer);
    exhaustionRecheckTimer = null;
    return exhaustionRecheckPromise ?? Promise.resolve();
  };
  const runExhaustionRecheck = () => {
    if (closing || exhaustionRecheckPromise) return;
    const pending = recheckExhaustedAccounts({
      store,
      refreshUsage: (accountId) => closing
        ? null
        : usageMonitor.refreshAccount?.(accountId) ?? null,
      exhaustion: options.quotaExhaustion ?? quotaExhaustion,
      log,
      shouldStop: () => closing,
    });
    exhaustionRecheckPromise = pending
      .catch((error) => log('quota_exhaustion_recheck_failed', { code: error?.code ?? error?.name ?? 'unknown' }))
      .finally(() => { exhaustionRecheckPromise = null; });
  };
  exhaustionRecheckTimer = setInterval(runExhaustionRecheck, options.exhaustionRecheckTickMs ?? 60_000);
  exhaustionRecheckTimer.unref();
  // What each OpenAI API-key account has cost lately, for its card. Read in the
  // background and kept here so a page never waits on it: a month of one busy
  // account is a few hundred milliseconds of grouping, too long to spend on the
  // gateway's event loop at every render.
  const apiSpend = new Map();
  let apiSpendPromise = null;
  const refreshApiSpend = () => {
    if (closing || apiSpendPromise || !requestMetrics?.queryApiSpendGroups) return apiSpendPromise;
    const accounts = store.state.accounts.filter(isCodexApiKeyAccount);
    for (const id of apiSpend.keys()) {
      if (!accounts.some((account) => account.id === id)) apiSpend.delete(id);
    }
    // No worker means none could start; the metrics page refuses then too,
    // rather than moving the grouping onto the event loop.
    if (accounts.length === 0 || (enableMetricsQueryWorker && !metricsQueryService)) return null;
    apiSpendPromise = (async () => {
      requestMetrics.flush?.();
      const devices = new Map(store.publicDevices().map((device) => [device.id, device]));
      const describeDevice = (id) => {
        const device = devices.get(id);
        return device ? { label: device.name, note: device.member_label } : { label: id ?? '—' };
      };
      for (const account of accounts) {
        if (closing) return;
        const params = { accountId: account.id, nowMs: Date.now(), longContextAbove: OPENAI_LONG_CONTEXT_ABOVE };
        try {
          const groups = metricsQueryService
            ? await metricsQueryService.apiSpendGroups(params)
            : requestMetrics.queryApiSpendGroups(params);
          apiSpend.set(account.id, summarizeApiSpend(groups, { describeDevice }));
        } catch (error) {
          log('api_spend_query_failed', { code: error?.code ?? error?.name ?? 'unknown' });
        }
      }
    })().finally(() => { apiSpendPromise = null; });
    return apiSpendPromise;
  };
  const apiSpendTimer = setInterval(refreshApiSpend, options.apiSpendRefreshMs ?? 5 * 60_000);
  apiSpendTimer.unref();
  const stopBackgroundRefreshes = () => {
    clearInterval(apiSpendTimer);
    clearInterval(relayStatsTimer);
    // Guest spend waits up to a second for its write; do not lose it to a restart.
    const guestSpend = Promise.resolve(store.flushGuestSpend?.()).catch((error) => {
      log('guest_spend_flush_failed', { code: error?.code ?? error?.name ?? 'unknown' });
    });
    const recheckDrain = Promise.all([stopExhaustionRechecks(), apiSpendPromise, relayStats?.pending(), guestSpend]);
    let usageDrain;
    try {
      usageDrain = Promise.resolve(usageMonitor.stop?.());
    } catch (error) {
      usageDrain = Promise.reject(error);
    }
    return Promise.all([recheckDrain, usageDrain]);
  };
  const sessions = new Map();
  const metricsPageCache = new Map();
  const metricsPageInFlight = new Map();
  let metricsPageCacheBytes = 0;
  const metricsPageClock = typeof options.metricsPageClock === 'function'
    ? options.metricsPageClock
    : Date.now;
  const metricsPageCacheTtlMs = Number.isFinite(Number(options.metricsPageCacheTtlMs))
    && Number(options.metricsPageCacheTtlMs) >= 0
    ? Number(options.metricsPageCacheTtlMs)
    : METRICS_PAGE_CACHE_TTL_MS;
  const metricsChartRate = new Map();
  const publicBaseUrl = options.publicBaseUrl ?? PUBLIC_BASE_URL;
  const onboardingUrl = buildOnboardingGuideUrl(publicBaseUrl);
  const claudeGatewayUrl = options.claudeGatewayUrl
    ?? CLAUDE_GATEWAY_URL
    ?? `${publicBaseUrl.replace(/\/$/, '')}/claude`;
  // Derived from the same base rather than configured separately: the Codex
  // gateway is a route on this very server, so a second setting could only ever
  // be wrong.
  const codexGatewayUrl = options.codexGatewayUrl
    ?? CODEX_GATEWAY_URL
    ?? `${publicBaseUrl.replace(/\/$/, '')}${CODEX_PROXY_PREFIX}`;
  // The public guest entrance (lib/public-guest.js), or null when it is off.
  // `options.publicGuest === false` turns it off whatever the environment says.
  const publicGuest = options.publicGuest === undefined
    ? publicGuestSettings()
    : (options.publicGuest || null);
  // The subscription models a guest key's /key-info lists (lib/guest-info.js).
  const guestInfoModels = options.guestInfoModels ?? {
    claude: guestModelList(process.env.CREDENTIAL_CONSOLE_GUEST_CLAUDE_MODELS, GUEST_DEFAULT_MODELS.claude),
    codex: guestModelList(process.env.CREDENTIAL_CONSOLE_GUEST_CODEX_MODELS, GUEST_DEFAULT_MODELS.codex),
  };
  const cookieSecure = options.cookieSecure ?? COOKIE_SECURE;
  const adminAuth = options.adminAuth ?? ADMIN_AUTH;
  const bedrockEnabled = options.bedrockEnabled ?? BEDROCK_ENABLED;
  const codexApiKeyEnabled = options.codexApiKeyEnabled ?? CODEX_API_KEY_ENABLED;
  const relayEnabled = options.relayEnabled ?? RELAY_ENABLED;
  const claudeWebSearch = options.claudeWebSearchEnabled ?? CLAUDE_WEB_SEARCH_ENABLED;
  const relayCatalog = relayEnabled
    ? (options.relayCatalog ?? new RelayCatalog({ store, fetchImpl: options.relayFetch ?? fetch }).start())
    : null;
  const relay = relayEnabled
    ? createRelay({
      store,
      catalog: relayCatalog,
      requestMetrics,
      enabled: true,
      fetchImpl: options.relayFetch ?? fetch,
      routes: options.relayRoutes ?? RELAY_ROUTES,
    })
    : null;
  /**
   * How each source is doing and what the month cost, read from the recorded
   * turns. The reading scans a day of turns, seconds of work on a busy
   * console, so where the console has a query worker it runs there and never
   * on the event loop; with neither, the page goes without figures.
   */
  const relayStats = relayEnabled && requestMetrics?.queryRelayStats
    ? createRelayStatsCache({
      query: async (params) => {
        if (closing || (enableMetricsQueryWorker && !metricsQueryService)) return null;
        requestMetrics.flush?.();
        return metricsQueryService?.relayStats
          ? metricsQueryService.relayStats(params)
          : requestMetrics.queryRelayStats(params);
      },
      now: typeof options.relayStatsClock === 'function' ? options.relayStatsClock : Date.now,
      log,
    })
    : null;
  const relayStatsTimer = setInterval(() => relayStats?.tick(), options.relayStatsRefreshMs ?? 5 * 60_000);
  relayStatsTimer.unref();

  // Every page gets the third-party tab when the platform is switched on; no
  // page has to know about it.
  const sendHtml = (res, status, html, headers) => sendHtmlBase(
    res,
    status,
    withViewerChrome(relayEnabled ? withRelayTab(html) : html, responseViewers.get(res) ?? null),
    headers,
  );
  // Overridable only so a test can drive the eviction path without minting the real
  // ceiling's worth of sessions.
  const maxSessions = options.maxSessions ?? MAX_SESSIONS;
  const metricsChartRateLimit = Number.isSafeInteger(options.metricsChartRateLimit)
    && options.metricsChartRateLimit > 0
    ? options.metricsChartRateLimit
    : METRICS_CHART_RATE_LIMIT;
  // Canonical from here on, so it compares equal to the `resolve()`d home that
  // `cli.js import-codex` records against an account.
  const configuredSeedHome = options.codexSeedHome ?? CODEX_SEED_HOME ?? null;
  const legacyCodexSeedHome = configuredSeedHome ? resolvePath(configuredSeedHome) : null;
  const configuredManagedRoot = options.codexManagedRoot ?? CODEX_MANAGED_ROOT ?? null;
  const codexManagedRoot = validateManagedCodexRoot(
    configuredManagedRoot ? resolvePath(configuredManagedRoot) : null,
    options.home ?? store.home ?? HOME,
  );
  const codexSeedHomeFor = (account) => codexSeedHomeForAccount(account, {
    managedRoot: codexManagedRoot,
    legacySeedHome: legacyCodexSeedHome,
  });
  const codexHandoffHomeFor = (account, attemptedHome = null) => resolvePath(
    attemptedHome
      ?? account?.external?.home
      ?? legacyCodexSeedHome
      ?? '/var/lib/codex-credential',
  );
  const codexManagedRefresher = options.codexManagedRefresher === false
    ? null
    : (options.codexManagedRefresher ?? new CodexManagedDomainRefresher({
      accounts: () => store.state.accounts,
      managedRoot: codexManagedRoot,
      intervalMs: options.codexManagedRefreshIntervalMs
        ?? CODEX_MANAGED_REFRESH_INTERVAL_MS,
      recordExpiry: (accountId, expiresAt) => (
        store.updateExternalAccountExpiry(accountId, expiresAt)
      ),
      log,
    }));
  codexManagedRefresher?.start?.();
  const claudeOauthExchange = options.claudeOauthExchange ?? exchangeClaudeAuthorization;
  const codexOauthExchange = options.codexOauthExchange ?? exchangeCodexAuthorization;
  const codexAgentAssets = Object.fromEntries(await Promise.all(
    [...CODEX_AGENT_ASSETS].map(async ([assetName, relativePath]) => [
      assetName,
      await readFile(`${CODEX_AGENT_ROOT}${relativePath}`, 'utf8'),
    ]),
  ));
  let metricsAsset = options.metricsAsset;
  if (metricsAsset === undefined) {
    try {
      metricsAsset = await loadMetricsAsset();
    } catch (error) {
      metricsAsset = null;
      log('metrics_asset_unavailable', { code: error?.code ?? error?.name ?? 'invalid' });
    }
  }
  if (!['tailscale', 'open', 'password'].includes(adminAuth)) {
    throw new Error('CREDENTIAL_CONSOLE_ADMIN_AUTH must be tailscale, open, or password');
  }
  if (adminAuth === 'password' && store.adminUsers().length === 0) {
    log('admin_password_mode_without_administrator', {
      hint: 'create one with: node cli.js admin add <username>',
    });
  }
  const enableMetricsQueryWorker = options.enableMetricsQueryWorker
    ?? !Object.hasOwn(options, 'store');
  if (enableMetricsQueryWorker
    && !Object.hasOwn(options, 'metricsQueryService')
    && requestMetrics instanceof MetricsStore
    && requestMetrics.dbPath) {
    try {
      metricsQueryService = await new MetricsQueryService({
        dbPath: requestMetrics.dbPath,
      }).init();
    } catch (error) {
      metricsQueryService = null;
      metricsQueryWorkerInitError = error;
      log('metrics_query_worker_init_failed', {
        code: error?.code ?? error?.name ?? 'unknown',
      });
    }
  }
  refreshApiSpend();
  // Warm the sources reading where it costs the event loop nothing.
  if (metricsQueryService) relayStats?.refresh();
  // Open mode has no login, so every rendered page has to say so.
  const openMode = adminAuth === 'open';
  // Password mode: the tailnet identity still gates the console, but a visitor
  // is a member until they sign in as an administrator. The other two modes
  // make every visitor an administrator, as before.
  const passwordMode = adminAuth === 'password';
  const adminLoginFailures = new Map();
  // One session per request, so a page that asks twice does not mint two; and
  // the viewer each response is rendered for.
  const requestSessions = new WeakMap();
  const responseViewers = new WeakMap();
  const isAdmin = (session) => Boolean(session) && (!passwordMode || (
    session.role === 'admin'
    // A deleted administrator's session ends with the account, and a session
    // signed in before a password change ends with the old password.
    && store.adminUsers().some((user) => user.username === session.admin_user
      && (user.password_changed_at ?? null) === (session.admin_password_changed_at ?? null))
  ));
  const actorFor = (session) => (session?.admin_user
    ? `admin:${session.admin_user}`
    : session?.admin_identity ?? 'anonymous');
  const viewerFor = (session) => (passwordMode
    ? { admin: isAdmin(session), username: isAdmin(session) ? session.admin_user : null }
    : null);
  // Accounts a member may not see. Nothing for an administrator, or outside
  // password mode, where every visitor is one.
  const hiddenAccountIds = (session) => (isAdmin(session)
    ? []
    : store.state.accounts.filter(isRestrictedAccount).map((account) => account.id));
  // Devices on a shared account, for the member page, each with the shared
  // accounts of its kind it could move to.
  const memberDeviceRows = () => {
    const accounts = store.publicAccounts();
    const usable = (account) => !isRestrictedAccount(account)
      && ['stored', 'healthy'].includes(account.status)
      && (!account.expires_at || Date.parse(account.expires_at) > Date.now())
      && (account.provider !== 'codex' || isCodexGatewayAccount(account));
    return store.publicDevices().flatMap((device) => {
      if (device.revoked_at || device.member_visible !== true) return [];
      const current = accounts.find((account) => account.id === (device.selected_account_id ?? device.account_id));
      if (!current || isRestrictedAccount(current) || !['claude', 'codex'].includes(current.provider)) return [];
      return [{
        id: device.id,
        name: device.name,
        lastSeenAt: device.last_seen_at ?? null,
        account: { id: current.id, alias: current.alias, provider: current.provider },
        targets: accounts.filter((account) => account.provider === current.provider && usable(account))
          .map(({ id, alias }) => ({ id, alias })),
      }];
    }).sort((a, b) => a.name.localeCompare(b.name));
  };
  // What the last save did, from the redirect's query: a fixed key and a few
  // numbers and names, each re-checked here before the page shows it.
  const dashboardNotice = (params) => {
    const key = params.get('notice');
    if (!['restriction-private', 'restriction-shared', 'restriction-shared-ticked', 'member-switched'].includes(key)) return null;
    const count = (name) => (/^\d{1,4}$/.test(params.get(name) ?? '') ? Number(params.get(name)) : 0);
    const text = (name) => String(params.get(name) ?? '').slice(0, 64);
    return {
      key,
      account: text('account'),
      device: text('device'),
      target: text('target'),
      machines: count('machines'),
      moved: count('moved'),
      disconnected: count('disconnected'),
    };
  };
  // The error for a switch onto a private account that does not list the
  // device's machine, saying what to do instead of only that it failed.
  const restrictedSwitchMessage = (error, accountId) => {
    if (error?.code !== 'ACCOUNT_RESTRICTED') return error.message;
    const alias = store.accountById(String(accountId ?? ''))?.alias ?? 'that account';
    return `This machine is not on ${alias}'s list. Tick it under ${alias} → Account settings → Who may use this account, then switch again. A credential without a machine name has to be merged into a machine first.`;
  };
  // Both providers issue the same kind of device token but need different client
  // instructions; handing a Codex enrollee the Claude launcher would be
  // confidently wrong.
  const bedrockGatewayUrl = options.bedrockGatewayUrl
    ?? `${publicBaseUrl.replace(/\/$/, '')}${BEDROCK_PROXY_PREFIX}`;
  const geminiGatewayUrl = options.geminiGatewayUrl
    ?? GEMINI_GATEWAY_URL
    ?? `${publicBaseUrl.replace(/\/$/, '')}${GEMINI_PROXY_PREFIX}`;
  const configuredDeviceView = (result) => {
    if (result.account?.provider === 'gemini') {
      return geminiDeviceConfiguredView({ ...result, geminiGatewayUrl, openMode });
    }
    if (result.account?.provider === 'codex') {
      return codexDeviceConfiguredView({ ...result, codexGatewayUrl, openMode });
    }
    if (result.account?.provider === 'bedrock') {
      return bedrockDeviceConfiguredView({ ...result, bedrockGatewayUrl, openMode });
    }
    return deviceConfiguredView({ ...result, claudeGatewayUrl, openMode, webSearch: claudeWebSearch });
  };
  const deleteMetricsPageCache = (key) => {
    const entry = metricsPageCache.get(key);
    if (!entry) return false;
    metricsPageCache.delete(key);
    metricsPageCacheBytes = Math.max(0, metricsPageCacheBytes - entry.bytes);
    return true;
  };
  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [token, session] of sessions) {
      if (session.expires_at <= now) sessions.delete(token);
    }
    for (const [key, entry] of metricsPageCache) {
      if (now - entry.createdAtMs > metricsPageCacheTtlMs) deleteMetricsPageCache(key);
    }
    for (const [key, entry] of metricsChartRate) {
      if (now - entry.sinceMs > METRICS_CHART_RATE_WINDOW_MS) metricsChartRate.delete(key);
    }
  }, 15 * 60_000);
  cleanupTimer.unref();

  // The cap is a memory bound, not a fairness guarantee: in open mode nothing stops a
  // visitor from asking for more sessions, so at the ceiling something has to go.
  // Expired entries go first, then the least recently used, which keeps a flood of
  // anonymous page loads away from the session an administrator is mid-form with for
  // as long as there is anything staler to take.
  function evictUntilBelowCap() {
    if (sessions.size < maxSessions) return;
    const now = Date.now();
    for (const [token, session] of sessions) {
      if (sessions.size < maxSessions) return;
      if (session.expires_at <= now) sessions.delete(token);
    }
    while (sessions.size >= maxSessions) {
      const stalest = sessions.keys().next().value;
      if (stalest === undefined) break;
      sessions.delete(stalest);
    }
  }

  function sessionFor(req, res) {
    if (requestSessions.has(req)) return requestSessions.get(req);
    const session = findOrMintSession(req, res);
    requestSessions.set(req, session);
    if (session) responseViewers.set(res, viewerFor(session));
    return session;
  }

  function findOrMintSession(req, res) {
    const identity = adminAuth !== 'open' ? tailnetIdentity(req) : null;
    if (adminAuth !== 'open' && !identity) return null;
    const token = parseCookies(req.headers.cookie).credential_console_session;
    const session = token ? sessions.get(token) : null;
    if (session && session.expires_at > Date.now()
      && (adminAuth === 'open' || session.admin_identity === identity)) {
      // Re-insert so the map reads least-recently-used first: a session a browser is
      // still presenting moves behind the ones nobody has come back for. The expiry is
      // deliberately not extended; this only reorders eviction.
      sessions.delete(token);
      sessions.set(token, session);
      return session;
    }
    if (token) sessions.delete(token);
    // Open mode authenticates nobody, so a page request gets a session unconditionally;
    // the CSRF token it carries is the only thing left that another origin cannot forge.
    // A cookieless state-changing request cannot carry a matching CSRF token and is
    // therefore already refused, so minting it a 12-hour session would only let an
    // anonymous caller grow this map one entry per request.
    if (adminAuth === 'open' && req.method !== 'GET') return null;
    // A browser an administrator signed in on before comes back signed in: the
    // session is gone after a restart or after its 12 hours, the remembered
    // login is not.
    const remembered = passwordMode
      ? store.adminByRememberToken(parseCookies(req.headers.cookie)[ADMIN_REMEMBER_COOKIE], identity)
      : null;
    if (remembered) {
      const adminSession = mintSession(res, { identity, role: 'admin', adminUser: remembered.username });
      adminSession.admin_password_changed_at = remembered.password_changed_at;
      log('admin_login_remembered', { identity, username: remembered.username });
      return adminSession;
    }
    const newSession = mintSession(res, {
      identity,
      role: passwordMode ? 'member' : 'admin',
    });
    if (adminAuth === 'tailscale') log('tailnet_admin_authenticated', { identity });
    return newSession;
  }

  function mintSession(res, { identity, role, adminUser = null }) {
    const newToken = randomToken(32);
    const newSession = {
      csrf: randomToken(24),
      expires_at: Date.now() + SESSION_TTL_MS,
      admin_identity: identity,
      role,
      admin_user: adminUser,
    };
    evictUntilBelowCap();
    sessions.set(newToken, newSession);
    appendCookie(res, setSessionCookie(newToken));
    return newSession;
  }

  /**
   * Swap the request's session for a new one carrying `role`: on sign-in, so a
   * session token seen before it cannot ride the elevation, and on sign-out.
   */
  function replaceSession(req, res, session, { role, adminUser = null }) {
    const token = parseCookies(req.headers.cookie).credential_console_session;
    if (token) sessions.delete(token);
    const next = mintSession(res, { identity: session.admin_identity, role, adminUser });
    requestSessions.set(req, next);
    responseViewers.set(res, viewerFor(next));
    return next;
  }

  function adminLoginLimited(identity) {
    const entry = adminLoginFailures.get(identity);
    return Boolean(entry) && Date.now() - entry.sinceMs < ADMIN_LOGIN_FAILURE_WINDOW_MS
      && entry.count >= ADMIN_LOGIN_FAILURE_LIMIT;
  }

  function recordAdminLoginFailure(identity) {
    const now = Date.now();
    const entry = adminLoginFailures.get(identity);
    const next = !entry || now - entry.sinceMs >= ADMIN_LOGIN_FAILURE_WINDOW_MS
      ? { sinceMs: now, count: 1 }
      : { sinceMs: entry.sinceMs, count: entry.count + 1 };
    adminLoginFailures.delete(identity);
    adminLoginFailures.set(identity, next);
    while (adminLoginFailures.size > MAX_SESSIONS) {
      adminLoginFailures.delete(adminLoginFailures.keys().next().value);
    }
  }

  /** A same-origin path to return to after signing in, or `/`. */
  function safeNext(value) {
    const next = String(value ?? '');
    // Printable ASCII only: anything else cannot go into a Location header.
    return /^\/(?![\/\\])[\x21-\x7e]*$/.test(next) && next.length <= 512 ? next : '/';
  }

  // Password mode: what a member may reach. Everything else that is not a
  // device-token route or a static asset needs an administrator.
  function memberRoute(method, path) {
    if (method === 'GET') {
      return ['/', '/docs', '/onboarding.md', '/metrics', '/metrics/chart-data', '/login', '/logout'].includes(path)
        || MEMBER_ACCOUNT_GET_ROUTES.some((pattern) => Boolean(routeMatch(path, pattern)));
    }
    // Registering a Claude or Codex account and authorizing it. The handlers
    // themselves narrow this: a member may register only those two providers,
    // with no pasted API key, and may authorize only a row they registered.
    if (method === 'POST') {
      return ['/self-service', '/codex/self-service', '/login', '/accounts'].includes(path)
        || Boolean(routeMatch(path, '/member/devices/:id/account'))
        || MEMBER_ACCOUNT_POST_ROUTES.some((pattern) => routeMatch(path, pattern));
    }
    return false;
  }

  /** Whether this member registered `account` (password mode only). */
  function memberOwnsAccount(session, account) {
    return Boolean(session?.admin_identity)
      && account?.created_by?.role === 'member'
      && account.created_by.identity === session.admin_identity;
  }

  /**
   * Gate for the authorization pages. An administrator may authorize any row; a
   * member only one they registered, because re-authorizing someone else's row
   * would swap the credential every device on it uses. Answers the refusal
   * itself and returns false.
   */
  function allowAuthorization(session, account, res) {
    if (isAdmin(session) || memberOwnsAccount(session, account)) return true;
    sendHtml(res, 403, messageView(
      'Administrator sign-in required',
      'Members can authorize only the accounts they added themselves. Sign in as an administrator to authorize this one.',
      { error: true, openMode },
    ));
    return false;
  }

  function publicRoute(path) {
    return path.startsWith('/assets/') || path.startsWith('/codex-agent/')
      || path === '/favicon.ico' || path === '/health' || path.startsWith('/enroll/');
  }

  function requireSession(req, res) {
    const session = sessionFor(req, res);
    if (!session) {
      if (adminAuth === 'open') {
        sendHtml(res, 403, messageView(
          'Request refused',
          'That request carried no console session, so its CSRF token could not be checked. Reload the page and submit it again.',
          { error: true, openMode: true },
        ));
      } else {
        sendHtml(res, 403, messageView(
          'Tailnet identity required',
          'Open this page through Tailscale Serve from a user-owned tailnet device.',
          { error: true },
        ));
      }
      return null;
    }
    return session;
  }

  function metricsReadRateLimited(session) {
    const now = Date.now();
    const key = adminAuth !== 'open'
      ? `identity:${createHash('sha256').update(String(session.admin_identity ?? 'unknown')).digest('hex')}`
      : 'open-console-global';
    const previous = metricsChartRate.get(key);
    const next = !previous || now - previous.sinceMs >= METRICS_CHART_RATE_WINDOW_MS
      ? { sinceMs: now, count: 1 }
      : { sinceMs: previous.sinceMs, count: previous.count + 1 };
    metricsChartRate.delete(key);
    metricsChartRate.set(key, next);
    while (metricsChartRate.size > MAX_METRICS_CHART_RATE_KEYS) {
      const oldest = metricsChartRate.keys().next().value;
      if (oldest === undefined) break;
      metricsChartRate.delete(oldest);
    }
    return next.count > metricsChartRateLimit;
  }

  function checkCsrf(session, form) {
    return session && typeof form.csrf === 'string' && form.csrf === session.csrf;
  }

  // Device names are namespaced per member so that two people who both enroll "laptop"
  // do not revoke each other. Open mode has no verified identity, so the member asserts
  // a label: it keeps names apart, it proves nothing.
  function memberLabelFor(session, form) {
    if (adminAuth !== 'open') return session.admin_identity;
    const label = String(form.member_label ?? '').trim();
    if (!DEVICE_NAME_PATTERN.test(label)) {
      throw new Error('member label must use letters, numbers, dots, underscores, or hyphens');
    }
    return label;
  }

  function appendCookie(res, cookie) {
    const previous = res.getHeader('Set-Cookie');
    res.setHeader('Set-Cookie', previous === undefined ? cookie : [previous, cookie].flat());
  }

  /**
   * Remember this browser for `username` (password mode), replacing whatever
   * login it remembered before. A failure only costs the next visit a sign-in.
   */
  async function rememberAdmin(req, res, { username, identity }) {
    await store.forgetAdminLogin(parseCookies(req.headers.cookie)[ADMIN_REMEMBER_COOKIE]).catch(() => {});
    try {
      const token = await store.rememberAdminLogin({ username, identity });
      appendCookie(res, `${ADMIN_REMEMBER_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${Math.floor(ADMIN_REMEMBER_TTL_MS / 1000)}${cookieSecure ? '; Secure' : ''}`);
    } catch (error) {
      log('admin_remember_failed', { username, code: error?.code ?? error?.name ?? 'unknown' });
    }
  }

  async function forgetAdmin(req, res) {
    await store.forgetAdminLogin(parseCookies(req.headers.cookie)[ADMIN_REMEMBER_COOKIE]).catch(() => {});
    appendCookie(res, `${ADMIN_REMEMBER_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${cookieSecure ? '; Secure' : ''}`);
  }

  function setSessionCookie(token) {
    return `credential_console_session=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}${cookieSecure ? '; Secure' : ''}`;
  }

  async function accountsWithExternalStatus({ hidden = [] } = {}) {
    return Promise.all(store.publicAccounts().filter((account) => !hidden.includes(account.id)).map(async (account) => {
      const internal = store.accountById(account.id);
      // publicAccounts intentionally contains a legacy last_failure string for
      // API compatibility. Do not pass it to a page or to the alert classifier:
      // it may contain an exception, URL, or filesystem path.
      const safeAccount = {
        id: account.id,
        provider: account.provider,
        alias: account.alias,
        email_label: account.email_label,
        status: account.status,
        created_at: safeTimestamp(account.created_at),
        expires_at: safeTimestamp(account.expires_at),
        last_success_at: safeTimestamp(account.last_success_at),
        last_failure_at: safeTimestamp(account.last_failure_at),
        external: account.external ? { kind: account.external.kind } : null,
        // Which kind of Codex row this is; without it an API-key account would
        // look unauthorized on every page.
        codex_auth: account.codex_auth ?? null,
        // Region and model id, not the key. This projection is an allow-list,
        // so anything omitted simply disappears before the page sees it: with
        // the pin missing the dashboard judged every Bedrock account unusable
        // and told members to wait for an account owner who had already
        // registered it.
        bedrock: account.bedrock ? { ...account.bedrock } : null,
        // Same allow-list, same trap: a field omitted here simply does not
        // reach the page, so the guard control would render as permanently off
        // no matter what the account actually holds.
        codex_guard: account.codex_guard ? { ...account.codex_guard } : null,
        codex_credit_guard: account.codex_credit_guard ? { ...account.codex_credit_guard } : null,
        claude_reserve: account.claude_reserve ? { ...account.claude_reserve } : null,
        // The failover chain was missing here once, and every page showed it
        // off while the gateway was moving devices by it.
        failover: account.failover
          ? { ...account.failover, backup_account_ids: [...(account.failover.backup_account_ids ?? [])] }
          : null,
        restriction: account.restriction ? { ...account.restriction } : null,
        gemini: account.gemini ? { ...account.gemini } : null,
        gemini_guard: account.gemini_guard ? { ...account.gemini_guard } : null,
        // What the guard is holding right now, read from the same instance
        // that admits turns.
        gemini_guard_live: account.provider === 'gemini' ? geminiGuard.snapshot(account.id) : null,
        active_devices: account.active_devices,
      };
      const polledUsage = account.provider === 'gemini'
        ? freshestGeminiUsage(usageMonitor.snapshotForAccount(account.id), geminiModels.peek(account.id), account.gemini?.plan ?? null)
        : usageMonitor.snapshotForAccount(account.id);
      // What the reserve is judged on, and whether it is holding the account
      // back right now: the page has to show the same reading the gateway acts
      // on, or a held account looks like an outage.
      const reserve = normalizeClaudeReserve(account.claude_reserve);
      const reserveReading = account.provider === 'claude' && reserve.enabled
        ? claudeQuotaSignal.weeklyReading(account.id, polledUsage)
        : null;
      return {
        ...safeAccount,
        claude_reserve_state: account.provider === 'claude' && reserve.enabled
          ? {
            in_force: reserveRestricts(reserve, reserveReading?.remaining_percent ?? null),
            remaining_percent: reserveReading?.remaining_percent ?? null,
            resets_at: Number.isFinite(reserveReading?.resets_at_ms)
              ? new Date(reserveReading.resets_at_ms).toISOString()
              : null,
          }
          : null,
        ...await externalAccountStatus(internal),
        // Folded in here rather than written back into the monitor: the
        // observation is evidence about two windows, not a usage poll, and
        // merging at read time keeps the cached snapshot honest about what was
        // actually fetched.
        usage: account.provider === 'claude'
          ? claudeQuotaSignal.merge(account.id, polledUsage)
          : codexQuotaSignal.merge(account.id, polledUsage),
        // The model-policy rule that governs this account right now, so the
        // card says which models it serves and why.
        codex_model_rule: account.provider === 'codex' && !isCodexApiKeyAccount(account)
          ? codexModelRuleFor(store.codexModelRules(), { accountId: account.id, plan: codexPlanOf(polledUsage) })
          : null,
        // Which of the listed models the gateway's block rules refuse, so the
        // card does not offer a model no request can reach.
        gemini_blocked_models: account.provider === 'gemini'
          ? (polledUsage?.windows ?? [])
            .map((window) => window.model)
            .filter((model) => model && modelBlockRuleFor(store.modelBlockRules(), model))
          : null,
        // Estimated from recorded tokens; the key itself cannot read billing.
        api_spend: isCodexApiKeyAccount(account) ? apiSpend.get(account.id) ?? null : null,
      };
    }));
  }

  /**
   * Every Codex machine row this console can currently see, plus the homes it
   * could not read. A home that refuses the read costs its own machines from the
   * list and nothing else; the page still renders everything else it knows.
   */
  async function codexMachineReport() {
    const clients = [];
    const unavailable = [];
    for (const account of store.state.accounts) {
      if (account.external?.kind !== 'codex-credential') continue;
      const read = await codexClientsFor(account);
      if (read.error) unavailable.push({ alias: account.alias, reason: read.error });
      else clients.push(...read.clients);
    }
    return { clients, unavailable };
  }

  /**
   * The handles a merge is allowed to name.
   *
   * Restricted to machines that already exist, so a stale form or a mistyped
   * handle cannot invent a machine nobody can see and file a credential under
   * it. A device row that already carries the handle keeps it in this set, which
   * is what makes re-submitting the same merge a no-op rather than an error.
   */
  function knownMachineIds(codexClients) {
    const known = new Set();
    for (const device of store.publicDevices()) {
      if (device.machine_id) known.add(device.machine_id);
    }
    for (const client of codexClients) {
      if (client.machine_id) known.add(client.machine_id);
    }
    return known;
  }

  async function queryMetricsPage(url, { excludeAccountIds = [] } = {}) {
    const allowedHours = new Set([24, 168, 720]);
    const requestedHours = Number(url.searchParams.get('hours'));
    const presetHours = allowedHours.has(requestedHours) ? requestedHours : 24;
    const now = Date.now();
    // An absolute window, for the question no `now - N` preset can ask: "what did
    // this account burn yesterday between 14:00 and 18:00". The metric store has
    // always accepted an arbitrary closed interval; only this route threw that
    // away by pinning the upper bound to now and deriving the lower from a preset.
    const fromParam = parseUtcBound(url.searchParams.get('from'));
    const toParam = parseUtcBound(url.searchParams.get('to'));
    const fromText = String(url.searchParams.get('from') ?? '').slice(0, 32);
    const toText = String(url.searchParams.get('to') ?? '').slice(0, 32);
    const invalidWindow = fromParam.invalid || toParam.invalid
      || (fromParam.value !== null && toParam.value !== null && fromParam.value > toParam.value);
    // An explicit window wins over the preset rather than mixing with it, so the
    // operator never has to work out which of the two produced the numbers.
    const hasAbsoluteWindow = !invalidWindow && (fromParam.value !== null || toParam.value !== null);
    const toMs = (hasAbsoluteWindow ? (toParam.value ?? now) : now) + 1;
    const requestedFromMs = hasAbsoluteWindow
      ? (fromParam.value ?? toMs - presetHours * HOUR_MS)
      : toMs - presetHours * HOUR_MS;
    // Past the bucket ceiling the hourly series stops covering the range and shows
    // only the hours that happen to hold rows, which reads as missing traffic
    // rather than as a range too wide to draw. Clamp the lower bound, and say so.
    const clampedWindow = toMs - requestedFromMs > METRICS_MAX_WINDOW_HOURS * HOUR_MS;
    const fromMs = clampedWindow ? toMs - METRICS_MAX_WINDOW_HOURS * HOUR_MS : requestedFromMs;
    const hours = hasAbsoluteWindow
      ? Math.max(1, Math.ceil((toMs - fromMs) / HOUR_MS))
      : presetHours;
    const machineSelection = String(url.searchParams.get('machine_id') ?? '').slice(0, 256);
    const memberLabel = String(url.searchParams.get('member_label') ?? '').slice(0, 160);
    const accountId = String(url.searchParams.get('account_id') ?? '').slice(0, 128);
    const model = String(url.searchParams.get('model') ?? '').slice(0, 256);
    let machineId = null;
    let deviceId = null;
    let unattributedMachine = false;
    if (machineSelection === '__unattributed__') unattributedMachine = true;
    else if (machineSelection.startsWith('machine:')) machineId = machineSelection.slice('machine:'.length);
    else if (machineSelection.startsWith('device:')) deviceId = machineSelection.slice('device:'.length);
    else if (machineSelection) machineId = machineSelection;

    const filters = {
      fromMs,
      toMs,
      ...(machineId ? { machineId } : {}),
      ...(deviceId ? { deviceId } : {}),
      ...(unattributedMachine ? { unattributedMachine: true } : {}),
      ...(memberLabel ? { memberLabel } : {}),
      ...(accountId ? { accountId } : {}),
      ...(model ? { model } : {}),
      ...(excludeAccountIds.length ? { excludeAccountIds } : {}),
    };
    const viewFilters = {
      hours: presetHours,
      spanHours: hours,
      fromText,
      toText,
      hasAbsoluteWindow,
      invalidWindow,
      clampedWindow,
      machineId: unattributedMachine ? '' : machineSelection,
      unattributedMachine,
      memberLabel,
      accountId,
      model,
    };
    const empty = {
      range: { fromMs, toMs, hours, timezone: 'UTC' },
      filters: viewFilters,
      options: { machines: [], members: [], accounts: [], models: [] },
      totals: { all: 0, consumption: 0, success: 0, errors: 0 },
      hourly: [],
      tokenTotals: {},
      tokenHourly: [],
      accountTokenBreakdown: [],
      modelTokenBreakdown: [],
      deviceTokenComparison: {
        devices: [], rows: [], truncated: false, devicesTruncated: false, hoursTruncated: false,
        unavailableDeviceCount: 0,
      },
      metricsAvailable: false,
      droppedMetrics: 0,
      error: null,
    };
    if (!requestMetrics?.queryTotals
      || !requestMetrics?.queryHourly
      || !requestMetrics?.queryBreakdown) {
      return empty;
    }

    try {
      // A dashboard read may flush one queued batch: this is outside every
      // proxy completion callback, so request delivery never waits on SQLite.
      requestMetrics.flush?.();
      let dataset;
      if (metricsQueryService) {
        dataset = await metricsQueryService.query(filters);
      } else if (enableMetricsQueryWorker) {
        const error = new Error('metrics query worker is unavailable');
        error.code = metricsQueryWorkerInitError?.code ?? 'METRICS_QUERY_WORKER_UNAVAILABLE';
        throw error;
      } else {
        dataset = queryMetricsDataset(requestMetrics, filters);
      }
      const {
        allTotals,
        consumptionTotals,
        hourly,
        tokenHourly,
        machineRows,
        deviceRows,
        memberRows,
        accountRows,
        modelRows,
      } = dataset;
      const deviceById = new Map(store.publicDevices().map((device) => [device.id, device]));
      const accountById = new Map(store.publicAccounts().map((account) => [account.id, account]));
      const accountTokenBreakdown = dataset.accountTokenBreakdown.map((row) => ({
        ...row,
        label: accountById.get(row.groupValue)?.alias ?? row.groupValue ?? 'Unattributed',
      }));
      const modelTokenBreakdown = dataset.modelTokenBreakdown.map((row) => ({
        ...row,
        label: row.groupValue ?? 'Unattributed',
      }));
      let deviceTokenComparison = {
        devices: [], rows: [], truncated: false, devicesTruncated: false, hoursTruncated: false,
        unavailableDeviceCount: 0,
      };
      if (dataset.deviceComparisonError) {
        log('metrics_device_comparison_failed', { code: dataset.deviceComparisonError });
      }
      const comparison = dataset.deviceTokenComparison;
      deviceTokenComparison = {
        devices: (Array.isArray(comparison?.devices) ? comparison.devices : []).map((device) => {
          const publicDevice = deviceById.get(device.deviceId);
          return {
            ...device,
            value: device.deviceId,
            name: publicDevice?.name ?? null,
            revoked: Boolean(publicDevice?.revoked_at),
            label: publicDevice?.name
              ? `${publicDevice.name} · ${device.memberLabel ?? device.deviceId}${publicDevice.revoked_at ? ' · revoked' : ''}`
              : (device.memberLabel ?? device.deviceId),
          };
        }),
        rows: Array.isArray(comparison?.rows) ? comparison.rows : [],
        truncated: comparison?.truncated === true,
        devicesTruncated: comparison?.devicesTruncated === true,
        hoursTruncated: comparison?.hoursTruncated === true,
        unavailableDeviceCount: Number.isSafeInteger(comparison?.unavailableDeviceCount)
          ? comparison.unavailableDeviceCount
          : 0,
      };
      return {
        range: { fromMs, toMs, hours, timezone: 'UTC' },
        filters: viewFilters,
        options: {
          machines: [
            ...machineRows.filter((row) => row.groupValue).map((row) => ({
              value: `machine:${row.groupValue}`,
              label: `Machine ${row.groupValue}`,
            })),
            ...deviceRows.filter((row) => row.groupValue).map((row) => {
              const device = deviceById.get(row.groupValue);
              return {
                value: `device:${row.groupValue}`,
                label: device
                  ? `${device.member_label} · ${device.name} · credential ${row.groupValue}`
                  : `Credential ${row.groupValue}`,
              };
            }),
          ],
          members: memberRows.filter((row) => row.groupValue).map((row) => ({
            value: row.groupValue,
            label: row.groupValue,
          })),
          accounts: accountRows.filter((row) => row.groupValue).map((row) => ({
            value: row.groupValue,
            label: accountById.get(row.groupValue)?.alias ?? row.groupValue,
          })),
          models: modelRows.filter((row) => row.groupValue).map((row) => ({
            value: row.groupValue,
            label: row.groupValue,
          })),
        },
        totals: {
          all: allTotals.requestCount,
          consumption: consumptionTotals.requestCount,
          success: allTotals.successCount,
          errors: allTotals.errorCount,
        },
        hourly,
        tokenTotals: consumptionTotals,
        tokenHourly,
        accountTokenBreakdown,
        modelTokenBreakdown,
        deviceTokenComparison,
        metricsAvailable: true,
        droppedMetrics: requestMetrics.stats?.dropped ?? 0,
        error: null,
      };
    } catch (error) {
      log('metrics_query_failed', { code: error?.code ?? error?.name ?? 'unknown' });
      return {
        ...empty,
        error: 'Request metrics could not be read.',
      };
    }
  }

  async function metricsPage(url, { excludeAccountIds = [] } = {}) {
    const requestedHours = Number(url.searchParams.get('hours'));
    const hours = new Set([24, 168, 720]).has(requestedHours) ? requestedHours : 24;
    const cacheKey = JSON.stringify([
      hours,
      // Two different absolute windows must not share one cached page.
      String(url.searchParams.get('from') ?? '').slice(0, 32),
      String(url.searchParams.get('to') ?? '').slice(0, 32),
      String(url.searchParams.get('machine_id') ?? '').slice(0, 256),
      String(url.searchParams.get('member_label') ?? '').slice(0, 160),
      String(url.searchParams.get('account_id') ?? '').slice(0, 128),
      String(url.searchParams.get('model') ?? '').slice(0, 256),
      // A member's page leaves private accounts out; it must not be served an
      // administrator's cached one, or the reverse.
      excludeAccountIds,
    ]);
    const now = metricsPageClock();
    const cached = metricsPageCache.get(cacheKey);
    if (cached && now - cached.createdAtMs <= metricsPageCacheTtlMs) {
      metricsPageCache.delete(cacheKey);
      metricsPageCache.set(cacheKey, cached);
      return cached.page;
    }
    if (cached) deleteMetricsPageCache(cacheKey);
    const inFlight = metricsPageInFlight.get(cacheKey);
    if (inFlight) return inFlight;
    const pending = (async () => {
      const page = await queryMetricsPage(url, { excludeAccountIds });
      let bytes = MAX_METRICS_PAGE_CACHE_BYTES + 1;
      try {
        bytes = Buffer.byteLength(JSON.stringify(page), 'utf8');
      } catch {
        // A query result that cannot be measured is still safe to render once,
        // but it must never enter a memory cache with an unknown cost.
      }
      while (metricsPageCache.size >= MAX_METRICS_PAGE_CACHE_ENTRIES
        || (metricsPageCache.size > 0
          && metricsPageCacheBytes + bytes > MAX_METRICS_PAGE_CACHE_BYTES)) {
        const oldest = metricsPageCache.keys().next().value;
        if (oldest === undefined) break;
        deleteMetricsPageCache(oldest);
      }
      if (bytes <= MAX_METRICS_PAGE_CACHE_BYTES) {
        // Freshness begins after the expensive read. A query slower than its TTL
        // must not be inserted already stale and immediately repeated by the
        // chart-data request.
        metricsPageCache.set(cacheKey, { createdAtMs: metricsPageClock(), page, bytes });
        metricsPageCacheBytes += bytes;
      }
      return page;
    })();
    metricsPageInFlight.set(cacheKey, pending);
    try {
      return await pending;
    } finally {
      if (metricsPageInFlight.get(cacheKey) === pending) metricsPageInFlight.delete(cacheKey);
    }
  }

  function conversationSearchPage(url, { mode = 'rounds' } = {}) {
    const reliableRounds = mode === 'rounds';
    const searchMethod = mode === 'turns'
      ? 'searchConversations'
      : 'searchConversationRoundSessions';
    const facetMethod = mode === 'turns'
      ? 'queryConversationFacets'
      : null;
    const allowedResponseStates = reliableRounds
      ? CONVERSATION_ROUND_RESPONSE_STATES
      : CONVERSATION_RESPONSE_STATES;
    const q = String(url.searchParams.get('q') ?? '');
    const beforeValue = url.searchParams.get('before_id');
    const beforeActivityValue = reliableRounds
      ? url.searchParams.get('before_activity_ms')
      : null;
    const limitValue = Number(url.searchParams.get('limit') ?? 25);
    const beforeId = beforeValue === null || beforeValue === ''
      ? null
      : Number(beforeValue);
    const beforeActivityMs = beforeActivityValue === null || beforeActivityValue === ''
      ? null
      : Number(beforeActivityValue);
    // Keep the old one-row route fixture usable while the public UI offers the
    // bounded 25/50 choices. MetricsStore clamps again at its own boundary.
    const limit = limitValue === 1 || CONVERSATION_LIMITS.has(limitValue) ? limitValue : 25;
    const requestedPeriod = String(url.searchParams.get('period') ?? 'all');
    const period = CONVERSATION_PERIODS.has(requestedPeriod) ? requestedPeriod : 'all';
    let invalidFilterLength = Buffer.byteLength(q, 'utf8') > CONVERSATION_QUERY_MAX_BYTES;
    const boundedParam = (name, maxBytes) => {
      const value = url.searchParams.get(name);
      if (value === null || value === '') return null;
      const text = String(value);
      if (Buffer.byteLength(text, 'utf8') > maxBytes) invalidFilterLength = true;
      return text;
    };
    const memberLabel = boundedParam('member_label', CONVERSATION_MEMBER_MAX_BYTES);
    const deviceId = boundedParam('device_id', CONVERSATION_IDENTIFIER_MAX_BYTES);
    const accountId = boundedParam('account_id', CONVERSATION_IDENTIFIER_MAX_BYTES);
    const model = boundedParam('model', CONVERSATION_MODEL_MAX_BYTES);
    const requestedResponseState = boundedParam('response_state', CONVERSATION_QUERY_MAX_BYTES);
    const responseState = allowedResponseStates.has(requestedResponseState)
      ? requestedResponseState
      : null;
    const hasBeforeId = beforeValue !== null && beforeValue !== '';
    const hasBeforeActivity = beforeActivityValue !== null && beforeActivityValue !== '';
    const invalidCursor = reliableRounds
      ? hasBeforeId !== hasBeforeActivity
        || (hasBeforeId && (
          !Number.isSafeInteger(beforeId)
          || beforeId < 1
          || !Number.isSafeInteger(beforeActivityMs)
          || beforeActivityMs < 0
        ))
      : hasBeforeId && (!Number.isSafeInteger(beforeId) || beforeId < 1);
    const invalidPeriod = requestedPeriod !== 'all' && !CONVERSATION_PERIODS.has(requestedPeriod);
    const invalidLimit = !Number.isSafeInteger(limitValue)
      || (limitValue !== 1 && !CONVERSATION_LIMITS.has(limitValue));
    const invalidResponseState = requestedResponseState !== null
      && requestedResponseState !== ''
      && !allowedResponseStates.has(requestedResponseState);
    // An absolute window, for the one question the relative periods cannot ask:
    // "what happened yesterday between 14:00 and 18:00". The store has always
    // accepted an arbitrary closed interval — normalizeConversationSearch
    // validates both bounds and rejects from > to — and this route was throwing
    // that away by pinning the upper bound to now.
    const fromParam = parseUtcBound(url.searchParams.get('from'));
    const toParam = parseUtcBound(url.searchParams.get('to'));
    const invalidWindow = fromParam.invalid || toParam.invalid
      || (fromParam.value !== null && toParam.value !== null && fromParam.value > toParam.value);
    const hasAbsoluteWindow = !invalidWindow && (fromParam.value !== null || toParam.value !== null);
    const hasExtendedFilters = url.searchParams.has('period')
      || hasAbsoluteWindow
      || memberLabel !== null
      || deviceId !== null
      || accountId !== null
      || model !== null
      || responseState !== null;
    const now = Date.now();
    // An explicit window wins over the period preset; mixing them would leave
    // the operator unable to tell which one the results came from.
    const fromMs = hasAbsoluteWindow
      ? fromParam.value
      : (period === 'all' ? null : now - Number(period) * 60 * 60 * 1000);
    const toMs = hasAbsoluteWindow ? toParam.value : null;
    const fallbackDevices = store.publicDevices().map((device) => ({
      value: device.id,
      label: device.name || device.id,
    }));
    const fallbackMembers = [...new Map(store.publicDevices()
      .filter((device) => device.member_label)
      .map((device) => [device.member_label, { value: device.member_label, label: device.member_label }]))
      .values()];
    // Both gateway providers, because both now produce conversation rows. This
    // map is also what turns an account id into a name in the filter: while it
    // held Claude alone, a Codex account fell through to `?? value` and the
    // dropdown offered a raw id — `YfgZbzz1VmxLc40G (1)` instead of
    // `codex-shared-1 (1)`.
    const fallbackAccounts = store.publicAccounts()
      .filter((account) => ['claude', 'codex'].includes(account.provider))
      .map((account) => ({
        value: account.id,
        label: account.alias,
      }));
    const fallbackFacets = {
      members: fallbackMembers,
      devices: fallbackDevices,
      accounts: fallbackAccounts,
      models: [],
      responseStates: [...allowedResponseStates].map((value) => ({ value, label: value })),
    };
    if (invalidCursor || invalidPeriod || invalidLimit || invalidResponseState
      || invalidFilterLength || invalidWindow) {
      return {
        statusCode: 400,
        result: {
          items: [],
          nextBeforeId: null,
          nextBeforeActivityMs: null,
          error: 'conversation_filter_invalid',
          totalMatches: null,
          standaloneCount: null,
          facets: fallbackFacets,
        },
        q: '',
        beforeId: null,
        beforeActivityMs: null,
        limit: 25,
        period: 'all',
        memberLabel: null,
        deviceId: null,
        accountId: null,
        model: null,
        responseState: null,
        queueDropped: reliableRounds
          ? requestMetrics?.stats?.conversationRounds?.dropped ?? 0
          : requestMetrics?.stats?.conversation?.dropped ?? 0,
      };
    }
    const enrichItems = (items) => {
      const devices = new Map(store.publicDevices().map((device) => [device.id, device]));
      const accounts = new Map(store.publicAccounts().map((account) => [account.id, account.alias]));
      return (Array.isArray(items) ? items : []).map((item) => {
        const device = devices.get(item?.deviceId);
        return {
          ...item,
          accountAlias: typeof item?.accountAlias === 'string' && item.accountAlias
            ? item.accountAlias
            : (accounts.get(item?.accountId) ?? null),
          deviceName: typeof item?.deviceName === 'string'
            ? item.deviceName
            : (typeof device?.name === 'string' ? device.name : null),
        };
      });
    };
    const empty = {
      statusCode: 503,
      result: {
        items: [],
        nextBeforeId: null,
        nextBeforeActivityMs: null,
        error: 'conversation_archive_unavailable',
        totalMatches: null,
        standaloneCount: null,
        facets: fallbackFacets,
      },
      q,
      beforeId,
      beforeActivityMs,
      limit,
      period,
      memberLabel,
      deviceId,
      accountId,
      model,
      responseState,
      queueDropped: reliableRounds
        ? requestMetrics?.stats?.conversationRounds?.dropped ?? 0
        : requestMetrics?.stats?.conversation?.dropped ?? 0,
    };
    if (typeof requestMetrics?.[searchMethod] !== 'function') return empty;
    try {
      // Like the metrics dashboard, a read is allowed to flush a bounded batch.
      // The proxy completion path itself never waits on SQLite.
      requestMetrics.flush?.();
      const searchOptions = { q, beforeId, limit };
      if (reliableRounds && beforeId !== null) searchOptions.beforeActivityMs = beforeActivityMs;
      if (hasExtendedFilters) {
        if (fromMs !== null || toMs !== null) {
          if (fromMs !== null) searchOptions.fromMs = fromMs;
          searchOptions.toMs = toMs ?? now;
        }
        if (memberLabel !== null) searchOptions.memberLabel = memberLabel;
        if (deviceId !== null) searchOptions.deviceId = deviceId;
        if (accountId !== null) searchOptions.accountId = accountId;
        if (model !== null) searchOptions.model = model;
        if (responseState !== null) searchOptions.responseState = responseState;
      }
      const rawResult = requestMetrics[searchMethod](searchOptions);
      const source = rawResult && typeof rawResult === 'object' && !Array.isArray(rawResult)
        ? rawResult
        : { items: [], nextBeforeId: null, error: 'conversation_archive_unavailable' };
      let facetSource = null;
      if (facetMethod && typeof requestMetrics?.[facetMethod] === 'function') {
        const facetOptions = { q };
        if (fromMs !== null || toMs !== null) {
          if (fromMs !== null) facetOptions.fromMs = fromMs;
          facetOptions.toMs = toMs ?? now;
        }
        if (memberLabel !== null) facetOptions.memberLabel = memberLabel;
        if (deviceId !== null) facetOptions.deviceId = deviceId;
        if (accountId !== null) facetOptions.accountId = accountId;
        if (model !== null) facetOptions.model = model;
        if (responseState !== null) facetOptions.responseState = responseState;
        try {
          const queried = requestMetrics[facetMethod](facetOptions);
          if (queried && typeof queried === 'object' && !Array.isArray(queried)) facetSource = queried;
        } catch {
          // Facets are an enhancement. A search result remains useful when a
          // metrics implementation has not deployed the facet query yet.
        }
      }
      const devicesById = new Map(fallbackDevices.map((device) => [device.value, device.label]));
      const accountsById = new Map(fallbackAccounts.map((account) => [account.value, account.label]));
      const facetEntries = (name, labels = new Map()) => (Array.isArray(facetSource?.[name])
        ? facetSource[name].map((entry) => {
          const value = entry?.value === null || entry?.value === undefined
            ? ''
            : String(entry.value);
          if (!value) return null;
          return {
            value,
            label: labels.get(value) ?? value,
            count: Number.isSafeInteger(entry?.count) ? entry.count : null,
          };
        }).filter(Boolean)
        : null);
      const mappedFacets = facetSource ? {
        members: facetEntries('members'),
        devices: facetEntries('devices', devicesById),
        accounts: facetEntries('accounts', accountsById),
        models: facetEntries('models'),
        responseStates: facetEntries('responseStates'),
        facetTruncated: facetSource.facetTruncated ?? {},
        truncated: facetSource.truncated === true,
      } : fallbackFacets;
      const result = {
        items: enrichItems(source.items),
        nextBeforeId: source.nextBeforeId ?? null,
        nextBeforeActivityMs: reliableRounds
          ? source.nextBeforeActivityMs ?? null
          : null,
        error: source.error ?? null,
        droppedConversations: source.droppedConversations ?? null,
        standaloneCount: Number.isSafeInteger(source.standaloneCount)
          ? source.standaloneCount
          : null,
        legacyFragmentCount: Number.isSafeInteger(source.legacyFragmentCount)
          ? source.legacyFragmentCount
          : null,
        totalMatches: Number.isSafeInteger(source.totalMatches)
          ? source.totalMatches
          : (mode === 'turns' && Number.isSafeInteger(facetSource?.totalStored)
            ? facetSource.totalStored
            : null),
        facets: mappedFacets,
      };
      const statusCode = result?.error
        ? BOUNDED_CONVERSATION_SEARCH_ERRORS.has(result.error) ? 400 : 503
        : 200;
      return {
        statusCode,
        result,
        q,
        beforeId,
        beforeActivityMs,
        limit,
        period,
        fromText: url.searchParams.get('from') ?? '',
        toText: url.searchParams.get('to') ?? '',
        memberLabel,
        deviceId,
        accountId,
        model,
        responseState,
        queueDropped: reliableRounds
          ? requestMetrics.stats?.conversationRounds?.dropped ?? 0
          : requestMetrics.stats?.conversation?.dropped ?? 0,
      };
    } catch (error) {
      log('conversation_search_route_failed', {
        code: error?.code ?? error?.name ?? 'unknown',
      });
      return empty;
    }
  }

  /** The third-party models a guest key may be given: those enabled now. */
  function guestRelayChoices() {
    return relay?.active?.() ? relay.allowedModels() : [];
  }

  /**
   * The models ticked on a guest key form (`relay_model__<n>` boxes), each one
   * enabled now or already on the key.
   */
  function tickedGuestRelayModels(form, kept = []) {
    const enabled = guestRelayChoices();
    const ticked = Object.entries(form)
      .filter(([name]) => /^relay_model__\d{1,3}$/.test(name))
      .map(([, value]) => String(value));
    for (const model of ticked) {
      if (!enabled.includes(model) && !kept.includes(model)) {
        throw new Error(`${model} is not an enabled third-party model`);
      }
    }
    return ticked;
  }

  /** A guest key's own description, or null for a token that is not one. */
  function describeGuestKey(token, { publicEntrance = false } = {}) {
    const key = store.guestKeyByToken(token, { publicEntrance });
    return key ? guestKeyInfo({ key, models: guestInfoModels, blockRules: store.modelBlockRules(), relay }) : null;
  }

  /** `<base>/key-info` on either data route: a guest key's allowance and models. */
  function handleGuestInfo(req, res, provider) {
    const error = (status, type, message, headers = {}) => sendJson(
      res,
      status,
      provider === 'codex' ? { error: { type, message } } : { type: 'error', error: { type, message } },
      { 'Cache-Control': 'no-store', ...headers },
    );
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      error(405, 'invalid_request_error', 'method not allowed', { Allow: 'GET, HEAD' });
      return;
    }
    const token = deviceToken(req);
    const publicEntrance = isPublicEntrance(req);
    const info = token ? describeGuestKey(token, { publicEntrance }) : null;
    if (info) {
      sendJson(res, 200, info, { 'Cache-Control': 'no-store' });
      return;
    }
    if (token && !publicEntrance && store.deviceByToken(token)) {
      error(404, 'not_found_error', 'this token is not a guest key; key-info describes guest keys only. 这个令牌不是访客 Key。');
      return;
    }
    const ip = sourceIp(req);
    if (rateLimited(authFailures, ip, AUTH_FAILURE_LIMIT)) {
      error(429, 'rate_limit_error', 'too many authentication failures', { 'Retry-After': '60' });
      return;
    }
    log('guest_info_auth_failed', { ip, public_entrance: publicEntrance });
    error(401, 'authentication_error', 'unknown or revoked guest key. 访客 Key 无效或已吊销。', { 'x-should-retry': 'false' });
  }

  async function handler(req, res) {
    const url = new URL(req.url, publicBaseUrl);
    const path = url.pathname;

    if (Object.hasOwn(GUEST_INFO_PATHS, path)) {
      handleGuestInfo(req, res, GUEST_INFO_PATHS[path]);
      return;
    }

    if (path.startsWith(MACHINE_CONTROL_PREFIX)) {
      await handleMachineControl(req, res, { store, requestMetrics, usageMonitor, log });
      return;
    }

    if (path.startsWith('/claude/')) {
      await handleClaudeProxy(req, res, {
        store,
        geminiBridge,
        upstreamBaseUrl: options.claudeUpstreamBaseUrl,
        requestMetrics,
        usageSnapshotFor: (accountId) => usageMonitor.snapshotForAccount(accountId),
        relay,
      });
      return;
    }

    // The data plane only: `/relay` itself and its forms are console pages.
    if (path.startsWith(`${RELAY_PROXY_PREFIX}/v1/`)) {
      if (!relay) {
        sendJson(res, 404, { error: { type: 'not_found_error', message: 'not found' } });
        return;
      }
      await relay.handle(req, res);
      return;
    }

    if (path.startsWith(`${CODEX_PROXY_PREFIX}/`)) {
      await handleCodexProxy(req, res, {
        store,
        upstreamBaseUrl: options.codexUpstreamBaseUrl,
        requestMetrics,
        quotaSignal: codexQuotaSignal,
        usageSnapshotFor: (accountId) => usageMonitor.snapshotForAccount(accountId),
        relay,
        apiKeyModels: CODEX_API_KEY_MODELS,
      });
      return;
    }

    // No configuration gate here on purpose: the route is inert without a
    // Bedrock account, because the proxy resolves the device's account first
    // and refuses anything that is not one. A console with no Bedrock account
    // registered — every deployment until one is — behaves exactly as before.
    // Off means off end to end. Without this the data plane would still serve a
    // console whose UI denies the mechanism exists, and any account left behind
    // on such a console would keep working invisibly.
    if (path.startsWith(`${GEMINI_PROXY_PREFIX}/`) && !geminiEnabled) {
      sendJson(res, 404, { error: { code: 404, message: 'Gemini is not enabled on this gateway (本网关未开放 Gemini)', status: 'NOT_FOUND' } });
      return;
    }
    if (path.startsWith(`${GEMINI_PROXY_PREFIX}/`)) {
      await handleGeminiProxy(req, res, {
        store,
        guard: geminiGuard,
        tokens: geminiTokens,
        models: geminiModels,
        upstreamBaseUrl: geminiUpstreamBaseUrl,
        requestMetrics,
        fetchImpl: geminiFetch,
      });
      return;
    }

    if (path.startsWith(`${BEDROCK_PROXY_PREFIX}/`) && !bedrockEnabled) {
      sendJson(res, 404, { message: 'not found' });
      return;
    }
    if (path.startsWith(`${BEDROCK_PROXY_PREFIX}/`)) {
      await handleBedrockProxy(req, res, {
        store,
        upstreamBaseUrl: options.bedrockUpstreamBaseUrl,
        requestMetrics,
      });
      return;
    }

    // Password mode: a member reaches the member routes; anything else needs an
    // administrator, so a route added later is closed to members until it is
    // listed above, not open until somebody remembers to check.
    if (passwordMode && !publicRoute(path) && !memberRoute(req.method, path)) {
      const session = requireSession(req, res);
      if (!session) return;
      if (!isAdmin(session)) {
        if (req.method === 'GET') {
          redirect(res, `/login?next=${encodeURIComponent(`${path}${url.search}`)}`);
        } else {
          sendHtml(res, 403, messageView(
            'Administrator sign-in required',
            'Only an administrator can do this. Sign in as an administrator and try again.',
            { error: true },
          ));
        }
        return;
      }
    }

    if (path === '/onboarding.md') {
      if (req.method !== 'GET') {
        sendText(
          res,
          405,
          'method not allowed\n',
          'text/plain; charset=utf-8',
          { Allow: 'GET' },
        );
        return;
      }
      const session = requireSession(req, res);
      if (!session) return;
      const markdown = buildOnboardingMarkdown({
        consoleUrl: publicBaseUrl,
        claudeGatewayUrl,
        clientConfigVersion: CLIENT_CONFIG_VERSION,
        // No dispenser endpoint or pin: the guide is read by setup agents, and
        // handing them the address of a retired path is how new machines end
        // up on it. Codex setup goes through the web page, which issues a
        // gateway device.
        accounts: await accountsWithExternalStatus({ hidden: hiddenAccountIds(session) }),
        adminAuth,
      });
      sendText(res, 200, markdown, 'text/markdown; charset=utf-8');
      return;
    }

    if (req.method === 'GET' && path === '/metrics/chart-data') {
      const session = requireSession(req, res);
      if (!session) return;
      if (metricsReadRateLimited(session)) {
        sendJson(res, 429, { error: 'metrics_chart_rate_limited' }, { 'Retry-After': '60' });
        return;
      }
      const page = await metricsPage(url, { excludeAccountIds: hiddenAccountIds(session) });
      sendJson(res, page.error || !page.metricsAvailable ? 503 : 200, buildMetricsChartPayload(page));
      return;
    }

    if (req.method === 'GET' && path === '/docs') {
      const session = requireSession(req, res);
      if (!session) return;
      sendHtml(res, 200, docsView({
        onboardingUrl,
        claudeGatewayUrl,
        codexGatewayUrl,
        openMode,
      }));
      return;
    }

    // The third-party models tab. Off means absent: no page, no forms.
    if (path === RELAY_PROXY_PREFIX || path.startsWith(`${RELAY_PROXY_PREFIX}/`)) {
      if (!relayEnabled) {
        sendHtml(res, 404, messageView('Not found', 'The requested page does not exist.', { error: true, openMode }));
        return;
      }
      const session = requireSession(req, res);
      if (!session) return;
      if (req.method === 'GET' && path === RELAY_PROXY_PREFIX) {
        const settings = store.relaySettings();
        const chains = store.relayChains();
        const snapshot = relayCatalog.snapshot();
        const stats = await relayStats?.read() ?? null;
        const devices = new Map(store.publicDevices().map((device) => [device.id, device]));
        sendHtml(res, 200, relayView({
          settings,
          catalog: snapshot,
          chains,
          sources: summarizeRelaySources({
            stats,
            window: url.searchParams.get('window') ?? RELAY_STAT_DEFAULT_WINDOW,
            chains,
            settings,
            catalog: relayCatalog,
            balance: snapshot.balance,
            sourceStates: relay.sourceStates(),
          }),
          spend: stats
            ? summarizeRelaySpend({
              spend: stats.spend,
              price: relayPricer({ chains, settings, catalog: relayCatalog }),
              describeDevice: (id) => {
                const device = devices.get(id);
                return device ? `${device.name} · ${device.member_label}` : (id ?? '—');
              },
            })
            : null,
          usage: stats
            ? summarizeRelayDaily({ spend: stats.spend, chains, settings, catalog: relayCatalog, nowMs: stats.now_ms })
            : null,
          csrf: session.csrf,
          gatewayBaseUrl: publicBaseUrl,
          query: url.searchParams.get('q') ?? '',
          vendor: url.searchParams.get('vendor') ?? '',
          error: url.searchParams.get('error'),
          chainsOpen: url.searchParams.has('chains'),
          metricsAsset: metricsAsset ? { url: metricsAsset.url, integrity: metricsAsset.integrity } : null,
          openMode,
        }));
        return;
      }
      const action = {
        [`${RELAY_PROXY_PREFIX}/settings`]: 'settings',
        [`${RELAY_PROXY_PREFIX}/models`]: 'models',
        [`${RELAY_PROXY_PREFIX}/chain`]: 'chain',
        [`${RELAY_PROXY_PREFIX}/chain/source`]: 'source',
      }[path];
      if (req.method !== 'POST' || !action) {
        sendHtml(res, 404, messageView('Not found', 'The requested page does not exist.', { error: true, openMode }));
        return;
      }
      const form = await readForm(req).catch(() => ({}));
      if (!checkCsrf(session, form)) {
        sendHtml(res, 403, messageView('Request refused', 'Invalid CSRF token.', { error: true, openMode }));
        return;
      }
      const chainAction = action === 'chain' || action === 'source';
      try {
        const actor = actorFor(session);
        if (action === 'settings') {
          await store.setRelayPlatform({ name: form.name, baseUrl: form.base_url, apiKey: form.api_key, actor });
          relayCatalog.refresh().catch(() => {});
        } else if (action === 'models') {
          if (!['allow', 'disallow'].includes(form.op)) throw new Error('unknown action');
          await store.setRelayModelAllowed({ model: form.model, allowed: form.op === 'allow', actor });
        } else if (action === 'chain') {
          if (form.op === 'save') {
            await store.saveRelayChain({
              model: form.model,
              aliases: form.aliases,
              previousModel: form.previous_model || null,
              actor,
            });
          } else if (form.op === 'delete') {
            await store.deleteRelayChain({ model: form.model, actor });
          } else {
            throw new Error('unknown action');
          }
        } else {
          const target = { model: form.model, sourceId: form.source_id || null, actor };
          if (form.op === 'save') {
            await store.saveRelaySource({
              ...target,
              name: form.name,
              kind: form.kind,
              upstream_model: form.upstream_model,
              base_url: form.base_url,
              api_key: form.api_key,
              input_usd_per_m: form.input_usd_per_m,
              output_usd_per_m: form.output_usd_per_m,
              cached_input_usd_per_m: form.cached_input_usd_per_m,
              first_byte_timeout_s: form.first_byte_timeout_s,
              min_balance_usd: form.min_balance_usd,
            });
          } else if (form.op === 'balance') {
            await store.setRelaySourceBalance({ ...target, usd: parseRelayBalanceInput(form.balance_usd) });
          } else if (form.op === 'enable' || form.op === 'disable') {
            await store.setRelaySourceEnabled({ ...target, enabled: form.op === 'enable' });
          } else if (form.op === 'up' || form.op === 'down') {
            await store.moveRelaySource({ ...target, direction: form.op });
          } else if (form.op === 'delete') {
            await store.deleteRelaySource(target);
          } else {
            throw new Error('unknown action');
          }
        }
        redirect(res, chainAction ? `${RELAY_PROXY_PREFIX}?chains=1#relay-chains` : RELAY_PROXY_PREFIX);
      } catch (error) {
        redirect(res, `${RELAY_PROXY_PREFIX}?${chainAction ? 'chains=1&' : ''}error=${encodeURIComponent(error.message)}${chainAction ? '#relay-chains' : ''}`);
      }
      return;
    }

    if (req.method === 'GET' && path === '/admin') {
      const session = requireSession(req, res);
      if (!session) return;
      sendHtml(res, 200, adminView({
        blockRules: store.modelBlockRules(),
        codexModelRules: store.codexModelRules(),
        codexModelPreferences: store.codexModelPreferences(),
        failoverAccounts: (await accountsWithExternalStatus())
          .filter((account) => ['claude', 'codex'].includes(account.provider)),
        failoverDevices: store.publicDevices()
          .filter((device) => device.account_failover && !device.revoked_at),
        expiringExplainer: EXPIRING_QUOTA_EXPLAINER,
        expiringQuota: {
          ...store.expiringQuotaSettings(),
          updated_at: store.state.expiring_quota?.updated_at ?? null,
          updated_by: store.state.expiring_quota?.updated_by ?? null,
        },
        csrf: session.csrf,
        error: url.searchParams.get('error'),
        openMode,
        adminUsers: passwordMode ? store.adminUsers() : null,
        currentAdmin: passwordMode ? session.admin_user : null,
      }));
      return;
    }

    // Administrators (password mode only; the gate above already required one).
    const adminUserDeleteParams = routeMatch(path, '/admin/users/:username/delete');
    if (passwordMode && req.method === 'POST'
      && (path === '/admin/users' || path === '/admin/password' || adminUserDeleteParams)) {
      const session = requireSession(req, res);
      if (!session) return;
      const form = await readForm(req).catch(() => ({}));
      if (!checkCsrf(session, form)) {
        sendHtml(res, 403, messageView('Request refused', 'Invalid CSRF token.', { error: true }));
        return;
      }
      const actor = actorFor(session);
      try {
        if (path === '/admin/users') {
          await store.addAdminUser({
            username: String(form.username ?? '').trim(),
            password: String(form.password ?? ''),
            actor,
          });
        } else if (path === '/admin/password') {
          if (!await store.verifyAdminLogin(session.admin_user, String(form.current_password ?? ''))) {
            throw new Error('the current password is wrong');
          }
          await store.setAdminPassword(session.admin_user, String(form.password ?? ''), { actor });
          // Every other session of this administrator ends; this one carries on.
          session.admin_password_changed_at = store.adminUsers()
            .find((user) => user.username === session.admin_user)?.password_changed_at ?? null;
          // The new password forgets every remembered browser; this one is
          // remembered again.
          await rememberAdmin(req, res, { username: session.admin_user, identity: session.admin_identity });
        } else {
          if (adminUserDeleteParams.username === session.admin_user) {
            throw new Error('you cannot delete the administrator you are signed in as');
          }
          await store.deleteAdminUser(adminUserDeleteParams.username, { actor });
        }
        log('admin_users_changed', { actor, action: path.split('/').pop() });
        redirect(res, '/admin#administrators');
      } catch (error) {
        redirect(res, `/admin?error=${encodeURIComponent(error.message)}#administrators`);
      }
      return;
    }

    // Make an account private to some machines, or public again. When devices
    // would lose it, the first submit shows them and asks where they go.
    const restrictionParams = routeMatch(path, '/accounts/:id/restriction');
    if (req.method === 'POST' && restrictionParams) {
      const session = requireSession(req, res);
      if (!session) return;
      const form = await readForm(req).catch(() => ({}));
      if (!checkCsrf(session, form)) {
        sendHtml(res, 403, messageView('Request refused', 'Invalid CSRF token.', { error: true, openMode }));
        return;
      }
      const accountId = restrictionParams.id;
      const enabled = form.enabled === '1';
      const machineIds = Object.keys(form)
        .filter((key) => key.startsWith('machine:') && form[key] === '1')
        .map((key) => key.slice('machine:'.length));
      try {
        const plan = store.accountRestrictionPlan(accountId, { enabled, machineIds });
        // Machines enrolled with the retired dispenser take the account's
        // token straight to the provider, past every check here, so the
        // account cannot be made private while an unlisted one is live.
        if (plan.next.enabled && plan.account.external?.kind === 'codex-credential') {
          const { clients, error } = await codexClientsFor(plan.account);
          if (error) throw new Error('the Codex dispenser machine list could not be read, so the account cannot be made private');
          const stray = clients.filter((client) => !client.revoked && !plan.next.machine_ids.includes(client.machine_id));
          if (stray.length) {
            throw new Error(`revoke this account's dispenser machines first: ${stray.map((client) => client.name || client.machine_id || 'unnamed').join(', ')}`);
          }
        }
        const disconnect = form.migrate_to === '__disconnect__';
        if (plan.affected.length > 0 && !form.migrate_to) {
          const devicesById = new Map(store.publicDevices().map((device) => [device.id, device]));
          sendHtml(res, 200, accountRestrictionView({
            account: plan.account,
            machineIds: plan.next.machine_ids,
            affected: plan.affected.map((device) => devicesById.get(device.id)).filter(Boolean),
            targets: store.publicAccounts().filter((account) => (
              account.id !== accountId
              && account.provider === plan.account.provider
              && !store.failoverCandidateProblem(store.accountById(account.id))
              && plan.affected.every((device) => !store.failoverCandidateProblem(store.accountById(account.id), device))
            )),
            csrf: session.csrf,
            openMode,
          }));
          return;
        }
        const result = await store.setAccountRestriction(accountId, {
          enabled,
          machineIds,
          migrateToAccountId: disconnect ? null : (form.migrate_to || null),
          disconnect,
          actor: actorFor(session),
        });
        log('account_restriction_updated', {
          account_id: accountId,
          enabled,
          machines: machineIds.length,
          moved: result.moved.length,
          disconnected: result.disconnected.length,
          actor: actorFor(session),
        });
        // Said back on the page: a save that changed nothing visible (machines
        // ticked, account left shared) was being read as "it does not work".
        const notice = new URLSearchParams({
          notice: enabled ? 'restriction-private' : machineIds.length ? 'restriction-shared-ticked' : 'restriction-shared',
          account: result.account.alias,
          machines: String(machineIds.length),
          moved: String(result.moved.length),
          disconnected: String(result.disconnected.length),
          ...(result.target ? { target: result.target.alias } : {}),
        });
        redirect(res, `/?${notice}#account-${encodeURIComponent(accountId)}`);
      } catch (error) {
        redirect(res, `/?error=${encodeURIComponent(error.message)}`);
      }
      return;
    }

    // Quota failover, edited one step at a time from the Administration tab.
    // Like the block rules, every logged-in member may change it; the store
    // audits who did.
    const failoverEditParams = routeMatch(path, '/admin/failover/:id');
    const failoverFailbackParams = routeMatch(path, '/admin/failover/devices/:id/failback');
    if (req.method === 'POST' && (failoverEditParams || failoverFailbackParams)) {
      const session = requireSession(req, res);
      if (!session) return;
      const form = await readForm(req).catch(() => ({}));
      if (!checkCsrf(session, form)) {
        sendHtml(res, 403, messageView('Request refused', 'Invalid CSRF token.', { error: true, openMode }));
        return;
      }
      const actor = actorFor(session);
      if (failoverFailbackParams) {
        try {
          const result = await store.failbackDeviceAccount({
            deviceId: failoverFailbackParams.id,
            reason: 'returned by hand from the console',
            actor,
          });
          if (result.outcome !== 'success') {
            throw new Error('the home account cannot take the device back right now');
          }
          redirect(res, '/admin#failover-devices');
        } catch (error) {
          redirect(res, `/admin?error=${encodeURIComponent(error.message)}#failover-devices`);
        }
        return;
      }
      const accountId = failoverEditParams.id;
      const anchor = `#failover-${encodeURIComponent(accountId)}`;
      try {
        const account = store.accountById(accountId);
        if (!account) throw new Error('account not found');
        // "add:" carries what was typed into the search box: an alias or an id.
        // Everything else names the backup it acts on by id.
        const [op, ...rest] = String(form.op ?? '').split(':');
        let target = rest.join(':') || null;
        if (op === 'add') {
          const typed = String(form.add ?? '').trim();
          const match = store.state.accounts.find((entry) => entry.provider === account.provider
            && (entry.id === typed || entry.alias.toLowerCase() === typed.toLowerCase()));
          if (!typed) throw new Error('type the name of the account to add');
          if (!match) throw new Error(`no ${account.provider} account is called "${typed.slice(0, 64)}"`);
          if (match.id === account.id) throw new Error('an account cannot be its own backup');
          target = match.id;
        }
        const next = applyFailoverEdit(account.failover, {
          op,
          accountId: target,
          order: String(form.order ?? '').split(',').filter(Boolean),
        });
        await store.setAccountFailover(accountId, {
          enabled: next.enabled,
          backupAccountIds: next.backup_account_ids,
          actor,
        });
        redirect(res, `/admin${anchor}`);
      } catch (error) {
        redirect(res, `/admin?error=${encodeURIComponent(error.message)}${anchor}`);
      }
      return;
    }

    // Use expiring quota first: the settings form, and excluding an account or
    // taking it back in. Edited like the failover chains; the store audits who.
    const expiringAccountParams = routeMatch(path, '/admin/expiring-quota/accounts/:id');
    if (req.method === 'POST' && (path === '/admin/expiring-quota' || expiringAccountParams)) {
      const session = requireSession(req, res);
      if (!session) return;
      const form = await readForm(req).catch(() => ({}));
      if (!checkCsrf(session, form)) {
        sendHtml(res, 403, messageView('Request refused', 'Invalid CSRF token.', { error: true, openMode }));
        return;
      }
      const actor = actorFor(session);
      const anchor = expiringAccountParams
        ? `#expiring-${encodeURIComponent(expiringAccountParams.id)}`
        : '#expiring-quota';
      try {
        if (expiringAccountParams) {
          if (!['exclude', 'include'].includes(form.op)) throw new Error('unknown change');
          await store.setExpiringQuotaExclusion(expiringAccountParams.id, { excluded: form.op === 'exclude', actor });
        } else {
          // An unchecked checkbox is simply absent from a form submission.
          const settings = await store.setExpiringQuota({
            enabled: form.enabled === '1',
            windowHours: form.window_hours,
            startPercent: form.start_percent,
            endPercent: form.end_percent,
            holdHours: form.hold_hours,
            actor,
          });
          log('expiring_quota_updated', { enabled: settings.enabled, actor });
        }
        redirect(res, `/admin${anchor}`);
      } catch (error) {
        redirect(res, `/admin?error=${encodeURIComponent(error.message)}${anchor}`);
      }
      return;
    }

    // Model block rules. Every logged-in member may change them, as with the
    // low-quota guard; the store audits who did.
    const blockRuleParams = routeMatch(path, '/admin/model-block-rules/:id');
    const blockRuleDeleteParams = routeMatch(path, '/admin/model-block-rules/:id/delete');
    if (req.method === 'POST'
      && (path === '/admin/model-block-rules' || blockRuleParams || blockRuleDeleteParams)) {
      const session = requireSession(req, res);
      if (!session) return;
      const form = await readForm(req).catch(() => ({}));
      if (!checkCsrf(session, form)) {
        sendHtml(res, 403, messageView('Request refused', 'Invalid CSRF token.', { error: true, openMode }));
        return;
      }
      const actor = actorFor(session);
      // An unchecked checkbox is simply absent from a form submission, so
      // "off" arrives as a missing field rather than a false one.
      const fields = {
        patterns: form.patterns,
        messageZh: form.message_zh,
        messageEn: form.message_en,
        enabled: form.enabled === '1',
        actor,
      };
      try {
        if (blockRuleDeleteParams) {
          await store.deleteModelBlockRule(blockRuleDeleteParams.id, { actor });
          log('model_block_rule_deleted', { rule_id: blockRuleDeleteParams.id, actor });
        } else if (blockRuleParams) {
          const rule = await store.updateModelBlockRule(blockRuleParams.id, fields);
          log('model_block_rule_updated', { rule_id: rule.id, enabled: rule.enabled, actor });
        } else {
          const rule = await store.addModelBlockRule(fields);
          log('model_block_rule_added', { rule_id: rule.id, enabled: rule.enabled, actor });
        }
        redirect(res, '/admin');
      } catch (error) {
        redirect(res, `/admin?error=${encodeURIComponent(error.message)}`);
      }
      return;
    }

    // The Codex model policy: rules and preferences. Edited like the block
    // rules — every logged-in member may, and the store audits who did.
    const policyRuleParams = routeMatch(path, '/admin/codex-model-rules/:id');
    const policyRuleDeleteParams = routeMatch(path, '/admin/codex-model-rules/:id/delete');
    const policyPreferenceParams = routeMatch(path, '/admin/codex-model-preferences/:id');
    const policyPreferenceDeleteParams = routeMatch(path, '/admin/codex-model-preferences/:id/delete');
    if (req.method === 'POST' && (path === '/admin/codex-model-rules' || policyRuleParams || policyRuleDeleteParams
      || path === '/admin/codex-model-preferences' || policyPreferenceParams || policyPreferenceDeleteParams)) {
      const session = requireSession(req, res);
      if (!session) return;
      const form = await readForm(req).catch(() => ({}));
      if (!checkCsrf(session, form)) {
        sendHtml(res, 403, messageView('Request refused', 'Invalid CSRF token.', { error: true, openMode }));
        return;
      }
      const actor = actorFor(session);
      // An unchecked checkbox is absent from the submission, not false.
      const enabled = form.enabled === '1';
      try {
        if (policyRuleDeleteParams) {
          await store.deleteCodexModelRule(policyRuleDeleteParams.id, { actor });
          log('codex_model_rule_deleted', { id: policyRuleDeleteParams.id, actor });
        } else if (policyPreferenceDeleteParams) {
          await store.deleteCodexModelPreference(policyPreferenceDeleteParams.id, { actor });
          log('codex_model_preference_deleted', { id: policyPreferenceDeleteParams.id, actor });
        } else if (path === '/admin/codex-model-rules' || policyRuleParams) {
          const rule = await store.saveCodexModelRule(policyRuleParams?.id ?? null, {
            plan: form.plan,
            accountId: form.account_id,
            patterns: form.patterns,
            enabled,
            actor,
          });
          log('codex_model_rule_saved', { id: rule.id, enabled: rule.enabled, actor });
        } else {
          const preference = await store.saveCodexModelPreference(policyPreferenceParams?.id ?? null, {
            patterns: form.patterns,
            plans: form.plans,
            enabled,
            actor,
          });
          log('codex_model_preference_saved', { id: preference.id, enabled: preference.enabled, actor });
        }
        redirect(res, '/admin#codex-model-policy');
      } catch (error) {
        redirect(res, `/admin?error=${encodeURIComponent(error.message)}#codex-model-policy`);
      }
      return;
    }

    // Guest keys. Administrators only: none of these is a member route, so in
    // password mode the gate above has already required an administrator.
    if (req.method === 'GET' && path === '/guests') {
      const session = requireSession(req, res);
      if (!session) return;
      sendHtml(res, 200, guestsView({
        accounts: store.publicAccounts().filter((account) => (
          GUEST_PROVIDERS.includes(account.provider) && !isCodexApiKeyAccount(account)
        )),
        keys: store.publicGuestKeys(),
        csrf: session.csrf,
        error: url.searchParams.get('error'),
        publicGuest,
        relayModels: guestRelayChoices(),
        openMode,
      }));
      return;
    }
    const guestTopUpParams = routeMatch(path, '/guests/:id/top-up');
    const guestRevokeParams = routeMatch(path, '/guests/:id/revoke');
    const guestPublicParams = routeMatch(path, '/guests/:id/public');
    const guestRelayParams = routeMatch(path, '/guests/:id/relay-models');
    const guestTokenParams = routeMatch(path, '/guests/:id/token');
    const guestRotateParams = routeMatch(path, '/guests/:id/rotate');
    if (req.method === 'POST'
      && (path === '/guests' || path === '/guests/pool' || guestTopUpParams || guestRevokeParams || guestPublicParams
        || guestRelayParams || guestTokenParams || guestRotateParams)) {
      const session = requireSession(req, res);
      if (!session) return;
      const form = await readForm(req).catch(() => ({}));
      if (!checkCsrf(session, form)) {
        sendHtml(res, 403, messageView('Request refused', 'Invalid CSRF token.', { error: true, openMode }));
        return;
      }
      const actor = actorFor(session);
      try {
        if (path === '/guests/pool') {
          const account = await store.setAccountGuestPool(String(form.account_id ?? ''), {
            enabled: form.enabled === '1',
            actor,
          });
          log('account_guest_pool_updated', { account_id: account.id, enabled: form.enabled === '1', actor });
          redirect(res, '/guests#guest-pool');
        } else if (guestTopUpParams) {
          const microUsd = parseUsdAmount(form.amount);
          const key = await store.topUpGuestKey(guestTopUpParams.id, { microUsd, actor });
          log('guest_key_topped_up', { guest_key_id: key.id, micro_usd: microUsd, actor });
          redirect(res, '/guests#guest-keys');
        } else if (guestRevokeParams) {
          const key = await store.revokeGuestKey(guestRevokeParams.id, { actor });
          log('guest_key_revoked', { guest_key_id: key.id, actor });
          redirect(res, '/guests#guest-keys');
        } else if (guestRelayParams) {
          const current = store.publicGuestKeys().find((entry) => entry.id === guestRelayParams.id);
          // A model no longer enabled may stay on a key that has it, so that
          // saving the form does not silently drop it; it cannot be added.
          const models = tickedGuestRelayModels(form, current?.relay_models ?? []);
          const key = await store.setGuestKeyRelayModels(guestRelayParams.id, { models, actor });
          log('guest_key_relay_models_updated', { guest_key_id: key.id, relay_models: key.relay_models, actor });
          redirect(res, '/guests#guest-keys');
        } else if (guestTokenParams || guestRotateParams) {
          // Shown again, or replaced. Either way the page is rendered here and
          // never cached: the secret exists only in this response.
          const { key, token } = guestRotateParams
            ? await store.rotateGuestKeyToken(guestRotateParams.id, { actor })
            : await store.revealGuestKeyToken(guestTokenParams.id, { actor });
          if (!token) throw new Error('this key was issued before keys were kept; use "New key" on it to get one that can be shown');
          log(guestRotateParams ? 'guest_key_token_rotated' : 'guest_key_token_viewed', { guest_key_id: key.id, actor });
          sendHtml(res, 200, guestKeyCreatedView({
            key,
            token,
            claudeGatewayUrl,
            codexGatewayUrl,
            publicGuest,
            mode: guestRotateParams ? 'rotated' : 'viewed',
            openMode,
          }), { 'Cache-Control': 'no-store' });
        } else if (guestPublicParams) {
          const enabled = form.enabled === '1';
          const key = await store.setGuestKeyPublicAccess(guestPublicParams.id, { enabled, actor });
          log('guest_key_public_access_updated', { guest_key_id: key.id, enabled, actor });
          redirect(res, '/guests#guest-keys');
        } else {
          const accountIds = {};
          for (const provider of GUEST_PROVIDERS) {
            const id = String(form[`${provider}_account_id`] ?? '').trim();
            if (id) accountIds[provider] = id;
          }
          const { key, token } = await store.createGuestKey({
            name: String(form.name ?? '').trim(),
            budgetMicroUsd: parseUsdAmount(form.budget),
            accountIds,
            relayModels: tickedGuestRelayModels(form),
            note: String(form.note ?? '').trim(),
            publicAccess: form.public_access === '1',
            actor,
          });
          log('guest_key_created', {
            guest_key_id: key.id,
            budget_micro_usd: key.budget_micro_usd,
            providers: Object.keys(key.devices),
            relay_models: key.relay_models,
            public_access: key.public_access,
            actor,
          });
          // Rendered here rather than after a redirect: the secret exists only
          // in this response.
          sendHtml(res, 200, guestKeyCreatedView({
            key,
            token,
            claudeGatewayUrl,
            codexGatewayUrl,
            publicGuest,
            openMode,
          }), { 'Cache-Control': 'no-store' });
        }
      } catch (error) {
        redirect(res, `/guests?error=${encodeURIComponent(error.message)}`);
      }
      return;
    }

    if (req.method === 'GET' && path === '/metrics') {
      const session = requireSession(req, res);
      if (!session) return;
      if (metricsReadRateLimited(session)) {
        sendHtml(res, 429, messageView(
          'Metrics temporarily rate limited',
          'Too many metrics reads were requested. Wait one minute and try again.',
          { error: true, openMode },
        ), { 'Retry-After': '60' });
        return;
      }
      const page = await metricsPage(url, { excludeAccountIds: hiddenAccountIds(session) });
      sendHtml(res, 200, metricsView({
        ...page,
        openMode,
        metricsAsset: metricsAsset ? {
          url: metricsAsset.url,
          integrity: metricsAsset.integrity,
        } : null,
      }));
      return;
    }

    const conversationCollection = path === '/conversations'
      ? { mode: 'rounds', view: conversationSessionsView }
      : path === '/conversation-turns'
        ? { mode: 'turns', view: conversationsView }
        : null;
    if (conversationCollection && !['GET', 'POST'].includes(req.method)) {
      sendText(res, 405, 'method not allowed\n', 'text/plain; charset=utf-8', { Allow: 'GET, POST' });
      return;
    }

    if (conversationCollection && ['GET', 'POST'].includes(req.method)) {
      const session = requireSession(req, res);
      if (!session) return;
      // Filters live in the URL. This reverses an earlier decision to keep
      // search terms out of it: with results updating in place, a filter that
      // the address bar does not carry cannot survive a refresh, cannot be
      // reached with Back, and cannot be shared. The cost is that a search term
      // now appears in the URL, in browser history, and in any access log that
      // records query strings — accepted deliberately, not overlooked.
      const formUrl = new URL(path + url.search, url);
      if (req.method === 'POST') {
        let form;
        try {
          form = await readForm(req, 8 * 1024);
        } catch {
          sendText(res, 413, 'conversation filter form too large\n');
          return;
        }
        for (const [key, value] of Object.entries(form)) {
          if (typeof value === 'string') formUrl.searchParams.set(key, value);
        }
      }
      const page = conversationSearchPage(formUrl, { mode: conversationCollection.mode });
      // A browser with scripting asks for just the results region. Everything
      // else — including that same browser with scripting disabled — gets the
      // whole document from this same code path, so the two cannot drift.
      const wantsFragment = req.headers['x-fragment'] === 'conversation-results';
      sendHtml(res, page.statusCode ?? 200, conversationCollection.view({
        ...page,
        openMode,
        fragment: wantsFragment,
      }));
      return;
    }

    const sessionParams = routeMatch(path, '/conversations/session/:id');
    if (sessionParams && req.method !== 'GET') {
      sendText(res, 405, 'method not allowed\n', 'text/plain; charset=utf-8', { Allow: 'GET' });
      return;
    }
    if (req.method === 'GET' && sessionParams) {
      const adminSession = requireSession(req, res);
      if (!adminSession) return;
      const sessionId = Number(sessionParams.id);
      let result = { session: null, error: null };
      if (Number.isSafeInteger(sessionId) && sessionId > 0
        && typeof requestMetrics?.readConversationRoundSession === 'function') {
        try {
          requestMetrics.flush?.();
          const rawResult = requestMetrics.readConversationRoundSession(sessionId);
          result = rawResult && typeof rawResult === 'object' && !Array.isArray(rawResult)
            ? rawResult
            : { session: null, error: 'conversation_unavailable' };
        } catch (error) {
          log('conversation_session_read_route_failed', {
            code: error?.code ?? error?.name ?? 'unknown',
          });
          result = { session: null, error: 'conversation_unavailable' };
        }
      } else if (typeof requestMetrics?.readConversationRoundSession !== 'function') {
        result = { session: null, error: 'conversation_archive_unavailable' };
      }
      const statusCode = result?.error ? 503 : (result?.session ? 200 : 404);
      sendHtml(res, statusCode, conversationSessionDetailView({
        result,
        id: sessionParams.id,
        openMode,
      }));
      return;
    }

    const roundParams = routeMatch(path, '/conversation-rounds/:id');
    if (roundParams && req.method !== 'GET') {
      sendText(res, 405, 'method not allowed\n', 'text/plain; charset=utf-8', { Allow: 'GET' });
      return;
    }
    if (req.method === 'GET' && roundParams) {
      const session = requireSession(req, res);
      if (!session) return;
      const roundId = Number(roundParams.id);
      let result = { round: null, error: null };
      if (Number.isSafeInteger(roundId) && roundId > 0
        && typeof requestMetrics?.readConversationRound === 'function') {
        try {
          requestMetrics.flush?.();
          const rawResult = requestMetrics.readConversationRound(roundId);
          result = rawResult && typeof rawResult === 'object' && !Array.isArray(rawResult)
            ? rawResult
            : { round: null, error: 'round_unavailable' };
          if (result.round) {
            const device = store.publicDevices().find((entry) => entry.id === result.round.deviceId);
            result = {
              ...result,
              round: {
                ...result.round,
                deviceName: typeof device?.name === 'string' ? device.name : null,
              },
            };
          }
        } catch (error) {
          log('conversation_round_read_route_failed', {
            code: error?.code ?? error?.name ?? 'unknown',
          });
          result = { round: null, error: 'round_unavailable' };
        }
      } else if (typeof requestMetrics?.readConversationRound !== 'function') {
        result = { round: null, error: 'conversation_archive_unavailable' };
      }
      const statusCode = result?.error ? 503 : (result?.round ? 200 : 404);
      sendHtml(res, statusCode, conversationRoundDetailView({
        result,
        id: roundParams.id,
        openMode,
      }));
      return;
    }

    // `/conversations/:id` remains a compatibility alias for old bookmarks;
    // all newly rendered turn links use the explicit `/conversation-turns/:id`.
    const conversationParams = routeMatch(path, '/conversation-turns/:id')
      ?? routeMatch(path, '/conversations/:id');
    if (conversationParams && req.method !== 'GET') {
      sendText(res, 405, 'method not allowed\n', 'text/plain; charset=utf-8', { Allow: 'GET' });
      return;
    }
    if (req.method === 'GET' && conversationParams) {
      const session = requireSession(req, res);
      if (!session) return;
      const conversationId = Number(conversationParams.id);
      let result = { turn: null, error: null };
      if (Number.isSafeInteger(conversationId) && conversationId > 0
        && typeof requestMetrics?.readConversation === 'function') {
        try {
          requestMetrics.flush?.();
          const rawResult = requestMetrics.readConversation(conversationId);
          result = rawResult && typeof rawResult === 'object' && !Array.isArray(rawResult)
            ? rawResult
            : { turn: null, error: 'conversation_unavailable' };
        } catch (error) {
          log('conversation_read_route_failed', {
            code: error?.code ?? error?.name ?? 'unknown',
          });
          result = { turn: null, error: 'conversation_unavailable' };
        }
      } else if (typeof requestMetrics?.readConversation !== 'function') {
        result = { turn: null, error: 'conversation_archive_unavailable' };
      }
      const statusCode = result?.error ? 503 : (result?.turn ? 200 : 404);
      sendHtml(res, statusCode, conversationDetailView({
        result,
        id: conversationParams.id,
        openMode,
      }));
      return;
    }

    if (req.method === 'GET' && metricsAsset && path === metricsAsset.url) {
      // This asset is 612 KB and immutable, so compressing it per request cost
      // ~15 ms of synchronous brotli every time — on the same event loop that
      // carries the Claude proxy. Compress each encoding once and reuse it.
      const encoding = negotiateEncoding(req.headers['accept-encoding']);
      const variant = metricsAssetVariant(metricsAsset, encoding);
      res.writeHead(200, {
        ...baseHeaders(),
        'Content-Type': 'text/javascript; charset=utf-8',
        'Cache-Control': 'public, max-age=31536000, immutable',
        Vary: 'Accept-Encoding',
        // A strong validator must identify the representation, not just the
        // resource, or a revalidating cache can hand one encoding's bytes to a
        // client that asked for another.
        ETag: `"${metricsAsset.sha256}${variant.encoding ? `-${variant.encoding}` : ''}"`,
        ...(variant.encoding ? { 'Content-Encoding': variant.encoding } : {}),
        'Content-Length': variant.body.length,
      });
      res.end(req.method === 'HEAD' ? undefined : variant.body);
      return;
    }

    if (req.method === 'GET' && path.startsWith('/assets/metrics-echarts.')) {
      sendText(res, 404, 'not found\n');
      return;
    }

    if (req.method === 'GET' && path === APP_ASSET_URL) {
      // Content-addressed, so it can be cached forever: a change produces a
      // different URL rather than needing invalidation.
      const encoding = negotiateEncoding(req.headers['accept-encoding']);
      const variant = appAssetVariant(encoding);
      res.writeHead(200, {
        ...baseHeaders(),
        'Content-Type': 'text/javascript; charset=utf-8',
        'Cache-Control': 'public, max-age=31536000, immutable',
        Vary: 'Accept-Encoding',
        ETag: `"${APP_ASSET_SHA256}${variant.encoding ? `-${variant.encoding}` : ''}"`,
        ...(variant.encoding ? { 'Content-Encoding': variant.encoding } : {}),
        'Content-Length': variant.body.length,
      });
      res.end(req.method === 'HEAD' ? undefined : variant.body);
      return;
    }

    const explainer = ['GET', 'HEAD'].includes(req.method) && path.startsWith('/assets/')
      ? explainerForPath(path)
      : null;
    if (explainer) {
      sendExplainer(req, res, explainer);
      return;
    }

    // The unhashed path stays reachable so a page cached before a deploy can
    // still load its script instead of silently losing all enhancement.
    if (req.method === 'GET' && path === '/assets/app.js') {
      redirect(res, APP_ASSET_URL, { 'Cache-Control': 'no-store' });
      return;
    }

    if (req.method === 'GET' && path.startsWith('/codex-agent/')) {
      const assetName = decodeURIComponent(path.slice('/codex-agent/'.length));
      const relativePath = CODEX_AGENT_ASSETS.get(assetName);
      if (!relativePath) {
        sendText(res, 404, 'not found');
        return;
      }
      const body = codexAgentAssets[assetName];
      sendText(res, 200, body, assetName.endsWith('.json')
        ? 'application/json; charset=utf-8'
        : 'text/plain; charset=utf-8');
      return;
    }

    if (req.method === 'GET' && path === '/favicon.ico') {
      res.writeHead(204, { 'Cache-Control': 'public, max-age=86400' });
      res.end();
      return;
    }

    if (req.method === 'GET' && path === '/health') {
      sendJson(res, 200, {
        status: 'ok',
        admin_auth: adminAuth,
        client_config_version: CLIENT_CONFIG_VERSION,
        // Whether an administrator is identified at all. `tailscale` authenticates
        // one; `open` deliberately authenticates nobody, and reporting that as
        // configured would hide the only fact worth alerting on here.
        admin_configured: adminAuth === 'tailscale'
          || (passwordMode && store.adminUsers().length > 0),
      });
      return;
    }

    // Neither surviving mode has a sign-in. Answering these two paths explicitly
    // tells an operator following an old bookmark or runbook why, instead of
    // leaving them with a bare "page does not exist".
    if (passwordMode && path === '/login') {
      const session = requireSession(req, res);
      if (!session) return;
      const next = safeNext(url.searchParams.get('next'));
      if (req.method === 'GET') {
        if (isAdmin(session)) {
          redirect(res, next);
          return;
        }
        sendHtml(res, 200, adminLoginView({ csrf: session.csrf, next }));
        return;
      }
      const form = await readForm(req).catch(() => ({}));
      if (!checkCsrf(session, form)) {
        sendHtml(res, 403, messageView('Request refused', 'Invalid CSRF token.', { error: true }));
        return;
      }
      const formNext = safeNext(form.next);
      const identity = session.admin_identity;
      if (adminLoginLimited(identity)) {
        log('admin_login_rate_limited', { identity });
        sendHtml(res, 429, adminLoginView({
          csrf: session.csrf,
          next: formNext,
          error: 'Too many failed sign-ins. Wait 15 minutes and try again.',
        }), { 'Retry-After': String(ADMIN_LOGIN_FAILURE_WINDOW_MS / 1000) });
        return;
      }
      // Counted before the slow check, not after it: otherwise a burst of
      // parallel guesses all pass the limit before the first one is recorded.
      recordAdminLoginFailure(identity);
      const username = await store.verifyAdminLogin(String(form.username ?? ''), String(form.password ?? ''));
      if (!username) {
        log('admin_login_failed', { identity, username: String(form.username ?? '').slice(0, 64) });
        sendHtml(res, 401, adminLoginView({
          csrf: session.csrf,
          next: formNext,
          username: String(form.username ?? '').slice(0, 64),
          error: 'Wrong username or password.',
        }));
        return;
      }
      adminLoginFailures.delete(identity);
      replaceSession(req, res, session, { role: 'admin', adminUser: username });
      requestSessions.get(req).admin_password_changed_at = store.adminUsers()
        .find((user) => user.username === username)?.password_changed_at ?? null;
      await rememberAdmin(req, res, { username, identity });
      log('admin_login', { identity, username });
      await store.recordExternalAudit('admin_login', { username, identity }).catch(() => {});
      redirect(res, formNext);
      return;
    }

    if (passwordMode && path === '/logout') {
      const session = requireSession(req, res);
      if (!session) return;
      if (session.admin_user) log('admin_logout', { identity: session.admin_identity, username: session.admin_user });
      await forgetAdmin(req, res);
      replaceSession(req, res, session, { role: 'member' });
      redirect(res, '/');
      return;
    }

    if (path === '/login' || path === '/logout') {
      sendHtml(res, 404, messageView(
        'Not found',
        'This console has no sign-in and no session to end.',
        { error: true, openMode },
      ));
      return;
    }

    if (req.method === 'GET' && path === '/') {
      const session = requireSession(req, res);
      if (!session) return;
      const admin = isAdmin(session);
      const codex = admin ? await codexMachineReport() : { clients: [], unavailable: [] };
      const completedDraft = url.searchParams.get('draft_completed');
      sendHtml(res, 200, dashboardView({
        accounts: await accountsWithExternalStatus({ hidden: hiddenAccountIds(session) }),
        // A member's page has no administrator area, so it is given nothing
        // that only that area would show.
        adminArea: admin,
        notice: dashboardNotice(url.searchParams),
        // A member's page lists the devices on shared accounts they may move.
        memberDevices: admin ? [] : memberDeviceRows(),
        // A member may register Claude and Codex accounts and authorize the
        // ones they registered; the page lists those with their next step.
        memberCanAddAccounts: passwordMode && !admin,
        memberAccountIds: admin ? [] : store.state.accounts
          .filter((entry) => memberOwnsAccount(session, entry))
          .map((entry) => entry.id),
        devices: admin ? store.publicDevices() : [],
        // Revoked rows are carried into the page and collapsed there, rather than
        // filtered out here: they are the majority of rows over time, they are
        // why the flat list stopped being readable, and they are still the record
        // of what a machine used to hold.
        machines: admin ? store.publicMachines({ includeRevoked: true }) : [],
        deviceGroups: admin ? store.deviceGroups() : [],
        codexClients: codex.clients,
        codexUnavailable: codex.unavailable,
        csrf: session.csrf,
        adminIdentity: session.admin_identity,
        openMode,
        claudeGatewayUrl,
        onboardingUrl,
        error: url.searchParams.get('error'),
        // Carried in the URL so a filtered view is linkable and survives a
        // reload, the same way the conversation and metrics filters work.
        accountFilter: url.searchParams.get('account'),
        memberFilter: url.searchParams.get('member'),
        groupFilter: url.searchParams.get('group'),
        providerFilter: url.searchParams.get('provider'),
        bedrockEnabled,
        geminiEnabled,
        codexApiKeyEnabled,
        completedDraft: COMPLETED_DRAFTS.has(completedDraft) ? completedDraft : null,
      }));
      return;
    }

    // Retired. This used to register a machine with the token dispenser, which
    // hands it the account's access token to use against chatgpt.com directly:
    // the console never sees those turns, so nothing here can meter them or hold
    // them to the low-quota guard. Every Codex account is reachable through the
    // gateway form instead, which can.
    //
    // Refused rather than deleted so a page loaded before the change, or a
    // hand-built request, gets told where to go instead of a bare 404 -- and so
    // it cannot quietly mint another machine on the path being wound down.
    // Machines already enrolled keep pulling from the dispenser until they are
    // revoked there; that is a separate, deliberate step.
    if (req.method === 'POST' && path === '/codex/self-service') {
      log('codex_dispenser_self_service_refused', {});
      redirect(res, `/?error=${encodeURIComponent(
        'the local-credential Codex installer has been retired; use "Get Codex setup" instead',
      )}`);
      return;
    }

    if (req.method === 'POST' && path === '/self-service') {
      const session = requireSession(req, res);
      if (!session) return;
      if (!openMode && !session.admin_identity) {
        sendHtml(res, 403, messageView(
          'Tailnet identity required',
          'Self-service access requires a Tailscale user identity.',
          { error: true },
        ));
        return;
      }
      const form = await readForm(req).catch(() => ({}));
      if (!checkCsrf(session, form)) {
        sendHtml(res, 403, messageView('Request refused', 'Invalid CSRF token.', { error: true, openMode }));
        return;
      }
      try {
        if (!geminiEnabled && store.accountById(String(form.account_id ?? ''))?.provider === 'gemini') {
          throw new Error('Gemini is not enabled on this console');
        }
        const memberLabel = memberLabelFor(session, form);
        // Optional machine handle. A member enrolling several accounts from one
        // machine can type the same machine name each time to fold them into a
        // single inventory row. Hashed to satisfy the machine-id pattern and
        // scoped by member label, so two members' identical names never merge
        // into one machine — the console still never guesses this on its own.
        const machineName = String(form.machine ?? '').trim();
        const machineId = machineName
          ? createHash('sha256').update(`${memberLabel} ${machineName}`).digest('hex').slice(0, 40)
          : null;
        const result = await store.issueDeviceCredential({
          accountId: String(form.account_id ?? ''),
          memberLabel,
          deviceName: String(form.device_name ?? '').trim(),
          machineId,
          // An administrator issuing on a private account adds the machine to
          // it. A member never sees one in the form, and the store refuses a
          // crafted request even from a listed machine.
          admitMachine: isAdmin(session),
          memberVisible: passwordMode && !isAdmin(session),
        });
        sendHtml(res, 200, configuredDeviceView(result));
      } catch (error) {
        redirect(res, `/?error=${encodeURIComponent(error.message)}`);
      }
      return;
    }

    if (req.method === 'POST' && path === '/accounts') {
      const session = requireSession(req, res);
      if (!session) return;
      const form = await readForm(req).catch(() => ({}));
      if (!checkCsrf(session, form)) {
        sendHtml(res, 403, messageView('Request refused', 'Invalid CSRF token.', { error: true, openMode }));
        return;
      }
      const admin = isAdmin(session);
      try {
        const provider = String(form.provider ?? '');
        if (!['claude', 'codex', 'gemini', 'bedrock'].includes(provider)) {
          throw new Error('only Claude, Codex, Gemini and Bedrock accounts can be added in the web UI');
        }
        if (!admin) {
          // A member brings a subscription and authorizes it through OAuth. A
          // Bedrock key or an OpenAI platform key is a billing credential, and
          // stays with administrators.
          if (provider === 'bedrock') throw new Error('only an administrator can add a Bedrock account');
          if (String(form.openai_api_key ?? '').trim()) {
            throw new Error('only an administrator can add an OpenAI API key account');
          }
          const pending = store.state.accounts.filter((entry) => (
            memberOwnsAccount(session, entry) && entry.status === 'login_required'
          )).length;
          if (pending >= MEMBER_PENDING_ACCOUNT_LIMIT) {
            throw new Error(`you already have ${pending} accounts waiting for authorization; authorize one of them first`);
          }
        }
        // Hiding the form is not the same as closing the route. A console where
        // the Bedrock path is switched off must refuse the request too, or the
        // mechanism is still there for anyone who knows the field name.
        if (provider === 'bedrock' && !bedrockEnabled) {
          throw new Error('Bedrock accounts are not enabled on this console');
        }
        if (provider === 'gemini' && !geminiEnabled) {
          throw new Error('Gemini accounts are not enabled on this console');
        }
        const emailLabel = String(form.email_label ?? '').trim().toLowerCase();
        // Claude matches this email against the authorized account before storing
        // a token, so it is mandatory there. Codex treats it as an optional check,
        // and Bedrock has no owner to match — its key belongs to an AWS account,
        // not to a person who can be asked to authorize.
        if (emailLabel || provider === 'claude') {
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailLabel)) {
            throw new Error('a valid account owner email is required');
          }
        }
        // Bedrock is the one provider whose credential arrives here rather than
        // through an OAuth round trip, because there is no round trip to make:
        // the key is issued in the AWS console and pasted once. It is encrypted
        // before it is stored and is never rendered back.
        const bedrock = provider === 'bedrock'
          ? {
            region: String(form.region ?? '').trim(),
            modelId: String(form.model_id ?? '').trim(),
          }
          : null;
        const credential = provider === 'bedrock'
          ? { api_key: String(form.api_key ?? '').trim() }
          : null;
        if (provider === 'bedrock' && !credential.api_key) {
          throw new Error('a Bedrock API key is required');
        }
        // A Codex row may skip OAuth entirely by carrying an OpenAI platform key;
        // left empty, it is the usual row that waits for an owner to authorize.
        const codexApiKey = provider === 'codex' ? String(form.openai_api_key ?? '').trim() : '';
        if (codexApiKey && !codexApiKeyEnabled) {
          throw new Error('OpenAI API key accounts are not enabled on this console');
        }
        const added = await store.addAccount({
          provider,
          alias: String(form.alias ?? '').trim(),
          emailLabel,
          ...(bedrock ? { bedrock, credential } : {}),
          ...(codexApiKey ? { codexApiKey } : {}),
          createdBy: {
            role: admin ? 'admin' : 'member',
            identity: session.admin_identity ?? null,
            admin_user: admin ? session.admin_user ?? null : null,
          },
        });
        log('account_added', { account_id: added.id, provider, alias: added.alias, role: admin ? 'admin' : 'member', identity: session.admin_identity ?? null });
        // A member has nowhere else to go for the next step: send them straight
        // to the new row's authorization page.
        redirect(res, admin
          ? `/?draft_completed=${encodeURIComponent(`register-${provider}-account`)}`
          : `/accounts/${encodeURIComponent(added.id)}/${provider}-authorization`);
      } catch (error) {
        redirect(res, `/?error=${encodeURIComponent(error.message)}`);
      }
      return;
    }

    const claudeAuthorizationParams = routeMatch(path, '/accounts/:id/claude-authorization');
    if (req.method === 'GET' && claudeAuthorizationParams) {
      const session = requireSession(req, res);
      if (!session) return;
      const account = store.accountById(claudeAuthorizationParams.id);
      if (!account || account.provider !== 'claude') {
        sendHtml(res, 404, messageView('Account not found', 'Claude account was not found.', { error: true, openMode }));
        return;
      }
      if (!allowAuthorization(session, account, res)) return;
      sendHtml(res, 200, claudeAuthorizationView({
        account,
        csrf: session.csrf,
        ownerPageUrl: `${publicBaseUrl.replace(/\/$/, '')}/accounts/${encodeURIComponent(account.id)}/claude-authorization`,
        openMode,
      }));
      return;
    }

    const claudeAuthorizationStartParams = routeMatch(path, '/accounts/:id/claude-authorization/start');
    if (req.method === 'POST' && claudeAuthorizationStartParams) {
      const session = requireSession(req, res);
      if (!session) return;
      const form = await readForm(req).catch(() => ({}));
      if (!checkCsrf(session, form)) {
        sendHtml(res, 403, messageView('Request refused', 'Invalid CSRF token.', { error: true, openMode }));
        return;
      }
      const account = store.accountById(claudeAuthorizationStartParams.id);
      if (!account || account.provider !== 'claude') {
        sendHtml(res, 404, messageView('Account not found', 'Claude account was not found.', { error: true, openMode }));
        return;
      }
      if (!allowAuthorization(session, account, res)) return;
      try {
        const request = createClaudeAuthorizationRequest({ emailLabel: account.email_label });
        const flow = await store.beginClaudeAuthorization({
          accountId: account.id,
          verifier: request.verifier,
          state: request.state,
          initiatedBy: session.admin_identity ?? 'administrator',
        });
        sendHtml(res, 200, claudeAuthorizationView({
          account,
          csrf: session.csrf,
          ownerPageUrl: `${publicBaseUrl.replace(/\/$/, '')}/accounts/${encodeURIComponent(account.id)}/claude-authorization`,
          authorization: { url: request.url, expires_at: flow.expires_at },
          openMode,
        }));
      } catch (error) {
        sendHtml(res, 400, claudeAuthorizationView({
          account,
          csrf: session.csrf,
          ownerPageUrl: `${publicBaseUrl.replace(/\/$/, '')}/accounts/${encodeURIComponent(account.id)}/claude-authorization`,
          error: error.message,
          openMode,
        }));
      }
      return;
    }

    const claudeAuthorizationCompleteParams = routeMatch(path, '/accounts/:id/claude-authorization/complete');
    if (req.method === 'POST' && claudeAuthorizationCompleteParams) {
      const session = requireSession(req, res);
      if (!session) return;
      const form = await readForm(req).catch(() => ({}));
      if (!checkCsrf(session, form)) {
        sendHtml(res, 403, messageView('Request refused', 'Invalid CSRF token.', { error: true, openMode }));
        return;
      }
      const account = store.accountById(claudeAuthorizationCompleteParams.id);
      if (!account || account.provider !== 'claude') {
        sendHtml(res, 404, messageView('Account not found', 'Claude account was not found.', { error: true, openMode }));
        return;
      }
      if (!allowAuthorization(session, account, res)) return;
      try {
        const submitted = parseClaudeAuthorizationCode(form.authorization_code);
        const flow = store.claudeAuthorizationByState({
          accountId: account.id,
          state: submitted.state,
        });
        const identity = session.admin_identity ?? 'administrator';
        if (flow.initiated_by !== identity) {
          throw new Error('authorization must be completed by the same administrator who started it');
        }
        const exchanged = await claudeOauthExchange({
          code: submitted.code,
          state: submitted.state,
          verifier: flow.verifier,
        });
        await store.completeClaudeAuthorization({
          flowId: flow.id,
          accessToken: exchanged.accessToken,
          emailAddress: exchanged.emailAddress,
          expiresAt: exchanged.expiresAt,
          scope: exchanged.scope,
        });
        usageMonitor.refreshAccount(account.id).catch(() => {});
        log('claude_account_authorized', {
          account_id: account.id,
          account_alias: account.alias,
          email: exchanged.emailAddress,
          identity,
        });
        sendHtml(res, 200, messageView(
          'Claude account authorized',
          `${account.alias} is ready. Existing and new device credentials now use ${exchanged.emailAddress}.`,
          { openMode },
        ));
      } catch (error) {
        log('claude_account_authorization_failed', {
          account_id: account.id,
          account_alias: account.alias,
          identity: session.admin_identity ?? 'administrator',
          error: error.message,
        });
        sendHtml(res, 400, claudeAuthorizationView({
          account,
          csrf: session.csrf,
          ownerPageUrl: `${publicBaseUrl.replace(/\/$/, '')}/accounts/${encodeURIComponent(account.id)}/claude-authorization`,
          error: error.message,
          openMode,
        }));
      }
      return;
    }

    const geminiOauthExchange = options.geminiOauthExchange
      ?? ((input) => exchangeGeminiAuthorization({ ...input, fetchImpl: geminiFetch }));
    const geminiUserEmail = options.geminiUserEmail
      ?? ((input) => fetchGeminiUserEmail({ ...input, fetchImpl: geminiFetch }));
    const geminiDiscoverProject = options.geminiDiscoverProject
      ?? ((input) => discoverGeminiProject({ ...input, fetchImpl: geminiFetch, baseUrl: geminiUpstreamBaseUrl }));
    const geminiAccountOr404 = (id) => {
      const account = store.accountById(id);
      // Switched off, no account can be signed in again either.
      if (!account || account.provider !== 'gemini' || !geminiEnabled) {
        sendHtml(res, 404, messageView('Account not found', 'Gemini account was not found.', { error: true, openMode }));
        return null;
      }
      return account;
    };
    const geminiAuthorizationPage = (account, session, extra = {}) => {
      const pending = store.pendingCodexAuthorization({ accountId: account.id });
      return geminiAuthorizationView({
        account,
        csrf: session.csrf,
        ownerPageUrl: `${publicBaseUrl.replace(/\/$/, '')}/accounts/${encodeURIComponent(account.id)}/gemini-authorization`,
        openMode,
        ...(pending ? { authorization: { expires_at: pending.expires_at } } : {}),
        ...extra,
      });
    };

    const geminiAuthorizationParams = routeMatch(path, '/accounts/:id/gemini-authorization');
    if (req.method === 'GET' && geminiAuthorizationParams) {
      const session = requireSession(req, res);
      if (!session) return;
      const account = geminiAccountOr404(geminiAuthorizationParams.id);
      if (!account) return;
      if (!allowAuthorization(session, account, res)) return;
      sendHtml(res, 200, geminiAuthorizationPage(account, session));
      return;
    }

    const geminiAuthorizationStartParams = routeMatch(path, '/accounts/:id/gemini-authorization/start');
    if (req.method === 'POST' && geminiAuthorizationStartParams) {
      const session = requireSession(req, res);
      if (!session) return;
      const form = await readForm(req).catch(() => ({}));
      if (!checkCsrf(session, form)) {
        sendHtml(res, 403, messageView('Request refused', 'Invalid CSRF token.', { error: true, openMode }));
        return;
      }
      const account = geminiAccountOr404(geminiAuthorizationStartParams.id);
      if (!account) return;
      if (!allowAuthorization(session, account, res)) return;
      try {
        const request = createGeminiAuthorizationRequest({ emailLabel: account.email_label });
        const flow = await store.beginGeminiAuthorization({
          accountId: account.id,
          verifier: request.verifier,
          state: request.state,
          initiatedBy: session.admin_identity ?? 'administrator',
        });
        sendHtml(res, 200, geminiAuthorizationPage(account, session, {
          authorization: { url: request.url, expires_at: flow.expires_at },
        }));
      } catch (error) {
        sendHtml(res, 400, geminiAuthorizationPage(account, session, { error: error.message }));
      }
      return;
    }

    const geminiAuthorizationCompleteParams = routeMatch(path, '/accounts/:id/gemini-authorization/complete');
    if (req.method === 'POST' && geminiAuthorizationCompleteParams) {
      const session = requireSession(req, res);
      if (!session) return;
      const form = await readForm(req).catch(() => ({}));
      if (!checkCsrf(session, form)) {
        sendHtml(res, 403, messageView('Request refused', 'Invalid CSRF token.', { error: true, openMode }));
        return;
      }
      const account = geminiAccountOr404(geminiAuthorizationCompleteParams.id);
      if (!account) return;
      if (!allowAuthorization(session, account, res)) return;
      const identity = session.admin_identity ?? 'administrator';
      try {
        // Same paste rules as Codex: the whole failed localhost address, or the
        // code alone when there is exactly one live session.
        const submitted = parseCodexAuthorizationRedirect(form.authorization_code);
        const flow = submitted.state
          ? store.geminiAuthorizationByState({ accountId: account.id, state: submitted.state })
          : store.liveCodexAuthorization({ accountId: account.id });
        if (flow.initiated_by !== identity) {
          throw new Error('authorization must be completed by the same administrator who started it');
        }
        const exchanged = await geminiOauthExchange({ code: submitted.code, verifier: flow.verifier });
        const email = await geminiUserEmail({ accessToken: exchanged.accessToken });
        const expectedEmail = String(account.email_label ?? '').trim().toLowerCase();
        // Checked before onboarding, so a wrong sign-in creates nothing upstream.
        if (expectedEmail && email !== expectedEmail) {
          throw new Error(`authorized account email does not match ${expectedEmail}`);
        }
        const { projectId, plan } = await geminiDiscoverProject({ accessToken: exchanged.accessToken });
        await store.completeGeminiAuthorization({
          flowId: flow.id,
          refreshToken: exchanged.refreshToken,
          email,
          projectId,
          plan,
        });
        geminiTokens.forget(account.id);
        usageMonitor.refreshAccount(account.id).catch(() => {});
        log('gemini_account_authorized', { account_id: account.id, account_alias: account.alias, email, plan, identity });
        sendHtml(res, 200, messageView(
          'Gemini account authorized',
          `${account.alias} is ready (${email}${plan ? `, ${plan}` : ''}). Members can now get a Gemini setup from the dashboard.`,
          { openMode },
        ));
      } catch (error) {
        log('gemini_account_authorization_failed', {
          account_id: account.id,
          account_alias: account.alias,
          identity,
          error: error.message,
        });
        sendHtml(res, 400, geminiAuthorizationPage(account, session, { error: error.message }));
      }
      return;
    }

    function codexAuthorizationPage(account, session, extra = {}) {
      // A session that is still live keeps the paste box on the page, so a
      // mistyped paste costs a retry rather than a whole new trip through OpenAI.
      // Without the authorize URL, which is never persisted, only the box renders.
      const pending = store.pendingCodexAuthorization({ accountId: account.id });
      return codexAuthorizationView({
        account,
        csrf: session.csrf,
        ownerPageUrl: `${publicBaseUrl.replace(/\/$/, '')}/accounts/${encodeURIComponent(account.id)}/codex-authorization`,
        seedHome: codexSeedHomeFor(account),
        openMode,
        ...(pending ? { authorization: { expires_at: pending.expires_at } } : {}),
        ...extra,
      });
    }

    function codexAccountOr404(id) {
      const account = store.accountById(id);
      if (!account || account.provider !== 'codex') {
        sendHtml(res, 404, messageView('Account not found', 'Codex account was not found.', { error: true, openMode }));
        return null;
      }
      return account;
    }

    const codexAuthorizationParams = routeMatch(path, '/accounts/:id/codex-authorization');
    if (req.method === 'GET' && codexAuthorizationParams) {
      const session = requireSession(req, res);
      if (!session) return;
      const account = codexAccountOr404(codexAuthorizationParams.id);
      if (!account) return;
      if (!allowAuthorization(session, account, res)) return;
      sendHtml(res, 200, codexAuthorizationPage(account, session));
      return;
    }

    const codexAuthorizationStartParams = routeMatch(path, '/accounts/:id/codex-authorization/start');
    if (req.method === 'POST' && codexAuthorizationStartParams) {
      const session = requireSession(req, res);
      if (!session) return;
      const form = await readForm(req).catch(() => ({}));
      if (!checkCsrf(session, form)) {
        sendHtml(res, 403, messageView('Request refused', 'Invalid CSRF token.', { error: true, openMode }));
        return;
      }
      const account = codexAccountOr404(codexAuthorizationStartParams.id);
      if (!account) return;
      if (!allowAuthorization(session, account, res)) return;
      const targetSeedHome = codexSeedHomeFor(account);
      try {
        store.assertCodexSeedHome({ accountId: account.id, seedHome: targetSeedHome });
        // Refuse an unwritable seed home here, where nothing has been spent yet.
        // Discovering it after the exchange costs a browser login that cannot be
        // replayed, because the authorization code is single-use upstream.
        if (targetSeedHome) await assertCodexSeedHomeWritable(targetSeedHome);
        const request = createCodexAuthorizationRequest();
        const flow = await store.beginCodexAuthorization({
          accountId: account.id,
          verifier: request.verifier,
          state: request.state,
          initiatedBy: session.admin_identity ?? 'administrator',
          seedHome: targetSeedHome,
        });
        sendHtml(res, 200, codexAuthorizationPage(account, session, {
          authorization: { url: request.url, expires_at: flow.expires_at },
        }));
      } catch (error) {
        sendHtml(res, 400, codexAuthorizationPage(account, session, { error: error.message }));
      }
      return;
    }

    const codexAuthorizationCompleteParams = routeMatch(path, '/accounts/:id/codex-authorization/complete');
    if (req.method === 'POST' && codexAuthorizationCompleteParams) {
      const session = requireSession(req, res);
      if (!session) return;
      const form = await readForm(req).catch(() => ({}));
      if (!checkCsrf(session, form)) {
        sendHtml(res, 403, messageView('Request refused', 'Invalid CSRF token.', { error: true, openMode }));
        return;
      }
      const account = codexAccountOr404(codexAuthorizationCompleteParams.id);
      if (!account) return;
      if (!allowAuthorization(session, account, res)) return;
      const identity = session.admin_identity ?? 'administrator';
      try {
        const submitted = parseCodexAuthorizationRedirect(form.authorization_code);
        const flow = submitted.state
          ? store.codexAuthorizationByState({ accountId: account.id, state: submitted.state })
          : store.liveCodexAuthorization({ accountId: account.id });
        // A destination is part of the authorization session's security
        // boundary. Unpinned sessions predate that boundary and a pinned writer
        // target must still be explicitly allowed by the current process before
        // a single-use authorization code is exchanged.
        if (!Object.hasOwn(flow, 'seed_home')) {
          throw new Error('authorization session predates the current credential policy; start a fresh authorization');
        }
        const targetSeedHome = flow.seed_home ? resolvePath(flow.seed_home) : null;
        const currentlyAllowedSeedHome = codexSeedHomeFor(account);
        if (targetSeedHome && (
          !currentlyAllowedSeedHome
          || targetSeedHome !== resolvePath(currentlyAllowedSeedHome)
        )) {
          throw new Error('authorization destination is no longer permitted; start a fresh authorization');
        }
        if (flow.initiated_by !== identity) {
          throw new Error('authorization must be completed by the same administrator who started it');
        }
        const exchanged = await codexOauthExchange({
          code: submitted.code,
          verifier: flow.verifier,
        });
        const authorized = codexIdentityFrom(exchanged.idToken);
        const expectedEmail = String(account.email_label ?? '').trim().toLowerCase();
        if (expectedEmail && String(authorized.email ?? '').trim().toLowerCase() !== expectedEmail) {
          throw new Error(`authorized account email does not match ${expectedEmail}`);
        }
        const credential = buildCodexAuthJson(exchanged);
        // The code is spent upstream from here on, so the session is retired
        // whatever the seed write does, and a write that landed still binds the
        // home to this account — otherwise the next account would be allowed to
        // authorize into it and overwrite a live credential.
        let seeded = null;
        let seedFailure = null;
        if (targetSeedHome) {
          try {
            store.assertCodexSeedHome({ accountId: account.id, seedHome: targetSeedHome });
            seeded = await seedCodexCredentialHome(targetSeedHome, credential);
          } catch (error) {
            seedFailure = error;
            if (error.progress?.wroteCredential) seeded = error.progress;
          }
        }
        await store.completeCodexAuthorization({
          flowId: flow.id,
          seededHome: seeded ? targetSeedHome : null,
          expiresAt: seeded?.expiresAt ?? null,
        });
        if (seedFailure) {
          log('codex_account_seed_failed', {
            account_id: account.id,
            account_alias: account.alias,
            seeded_home: targetSeedHome,
            wrote_credential: Boolean(seeded),
            identity,
            error: seedFailure.message,
          });
          // The credential exists and the code cannot be replayed, so it is handed
          // back rather than dropped. Once it reached disk it is already safe
          // there, and re-rendering it would be exposure that buys nothing.
          sendHtml(res, 400, seeded
            ? messageView(
              'Codex credential written, publish incomplete',
              `The credential was written to ${seeded.home}, but finishing the seed failed: ${seedFailure.message}. Re-publish it with refresh-center/seed.js from that home's own credential.json.`,
              { error: true, openMode },
            )
            : codexCredentialView({
              account,
              authJson: `${JSON.stringify(credential, null, 2)}\n`,
              seedHome: codexHandoffHomeFor(account, targetSeedHome),
              error: `Nothing was written to ${targetSeedHome}: ${seedFailure.message}`,
              openMode,
            }));
          return;
        }
        log('codex_account_authorized', {
          account_id: account.id,
          account_alias: account.alias,
          email: authorized.email,
          plan: authorized.planType,
          seeded_home: targetSeedHome,
          identity,
        });
        if (seeded) {
          codexManagedRefresher?.runNow?.().catch(() => {});
          sendHtml(res, 200, messageView(
            'Codex account authorized',
            `The credential was written to ${seeded.home} and is not shown here.`,
            {
              openMode,
              i18n: 'codex-seeded-ok',
              detail: `${account.alias} → ${seeded.home}`,
            },
          ));
        } else {
          sendHtml(res, 200, codexCredentialView({
            account,
            authJson: `${JSON.stringify(credential, null, 2)}\n`,
            seedHome: codexHandoffHomeFor(account),
            openMode,
          }));
        }
      } catch (error) {
        log('codex_account_authorization_failed', {
          account_id: account.id,
          account_alias: account.alias,
          identity,
          error: error.message,
        });
        sendHtml(res, 400, codexAuthorizationPage(account, session, { error: error.message }));
      }
      return;
    }

    // The group registry: names are created, renamed and removed here so that
    // assigning a machine is a choice from a list rather than retyping.
    if (req.method === 'POST' && path === '/device-groups') {
      const session = requireSession(req, res);
      if (!session) return;
      const form = await readForm(req).catch(() => ({}));
      if (!checkCsrf(session, form)) {
        sendHtml(res, 403, messageView('Request refused', 'Invalid CSRF token.', { error: true, openMode }));
        return;
      }
      const actor = actorFor(session);
      try {
        const action = String(form.action ?? 'create');
        if (action === 'rename') {
          const renamed = await store.renameDeviceGroup(form.group, form.name);
          log('device_group_renamed', { group: String(form.group ?? ''), renamed_to: renamed, actor });
        } else if (action === 'delete') {
          const result = await store.deleteDeviceGroup(form.group);
          log('device_group_deleted', {
            group: result.group,
            members_released: result.membersReleased,
            actor,
          });
        } else {
          const created = await store.createDeviceGroup(form.name);
          log('device_group_created', { group: created, actor });
        }
        redirect(res, '/');
      } catch (error) {
        redirect(res, `/?error=${encodeURIComponent(error.message)}`);
      }
      return;
    }

    const deviceGroupsParams = routeMatch(path, '/devices/:id/groups');
    if (req.method === 'POST' && deviceGroupsParams) {
      const session = requireSession(req, res);
      if (!session) return;
      const body = await readBody(req).catch(() => '');
      const form = Object.fromEntries(new URLSearchParams(body));
      if (!checkCsrf(session, form)) {
        sendHtml(res, 403, messageView('Request refused', 'Invalid CSRF token.', { error: true, openMode }));
        return;
      }
      try {
        // A multi-select repeats the field, which Object.fromEntries collapses
        // to the last one; the raw parameters are the only complete answer.
        const wanted = new URLSearchParams(body).getAll('groups');
        const groups = await store.setDeviceGroups(deviceGroupsParams.id, wanted);
        log('device_groups_set', {
          device_id: deviceGroupsParams.id,
          groups,
          actor: actorFor(session),
        });
        redirect(res, '/');
      } catch (error) {
        redirect(res, `/?error=${encodeURIComponent(error.message)}`);
      }
      return;
    }


    const codexGuardParams = routeMatch(path, '/accounts/:id/codex-model-guard');
    if (req.method === 'POST' && codexGuardParams) {
      const session = requireSession(req, res);
      if (!session) return;
      const form = await readForm(req).catch(() => ({}));
      if (!checkCsrf(session, form)) {
        sendHtml(res, 403, messageView('Request refused', 'Invalid CSRF token.', { error: true, openMode }));
        return;
      }
      try {
        await store.setCodexModelGuard(codexGuardParams.id, {
          // An unchecked checkbox is simply absent from a form submission, so
          // "off" arrives as a missing field rather than a false one.
          enabled: form.enabled === '1',
          thresholdPercent: form.threshold_percent,
          actor: actorFor(session),
        });
        redirect(res, '/');
      } catch (error) {
        redirect(res, `/?error=${encodeURIComponent(error.message)}`);
      }
      return;
    }

    // Administrators only: not among the routes memberRoute opens to members.
    const claudeReserveParams = routeMatch(path, '/accounts/:id/claude-reserve');
    if (req.method === 'POST' && claudeReserveParams) {
      const session = requireSession(req, res);
      if (!session) return;
      const form = await readForm(req).catch(() => ({}));
      if (!checkCsrf(session, form)) {
        sendHtml(res, 403, messageView('Request refused', 'Invalid CSRF token.', { error: true, openMode }));
        return;
      }
      // Ticked chips: a machine by its handle, a credential issued before
      // handles existed by its device id.
      const ticked = (prefix) => Object.keys(form)
        .filter((key) => key.startsWith(prefix) && form[key] === '1')
        .map((key) => key.slice(prefix.length));
      try {
        await store.setClaudeReserve(claudeReserveParams.id, {
          enabled: form.enabled === '1',
          thresholdPercent: form.threshold_percent,
          exemptMachineIds: ticked('machine:'),
          exemptDeviceIds: ticked('device:'),
          actor: actorFor(session),
        });
        redirect(res, `/#account-${encodeURIComponent(claudeReserveParams.id)}`);
      } catch (error) {
        redirect(res, `/?error=${encodeURIComponent(error.message)}`);
      }
      return;
    }

    const geminiGuardParams = routeMatch(path, '/accounts/:id/gemini-guard');
    if (req.method === 'POST' && geminiGuardParams) {
      const session = requireSession(req, res);
      if (!session) return;
      const form = await readForm(req).catch(() => ({}));
      if (!checkCsrf(session, form)) {
        sendHtml(res, 403, messageView('Request refused', 'Invalid CSRF token.', { error: true, openMode }));
        return;
      }
      try {
        await store.setGeminiGuard(geminiGuardParams.id, form, { actor: actorFor(session) });
        redirect(res, `/#account-${encodeURIComponent(geminiGuardParams.id)}`);
      } catch (error) {
        redirect(res, `/?error=${encodeURIComponent(error.message)}`);
      }
      return;
    }

    const codexCreditGuardParams = routeMatch(path, '/accounts/:id/codex-credit-guard');
    if (req.method === 'POST' && codexCreditGuardParams) {
      const session = requireSession(req, res);
      if (!session) return;
      const form = await readForm(req).catch(() => ({}));
      if (!checkCsrf(session, form)) {
        sendHtml(res, 403, messageView('Request refused', 'Invalid CSRF token.', { error: true, openMode }));
        return;
      }
      try {
        await store.setCodexCreditGuard(codexCreditGuardParams.id, {
          // An unchecked checkbox is absent from the form, not false.
          enabled: form.enabled === '1',
          actor: actorFor(session),
        });
        redirect(res, '/');
      } catch (error) {
        redirect(res, `/?error=${encodeURIComponent(error.message)}`);
      }
      return;
    }
    const failoverParams = routeMatch(path, '/accounts/:id/failover');
    if (req.method === 'POST' && failoverParams) {
      const session = requireSession(req, res);
      if (!session) return;
      const form = await readForm(req).catch(() => ({}));
      if (!checkCsrf(session, form)) {
        sendHtml(res, 403, messageView('Request refused', 'Invalid CSRF token.', { error: true, openMode }));
        return;
      }
      try {
        // One select per slot, in order; an empty slot is simply skipped.
        const backupAccountIds = [1, 2, 3, 4, 5, 6, 7, 8]
          .map((slot) => form[`backup_${slot}`])
          .filter((id) => typeof id === 'string' && id);
        await store.setAccountFailover(failoverParams.id, {
          // An unchecked checkbox is absent from the form, not false.
          enabled: form.enabled === '1',
          backupAccountIds,
          actor: actorFor(session),
        });
        redirect(res, '/');
      } catch (error) {
        redirect(res, `/?error=${encodeURIComponent(error.message)}`);
      }
      return;
    }
    const codexResetParams = routeMatch(path, '/accounts/:id/codex-reset');
    if (req.method === 'POST' && codexResetParams) {
      const session = requireSession(req, res);
      if (!session) return;
      const form = await readForm(req).catch(() => ({}));
      if (!checkCsrf(session, form)) {
        sendHtml(res, 403, messageView('Request refused', 'Invalid CSRF token.', { error: true, openMode }));
        return;
      }
      const actor = actorFor(session);
      const accountId = codexResetParams.id;
      const account = store.accountById(accountId);
      const refuse = (code, message) => {
        log('codex_reset_refused', { account_id: accountId, actor, code });
        redirect(res, `/?error=${encodeURIComponent(message)}`);
      };
      if (!account || account.provider !== 'codex') {
        refuse('not_codex', 'that account is not a Codex account');
        return;
      }
      let credential;
      try {
        credential = await readPublishedCodexCredential(account);
      } catch (error) {
        refuse(error?.code ?? 'credential_unavailable', 'the account credential could not be read');
        return;
      }
      if (credential.expiresAtMs <= Date.now()) {
        refuse('credential_expired', 'the account credential has expired');
        return;
      }

      // Re-read from upstream rather than trusting the hourly snapshot the
      // button was rendered from. That snapshot can be nearly an hour old, and
      // the whole point of the quota rule is that a credit is only spent on an
      // account that is actually out of quota right now.
      let liveUsage;
      try {
        liveUsage = await fetchCodexUsage({
          accessToken: credential.accessToken,
          accountId: credential.accountId,
        });
      } catch (error) {
        refuse(error?.code ?? 'usage_unavailable', 'the account quota could not be read, so nothing was spent');
        return;
      }
      const eligibility = codexResetEligibility(account, liveUsage);
      if (!eligibility.eligible) {
        refuse(eligibility.reason, eligibility.reason === 'quota_not_low'
          ? `that account still has ${eligibility.remainingPercent}% quota left; a reset credit is only spent below ${CODEX_RESET_QUOTA_CEILING}%`
          : 'that account is not eligible for a reset credit right now');
        return;
      }

      let credit;
      try {
        const listed = await listCodexResetCredits({
          accessToken: credential.accessToken,
          accountId: credential.accountId,
        });
        credit = usableResetCredit(listed.credits);
      } catch (error) {
        refuse(error?.code ?? 'credits_unavailable', 'the account\'s reset credits could not be listed');
        return;
      }
      if (!credit) {
        refuse('no_usable_credit', 'no spendable reset credit is available on that account');
        return;
      }

      // Recorded before the call, not after: if the response never arrives,
      // this is the only record of which credit was staked and under which
      // idempotency key, and it is what a human needs to reconcile by hand.
      const redeemRequestId = randomUUID();
      await store.recordExternalAudit('codex_reset_credit_redeem_started', {
        account_id: account.id,
        credit_id: credit.id,
        redeem_request_id: redeemRequestId,
        remaining_percent: eligibility.remainingPercent,
        actor,
      }).catch(() => {});
      log('codex_reset_started', {
        account_id: account.id,
        credit_id: credit.id,
        redeem_request_id: redeemRequestId,
        remaining_percent: eligibility.remainingPercent,
        actor,
      });

      try {
        await consumeCodexResetCredit({
          accessToken: credential.accessToken,
          accountId: credential.accountId,
          creditId: credit.id,
          redeemRequestId,
        });
      } catch (error) {
        const code = error instanceof CodexResetError ? error.code : 'redeem_failed';
        // Never retried here, automatically or otherwise. A timeout or a dropped
        // connection cannot be distinguished from a redemption that succeeded,
        // and a second attempt under a fresh id is how one click spends two
        // credits.
        const ambiguous = ['upstream_timeout', 'upstream_unreachable'].includes(code);
        await store.recordExternalAudit('codex_reset_credit_redeem_failed', {
          account_id: account.id,
          credit_id: credit.id,
          redeem_request_id: redeemRequestId,
          code,
          ambiguous,
          actor,
        }).catch(() => {});
        log('codex_reset_failed', {
          account_id: account.id,
          credit_id: credit.id,
          redeem_request_id: redeemRequestId,
          code,
          ambiguous,
          actor,
        });
        redirect(res, `/?error=${encodeURIComponent(ambiguous
          ? `the reset request did not complete cleanly (${code}); it was NOT retried, and whether the credit was spent must be checked before trying again`
          : `the reset credit could not be redeemed (${code})`)}`);
        return;
      }

      await store.recordExternalAudit('codex_reset_credit_redeemed', {
        account_id: account.id,
        credit_id: credit.id,
        redeem_request_id: redeemRequestId,
        actor,
      }).catch(() => {});
      log('codex_reset_completed', {
        account_id: account.id,
        credit_id: credit.id,
        redeem_request_id: redeemRequestId,
        actor,
      });
      // The panel reads the snapshot, so refresh it before the redirect or the
      // page the operator lands on still shows the account at its limit.
      await usageMonitor.refreshAccount?.(account.id).catch?.(() => {});
      redirect(res, '/?reset=ok');
      return;
    }

    const fableResetParams = routeMatch(path, '/accounts/:id/claude-fable-reset');
    if (req.method === 'POST' && fableResetParams) {
      const session = requireSession(req, res);
      if (!session) return;
      const form = await readForm(req).catch(() => ({}));
      if (!checkCsrf(session, form)) {
        sendHtml(res, 403, messageView('Request refused', 'Invalid CSRF token.', { error: true, openMode }));
        return;
      }
      const actor = actorFor(session);
      const accountId = fableResetParams.id;
      const account = store.accountById(accountId);
      const refuse = (code, message) => {
        log('claude_fable_reset_refused', { account_id: accountId, actor, code });
        redirect(res, `/?error=${encodeURIComponent(message)}`);
      };
      if (!account || account.provider !== 'claude') {
        refuse('not_claude', 'that account is not a Claude account');
        return;
      }
      let oauthToken;
      try {
        oauthToken = store.accountCredential(account.id)?.oauth_token;
      } catch {
        oauthToken = null;
      }
      if (!oauthToken) {
        refuse('credential_unavailable', 'the account credential could not be read');
        return;
      }

      // Re-read from upstream rather than trusting the hourly snapshot the
      // button was rendered from: the grant list, the usage it would give back,
      // and any cooldown can all have changed since, including by someone using
      // a reset on claude.ai directly.
      let live;
      let organizationUuid;
      try {
        live = await fetchFableResetStatus({ oauthToken });
        organizationUuid = await fetchClaudeOrganizationUuid({ oauthToken });
      } catch (error) {
        refuse(error?.code ?? 'status_unavailable', 'the account\'s reset status could not be read, so nothing was used');
        return;
      }
      const eligibility = fableResetEligibility(account, live.resets);
      if (!eligibility.eligible) {
        refuse(eligibility.reason, {
          no_resets: 'that account has no limit reset left',
          cooldown: 'that account\'s limit resets are cooling down; try again later',
          not_usable_now: 'none of that account\'s limit resets can be used right now',
          nothing_to_restore: 'that account has no Fable usage this week for a reset to give back, so nothing was used',
        }[eligibility.reason] ?? 'that account is not eligible for a limit reset right now');
        return;
      }
      const { grant } = eligibility;

      // Recorded before the call: if the response never arrives, this is the
      // only record of which grant was staked under which request id.
      const requestId = randomUUID().replace(/-/g, '');
      const staked = {
        account_id: account.id,
        grant_id: grant.id,
        request_id: requestId,
        fable_used_percent: live.fable_used,
        weekly_used_percent: live.weekly_used,
        five_hour_used_percent: live.five_hour_used,
        resets_available: eligibility.available,
        actor,
      };
      await store.recordExternalAudit('claude_fable_reset_started', staked).catch(() => {});
      log('claude_fable_reset_started', staked);

      let claim;
      try {
        claim = await claimFableReset({ oauthToken, organizationUuid, grantId: grant.id, requestId });
      } catch (error) {
        const code = error instanceof ClaudeFableResetError ? error.code : 'claim_failed';
        // Never retried, automatically or otherwise: a timeout or a dropped
        // connection cannot be told apart from a reset that was used.
        const ambiguous = ['upstream_timeout', 'upstream_unreachable'].includes(code);
        const failure = { account_id: account.id, grant_id: grant.id, request_id: requestId, code, ambiguous, actor };
        await store.recordExternalAudit('claude_fable_reset_failed', failure).catch(() => {});
        log('claude_fable_reset_failed', failure);
        redirect(res, `/?error=${encodeURIComponent(ambiguous
          ? `the reset request did not complete cleanly (${code}); it was NOT retried, and whether the reset was used must be checked before trying again`
          : `the limit reset could not be used (${code})`)}`);
        return;
      }

      const outcome = {
        account_id: account.id,
        grant_id: grant.id,
        request_id: requestId,
        result: claim.result,
        reason: claim.reason,
        resets_left: claim.resets_left,
        cleared: claim.cleared,
        actor,
      };
      if (claim.result !== 'reset') {
        await store.recordExternalAudit('claude_fable_reset_declined', outcome).catch(() => {});
        log('claude_fable_reset_declined', outcome);
        await usageMonitor.refreshAccount?.(account.id).catch?.(() => {});
        redirect(res, `/?error=${encodeURIComponent(`Anthropic did not apply the reset (${claim.result}${claim.reason ? `: ${claim.reason}` : ''})`)}`);
        return;
      }
      await store.recordExternalAudit('claude_fable_reset_used', outcome).catch(() => {});
      log('claude_fable_reset_completed', outcome);
      await usageMonitor.refreshAccount?.(account.id).catch?.(() => {});
      redirect(res, '/?reset=ok');
      return;
    }

    const codexPasteParams = routeMatch(path, '/accounts/:id/codex-authorization/paste');
    if (req.method === 'POST' && codexPasteParams) {
      const session = requireSession(req, res);
      if (!session) return;
      // The body is a credential, so it is never read with the default cap that
      // would silently truncate it into something unparseable.
      const form = await readForm(req, 256 * 1024).catch(() => ({}));
      if (!checkCsrf(session, form)) {
        sendHtml(res, 403, messageView('Request refused', 'Invalid CSRF token.', { error: true, openMode }));
        return;
      }
      const account = codexAccountOr404(codexPasteParams.id);
      if (!account) return;
      if (!allowAuthorization(session, account, res)) return;
      const identity = session.admin_identity ?? 'administrator';
      const targetSeedHome = codexSeedHomeFor(account);
      try {
        if (!targetSeedHome) {
          throw new Error('no Codex credential home is configured, so there is nowhere to write this');
        }
        const { credential, identity: authorized } = parseCodexAuthJson(form.credential_json);
        const expectedEmail = String(account.email_label ?? '').trim().toLowerCase();
        if (expectedEmail && String(authorized.email ?? '').trim().toLowerCase() !== expectedEmail) {
          throw new Error(`the pasted credential belongs to a different account than ${expectedEmail}`);
        }
        store.assertCodexSeedHome({ accountId: account.id, seedHome: targetSeedHome });
        const seeded = await seedCodexCredentialHome(targetSeedHome, credential);
        await store.recordCodexSeed({
          accountId: account.id,
          seededHome: targetSeedHome,
          expiresAt: seeded?.expiresAt ?? null,
          actor: identity,
        });
        log('codex_credential_pasted', {
          account_id: account.id,
          account_alias: account.alias,
          email: authorized.email,
          plan: authorized.planType,
          seeded_home: targetSeedHome,
          identity,
        });
        sendHtml(res, 200, messageView(
          'Codex credential stored',
          `The credential was written to ${seeded.home} and is not shown here. Any refresh quarantine on that home has been cleared.`,
          { openMode, detail: `${account.alias} → ${seeded.home}` },
        ));
        codexManagedRefresher?.runNow?.().catch(() => {});
      } catch (error) {
        // The message is shape-only by construction, so it is safe to render and
        // to log. The credential itself is never in either.
        log('codex_credential_paste_failed', {
          account_id: account.id,
          account_alias: account.alias,
          identity,
          error: error.message,
        });
        sendHtml(res, 400, codexAuthorizationPage(account, session, { error: error.message }));
      }
      return;
    }

    const enrollmentParams = routeMatch(path, '/accounts/:id/enrollments');
    if (req.method === 'POST' && enrollmentParams) {
      const session = requireSession(req, res);
      if (!session) return;
      const form = await readForm(req).catch(() => ({}));
      if (!checkCsrf(session, form)) {
        sendHtml(res, 403, messageView('Request refused', 'Invalid CSRF token.', { error: true, openMode }));
        return;
      }
      try {
        const account = store.accountById(enrollmentParams.id);
        if (!account) throw new Error('account not found');
        if (account.provider !== 'claude') throw new Error('Codex enrollment remains on the existing client agent');
        const { code } = await store.createEnrollment({
          accountId: account.id,
          memberLabel: form.member_label,
        });
        const link = `${publicBaseUrl.replace(/\/$/, '')}/enroll/${code}`;
        sendHtml(res, 200, enrollmentCreatedView({
          account,
          memberLabel: form.member_label,
          link,
          openMode,
        }));
      } catch (error) {
        redirect(res, `/?error=${encodeURIComponent(error.message)}`);
      }
      return;
    }

    // Deleting an account takes two steps: GET shows what the deletion would do,
    // POST does it once the alias is typed back. The store checks the alias and
    // computes the effects; this route deliberately does not re-derive either,
    // because two copies of a "safe to delete" test drift apart.
    const deleteAccountParams = routeMatch(path, '/accounts/:id/delete');
    function accountDeletePage(id, session, error = null) {
      return accountDeleteView({
        plan: store.accountDeletionPlan(id),
        accounts: store.publicAccounts(),
        csrf: session.csrf,
        error,
        openMode,
      });
    }
    if (req.method === 'GET' && deleteAccountParams) {
      const session = requireSession(req, res);
      if (!session) return;
      if (!store.accountById(deleteAccountParams.id)) {
        sendHtml(res, 404, messageView('Not found', 'Account not found.', { error: true, openMode }));
        return;
      }
      sendHtml(res, 200, accountDeletePage(deleteAccountParams.id, session));
      return;
    }
    if (req.method === 'POST' && deleteAccountParams) {
      const session = requireSession(req, res);
      if (!session) return;
      const form = await readForm(req).catch(() => ({}));
      if (!checkCsrf(session, form)) {
        sendHtml(res, 403, messageView('Request refused', 'Invalid CSRF token.', { error: true, openMode }));
        return;
      }
      try {
        await store.deleteAccount(deleteAccountParams.id, {
          confirmAlias: form.confirm_alias,
          actor: actorFor(session),
        });
        redirect(res, '/');
      } catch (error) {
        if (!store.accountById(deleteAccountParams.id)) {
          redirect(res, `/?error=${encodeURIComponent(error.message)}`);
          return;
        }
        // Back to the same page, so a mistyped alias costs a retype, not a hunt.
        sendHtml(res, 400, accountDeletePage(deleteAccountParams.id, session, error.message));
      }
      return;
    }

    // Filing a legacy issuance under a machine. CSRF-protected like revoke and
    // delete, and refusing rather than half-doing it: the store writes one absent
    // field or nothing at all, and this route will not name a machine that does
    // not already exist.
    const mergeMachineParams = routeMatch(path, '/devices/:id/machine');
    if (req.method === 'POST' && mergeMachineParams) {
      const session = requireSession(req, res);
      if (!session) return;
      const form = await readForm(req).catch(() => ({}));
      if (!checkCsrf(session, form)) {
        sendHtml(res, 403, messageView('Request refused', 'Invalid CSRF token.', { error: true, openMode }));
        return;
      }
      try {
        // Either a new machine, named here and hashed the way /self-service
        // hashes one, or an existing handle the dashboard listed.
        const machineName = String(form.machine_name ?? '').trim();
        const device = machineName
          ? store.publicDevices().find((entry) => entry.id === mergeMachineParams.id)
          : null;
        if (machineName && !DEVICE_NAME_PATTERN.test(machineName)) {
          throw new Error('machine name must use letters, numbers, dots, underscores, or hyphens');
        }
        const machineId = machineName
          ? createHash('sha256').update(`${device?.member_label ?? ''} ${machineName}`).digest('hex').slice(0, 40)
          : String(form.machine_id ?? '').trim();
        const codex = machineName ? null : await codexMachineReport();
        if (!machineName && !knownMachineIds(codex.clients).has(machineId)) {
          // Including the case where the handle is real but lives only in a
          // dispenser home that has become unreadable since the page rendered.
          // Refusing is recoverable; writing an unverifiable handle is not.
          throw new Error('no such machine is currently listed; reload the dashboard and choose one of the machines it shows');
        }
        const { changed } = await store.mergeDeviceIntoMachine({
          deviceId: mergeMachineParams.id,
          machineId,
        });
        log('device_machine_merged', {
          device_id: mergeMachineParams.id,
          machine_id: machineId,
          identity: actorFor(session),
          // A repeat submission is success with nothing written; say which it was.
          changed,
        });
        redirect(res, '/');
      } catch (error) {
        redirect(res, `/?error=${encodeURIComponent(error.message)}`);
      }
      return;
    }

    if (req.method === 'POST' && path === '/devices/account') {
      const session = requireSession(req, res);
      if (!session) return;
      const form = await readForm(req).catch(() => ({}));
      if (!checkCsrf(session, form)) {
        sendHtml(res, 403, messageView('Request refused', 'Invalid CSRF token.', { error: true, openMode }));
        return;
      }
      const actor = actorFor(session);
      const fromAccountId = String(form.from_account_id ?? '');
      try {
        // The count the operator was looking at. The store refuses if the set
        // has changed since, so a bulk move can never be bigger than what was
        // on screen.
        const declared = Number(form.expected_count);
        const summary = await store.bulkConfigureDeviceAccount({
          fromAccountId: fromAccountId || null,
          memberLabel: String(form.member_label ?? '') || null,
          group: String(form.group ?? '') || null,
          selectedAccountId: String(form.selected_account_id ?? ''),
          expectedCount: Number.isSafeInteger(declared) && declared >= 0 ? declared : null,
          actor,
          actorType: 'console',
        });
        log('device_account_bulk_configured', {
          from_account_id: fromAccountId || null,
          member_label: String(form.member_label ?? '') || null,
          to_account_id: summary.targetAccountId,
          switched: summary.switched.length,
          skipped: summary.skipped.length,
          actor,
        });
        const target = store.accountById(summary.targetAccountId);
        const detail = summary.skipped.length
          ? `${summary.skipped.length} left alone: ${summary.skipped.map((entry) => entry.reason).join('; ')}`
          : null;
        sendHtml(res, 200, messageView(
          'Accounts switched',
          `${summary.switched.length} credential(s) moved to ${target?.alias ?? summary.targetAccountId}.`,
          { openMode, detail },
        ));
      } catch (error) {
        const back = new URLSearchParams();
        if (fromAccountId) back.set('account', fromAccountId);
        if (form.member_label) back.set('member', String(form.member_label));
        if (form.group) back.set('group', String(form.group));
        back.set('error', error.message);
        redirect(res, `/?${back}`);
      }
      return;
    }

    // A member moves a device between shared accounts, and nothing else: not
    // onto or off a private account, not revoked. Members share one tailnet
    // identity here, so "their own" device cannot be told apart; the limit is
    // what keeps that harmless.
    const memberSwitchParams = routeMatch(path, '/member/devices/:id/account');
    if (req.method === 'POST' && memberSwitchParams) {
      const session = requireSession(req, res);
      if (!session) return;
      const form = await readForm(req).catch(() => ({}));
      if (!checkCsrf(session, form)) {
        sendHtml(res, 403, messageView('Request refused', 'Invalid CSRF token.', { error: true, openMode }));
        return;
      }
      try {
        const device = store.publicDevices().find((entry) => (
          entry.id === memberSwitchParams.id && !entry.revoked_at && entry.member_visible === true
        ));
        if (!device) throw new Error('device not found');
        const current = store.accountById(device.selected_account_id ?? device.account_id);
        const target = store.accountById(String(form.selected_account_id ?? ''));
        if (!current || isRestrictedAccount(current) || !target || isRestrictedAccount(target)) {
          throw new Error('only devices on shared accounts can be moved here, and only to a shared account');
        }
        if (target.provider !== current.provider) throw new Error('choose an account of the same kind');
        const summary = await store.configureDeviceAccount({
          deviceId: device.id,
          selectedAccountId: target.id,
          actor: `member:${session.admin_identity ?? 'anonymous'}`,
          actorType: 'console',
        });
        log('device_account_configured', {
          device_id: summary.device_id,
          selected_account_id: summary.selected_account_id,
          actor: `member:${session.admin_identity ?? 'anonymous'}`,
        });
        redirect(res, `/?${new URLSearchParams({ notice: 'member-switched', device: device.name, target: target.alias })}#member-devices`);
      } catch (error) {
        redirect(res, `/?error=${encodeURIComponent(error.message)}#member-devices`);
      }
      return;
    }

    // Administrator only (the gate above): whether the member page lists it.
    const memberVisibleParams = routeMatch(path, '/devices/:id/member-visible');
    if (req.method === 'POST' && memberVisibleParams) {
      const session = requireSession(req, res);
      if (!session) return;
      const form = await readForm(req).catch(() => ({}));
      if (!checkCsrf(session, form)) {
        sendHtml(res, 403, messageView('Request refused', 'Invalid CSRF token.', { error: true, openMode }));
        return;
      }
      try {
        await store.setDeviceMemberVisible(memberVisibleParams.id, form.visible === '1', { actor: actorFor(session) });
        redirect(res, `/#device-${encodeURIComponent(memberVisibleParams.id)}`);
      } catch (error) {
        redirect(res, `/?error=${encodeURIComponent(error.message)}`);
      }
      return;
    }

    const switchAccountParams = routeMatch(path, '/devices/:id/account');
    if (req.method === 'POST' && switchAccountParams) {
      const asyncJson = expectsAsyncJson(req, 'account-switch');
      const session = requireSession(req, res);
      if (!session) return;
      const form = await readForm(req).catch(() => ({}));
      if (!checkCsrf(session, form)) {
        if (asyncJson) sendJson(res, 403, { ok: false, error: 'invalid_csrf' });
        else sendHtml(res, 403, messageView('Request refused', 'Invalid CSRF token.', { error: true, openMode }));
        return;
      }
      const actor = actorFor(session);
      try {
        const summary = await store.configureDeviceAccount({
          deviceId: switchAccountParams.id,
          selectedAccountId: String(form.selected_account_id ?? ''),
          actor,
          actorType: 'console',
        });
        log('device_account_configured', {
          device_id: summary.device_id,
          machine_id: summary.machine_id,
          original_account_id: summary.original_account_id,
          selected_account_id: summary.selected_account_id,
          actor,
        });
        if (asyncJson) {
          const provider = summary.account.provider;
          const accountOptions = store.publicAccounts()
            .filter((account) => (
              account.provider === provider
              && accountUsableByDevice(account, { machine_id: summary.machine_id })
              && account.status !== 'disabled'
              && (!account.expires_at || Date.parse(account.expires_at) > Date.now())
              && (provider !== 'codex' || isCodexGatewayAccount(account))
            ))
            .map((account) => ({
              id: account.id,
              alias: account.alias,
              status: account.status,
              active_devices: account.active_devices,
            }));
          const accountById = new Map(accountOptions.map((account) => [account.id, account]));
          const allowedAccounts = summary.allowed_account_ids
            .map((id) => accountById.get(id))
            .filter(Boolean)
            .map(({ id, alias, status }) => ({ id, alias, status }));
          sendJson(res, 200, {
            ok: true,
            device_id: summary.device_id,
            selected_account_id: summary.selected_account_id,
            account: {
              id: summary.account.id,
              alias: summary.account.alias,
              status: summary.account.status,
            },
            allowed_accounts: allowedAccounts,
            account_options: accountOptions.map(({ id, alias, status }) => ({ id, alias, status })),
            account_device_counts: accountOptions
              .map(({ id, active_devices }) => ({ id, active_devices })),
          });
        } else {
          redirect(res, '/');
        }
      } catch (error) {
        log('device_account_configuration_failed', {
          device_id: switchAccountParams.id,
          actor,
          code: error.code ?? error.name ?? 'unknown',
        });
        if (asyncJson) {
          const code = String(error.code ?? '');
          const status = code === 'ACCOUNT_NOT_ALLOWED' || code === 'ACCOUNT_RESTRICTED'
            ? 403
            : (code === 'ACCOUNT_UNAVAILABLE' || code.startsWith('DEVICE_') ? 409 : 500);
          sendJson(res, status, {
            ok: false,
            error: code === 'ACCOUNT_RESTRICTED' ? 'account_restricted' : 'account_switch_failed',
          });
        } else {
          redirect(res, `/?error=${encodeURIComponent(restrictedSwitchMessage(error, form.selected_account_id))}`);
        }
      }
      return;
    }

    const revokeParams = routeMatch(path, '/devices/:id/revoke');
    if (req.method === 'POST' && revokeParams) {
      const session = requireSession(req, res);
      if (!session) return;
      const form = await readForm(req).catch(() => ({}));
      if (!checkCsrf(session, form)) {
        sendHtml(res, 403, messageView('Request refused', 'Invalid CSRF token.', { error: true, openMode }));
        return;
      }
      try {
        await store.revokeDevice(revokeParams.id);
        redirect(res, '/');
      } catch (error) {
        redirect(res, `/?error=${encodeURIComponent(error.message)}`);
      }
      return;
    }

    const redeemParams = routeMatch(path, '/enroll/:code');
    if (req.method === 'GET' && redeemParams) {
      const enrollment = store.enrollmentByCode(redeemParams.code);
      const account = enrollment ? store.accountById(enrollment.account_id) : null;
      if (!enrollment || !account || enrollment.used_at || Date.parse(enrollment.expires_at) <= Date.now()) {
        sendHtml(res, 410, messageView('Enrollment unavailable', 'This enrollment link is invalid, expired, or already used.', { error: true, openMode }));
        return;
      }
      sendHtml(res, 200, enrollmentView({
        account,
        memberLabel: enrollment.member_label,
        code: redeemParams.code,
        openMode,
      }));
      return;
    }

    if (req.method === 'POST' && redeemParams) {
      const form = await readForm(req).catch(() => ({}));
      try {
        const result = await store.redeemEnrollment({
          code: redeemParams.code,
          deviceName: String(form.device_name ?? '').trim(),
        });
        sendHtml(res, 200, configuredDeviceView(result));
      } catch (error) {
        const enrollment = store.enrollmentByCode(redeemParams.code);
        const account = enrollment ? store.accountById(enrollment.account_id) : null;
        if (!enrollment || !account || enrollment.used_at) {
          sendHtml(res, 410, messageView('Enrollment unavailable', error.message, { error: true, openMode }));
        } else {
          sendHtml(res, 400, enrollmentView({
            account,
            memberLabel: enrollment.member_label,
            code: redeemParams.code,
            error: error.message,
            openMode,
          }));
        }
      }
      return;
    }

    sendHtml(res, 404, messageView('Not found', 'The requested page does not exist.', { error: true, openMode }));
  }

  // One request's exception must not end the process: unhandled, the rejection
  // takes every proxied session down with it (a malformed /codex-agent/%E0 did).
  async function safeHandler(req, res) {
    try {
      await handler(req, res);
    } catch (error) {
      log('request_handler_failed', { code: error?.code ?? error?.name ?? 'unknown' });
      if (!res.headersSent) {
        sendText(res, 500, 'internal error\n', 'text/plain; charset=utf-8');
      } else {
        res.destroy();
      }
    }
  }

  // The public listener's handler. Its checks come first; what passes them is
  // handled exactly as the same request on the tailnet would be.
  const publicGuestHandler = publicGuest
    ? createPublicGuestHandler({
      settings: publicGuest,
      dispatch: handler,
      describeKey: (token) => describeGuestKey(token, { publicEntrance: true }),
      log,
    })
    : null;
  const safePublicHandler = publicGuestHandler
    ? async (req, res) => {
      try {
        await publicGuestHandler(req, res);
      } catch (error) {
        log('public_guest_handler_failed', { code: error?.code ?? error?.name ?? 'unknown' });
        if (!res.headersSent) sendText(res, 500, 'internal error\n', 'text/plain; charset=utf-8');
        else res.destroy();
      }
    }
    : null;

  let server;
  if (options.server) {
    server = options.server(safeHandler);
  } else if (options.tls) {
    server = https.createServer(options.tls, safeHandler);
  } else {
    server = http.createServer(safeHandler);
  }
  const closeServer = server.close.bind(server);
  const drainBackgroundRefreshes = () => stopBackgroundRefreshes().catch((error) => {
    log('background_refresh_close_failed', { code: error?.code ?? error?.name ?? 'unknown' });
  });
  server.close = (callback) => {
    // Stop recheck scheduling synchronously, then drain again after active
    // requests finish so no recheck can enqueue another account refresh.
    drainBackgroundRefreshes();
    const closeCallback = typeof callback === 'function'
      ? (...args) => { drainBackgroundRefreshes().then(() => callback(...args)); }
      : callback;
    return closeServer(closeCallback);
  };
  server.once('close', () => {
    clearInterval(cleanupTimer);
    clearInterval(exhaustionRecheckTimer);
    clearInterval(apiSpendTimer);
    clearInterval(relayStatsTimer);
    usageMonitor.stop?.();
    relayCatalog?.stop();
    codexManagedRefresher?.stop?.();
    try {
      const closing = metricsQueryService?.close?.();
      if (closing && typeof closing.then === 'function') {
        closing.catch((error) => log('metrics_query_worker_close_failed', {
          code: error?.code ?? error?.name ?? 'unknown',
        }));
      }
    } catch (error) {
      log('metrics_query_worker_close_failed', { code: error?.code ?? error?.name ?? 'unknown' });
    }
    try {
      const closing = requestMetrics?.close?.();
      if (closing && typeof closing.then === 'function') {
        closing.catch((error) => log('metrics_close_failed', {
          code: error?.code ?? error?.name ?? 'unknown',
        }));
      }
    } catch (error) {
      log('metrics_close_failed', { code: error?.code ?? error?.name ?? 'unknown' });
    }
  });
  // sessionCount is exposed only so a test can prove the map stays bounded.
  return {
    server,
    store,
    handler,
    publicGuest,
    publicHandler: safePublicHandler,
    usageMonitor,
    requestMetrics,
    metricsQueryService,
    metricsInitFailed,
    sessionCount: () => sessions.size,
  };
}

async function main() {
  const homeLock = await acquireHomeLock(HOME, { role: 'server' });
  let server;
  let publicServer = null;
  let shuttingDown = false;
  let releasePromise;
  const releaseHomeLock = () => {
    releasePromise ??= homeLock.release();
    return releasePromise;
  };
  const releaseAndExit = async () => {
    try {
      await releaseHomeLock();
    } catch (error) {
      console.error(error.stack ?? error.message);
    }
    process.exit(0);
  };
  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    const deadline = setTimeout(releaseAndExit, SHUTDOWN_DEADLINE_MS);
    if (publicServer?.listening) {
      publicServer.close();
      publicServer.closeIdleConnections?.();
    }
    if (server?.listening) {
      server.close(() => {
        clearTimeout(deadline);
        releaseAndExit();
      });
    } else {
      clearTimeout(deadline);
      releaseAndExit();
    }
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  try {
    const tls = TLS_CERT && TLS_KEY
      ? {
          cert: await readFile(TLS_CERT),
          key: await readFile(TLS_KEY),
          minVersion: 'TLSv1.2',
        }
      : null;
    if (!tls && BIND !== '127.0.0.1' && BIND !== '::1') {
      throw new Error('refusing non-loopback bind without CREDENTIAL_CONSOLE_TLS_CERT and _TLS_KEY');
    }
    const created = await createCredentialConsole({ tls });
    ({ server } = created);
    const metricsEnabled = Boolean(created.requestMetrics);
    // Keep the D-013 event name stable for existing log monitors; its detail now
    // covers the P6 conversation disclosure as well as the P2/P5 metadata rows.
    log('privacy_metadata_recording', {
      enabled: metricsEnabled,
      detail: metricsEnabled
        ? 'proxied Claude request metadata, including four provider-reported token counts, is stored; hook-enabled Claude profiles permanently store exact Claude user-submitted prompts and final visible assistant responses as paired rounds visible to every console member; reliable pairing requires Claude Code 2.1.196+; these synchronous command hooks never deny or terminate Claude but a failed delivery may add bounded delay; legacy bounded API request/response fragments remain in a separate diagnostic archive and are not represented as human conversations; in open mode anyone on the tailnet who can reach the console can read both archives with no identity and no reading audit; member labels are self-entered and unverified and must not be used for accountability or billing; hook events are device-asserted and do not authenticate a human; Codex traffic is not captured'
        : 'request metadata and Claude API-turn capture are unavailable, so requests and captured API text are not currently being stored',
    });
    server.once('close', () => {
      releaseHomeLock().catch((error) => console.error(error.stack ?? error.message));
    });
    if (ADMIN_AUTH === 'open') {
      log('admin_auth_open', {
        detail: 'no console authentication; reachability is the entire authorization boundary',
      });
    }
    if (created.publicHandler) {
      // Loopback only, always: the TLS proxy on the public address is the one
      // thing meant to reach it.
      publicServer = http.createServer(created.publicHandler);
      publicServer.on('error', (error) => {
        log('public_guest_listen_failed', { code: error?.code ?? error?.name ?? 'unknown' });
      });
      server.once('close', () => {
        if (publicServer?.listening) publicServer.close();
      });
      publicServer.listen(created.publicGuest.port, '127.0.0.1', () => {
        log('public_guest_listening', {
          bind: '127.0.0.1',
          port: created.publicGuest.port,
          public_url: created.publicGuest.url,
        });
      });
    }
    server.listen(PORT, BIND, () => {
      const address = server.address();
      const boundPort = typeof address === 'object' && address ? address.port : PORT;
      log('credential_console_listening', {
        bind: BIND,
        port: boundPort,
        public_url: process.env.CREDENTIAL_CONSOLE_PUBLIC_URL
          ?? `https://127.0.0.1:${boundPort}`,
        tls: Boolean(tls),
      });
    });
  } catch (error) {
    await homeLock.release();
    throw error;
  }
}

if (process.argv[1] && new URL(import.meta.url).pathname === process.argv[1]) {
  main().catch((error) => {
    console.error(error.stack ?? error.message);
    process.exitCode = 1;
  });
}
