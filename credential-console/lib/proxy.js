import { isPublicEntrance } from './public-guest.js';
import { ACCOUNT_RESTRICTED_MESSAGE } from './account-restriction.js';
import { servingAccountHeaders, servingAccountPlan } from './serving-account.js';
import http from 'node:http';
import https from 'node:https';
import { performance } from 'node:perf_hooks';
import { Transform } from 'node:stream';
import { refuseAfterDraining, sendJson } from './http.js';
import { deviceToken } from './device-auth.js';
import { createRequestMetadataTee, REQUEST_METADATA_PREFIX_BYTES } from './request-metadata.js';
import { createCaptureBudget, CAPTURE_MEMORY_AMPLIFICATION } from './capture-budget.js';
import { displayPromptText } from './prompt-display.js';
import { CLAUDE_SESSION_ID_PATTERN } from './store.js';
import {
  createCompositeResponseObserver,
  createResponseObservationTee,
} from './response-observation.js';
import {
  RESPONSE_CONTENT_MAX_BYTES,
  createResponseContentAssembler,
} from './response-content.js';
import { createResponseUsageParser } from './response-usage.js';
import {
  createModelGateTail,
  createModelJudge,
  modelHeadRefusal,
  readModelPrefix,
} from './model-gate.js';
import {
  MODEL_POLICY_UNCHECKABLE_MESSAGE,
  anyModelBlockRuleEnabled,
  modelBlockMessage,
} from './model-block-rules.js';
import {
  beginFailover,
  claudeModelFamily,
  claudeQuotaRejection,
  claudeRateLimitHeaders,
  quotaExhaustion,
  sendCachedRefusal,
} from './account-failover.js';
import { claudeQuotaSignal } from './claude-quota-signal.js';
import { claudeReserveHold, claudeReserveMessage } from './claude-reserve.js';
import {
  GUEST_CLAUDE_USAGE_LIMITS,
  chargeGuestRequest,
  guestBudgetMessage,
  guestRelayOnlyMessage,
  isGuestDevice,
  isGuestRelayOnlyDevice,
} from './guest-keys.js';

/**
 * The body a replayed refusal carries: the shape the Messages API refuses
 * with. Claude Code decides what to tell the user from the
 * `anthropic-ratelimit-unified-*` headers kept alongside it, not from this.
 */
const CLAUDE_REFUSAL_BODY = Buffer.from(JSON.stringify({
  type: 'error',
  error: { type: 'rate_limit_error', message: 'This account\'s usage limit has been reached; it resets at the time in the rate-limit headers.' },
}));

const ALLOWED_PATHS = new Set([
  '/v1/messages',
  '/v1/messages/count_tokens',
  '/v1/models',
]);
const MAX_REQUEST_BYTES = 32 * 1024 * 1024;
// Shared across every in-flight request in this process: a per-request limit
// bounds one capture, not the sum of them.
export const captureBudget = createCaptureBudget();
// Cap one capture at what the shared pool could ever admit. Allowing a larger
// prefix does not capture anything extra — a body over this size drains the
// whole pool chunk by chunk, is refused near the end, discards what it built,
// and blocks every concurrent capture while it does so.
export const CONVERSATION_PREFIX_BYTES = Math.min(
  MAX_REQUEST_BYTES,
  Math.floor(captureBudget.maxBytes() / CAPTURE_MEMORY_AMPLIFICATION),
);
export const AUTH_FAILURE_LIMIT = { windowMs: 60_000, max: 30 };
/**
 * Parse an optional per-device cap from the environment.
 *
 * Unset, empty, `0`, or anything that is not a positive integer means no cap.
 *
 * Both per-device gateway caps are off by default. The concurrency cap used to
 * be a fixed 8, shared by the Claude, Codex, and Bedrock routes of one device;
 * an agent fanning out sub-agents crossed it routinely, and on the Singapore
 * console it produced over ten thousand 429s in two weeks. The request budget
 * used to be a fixed 120 per minute, and once concurrency was uncapped it was
 * the next wall the same agents would reach. Each knob exists only so an
 * operator can put a ceiling back without a code deploy if one device ever
 * threatens the host. Failed-authentication limiting by source IP is separate
 * and unaffected.
 *
 * @param {string|undefined} value
 * @returns {number} a positive integer, or Infinity for "no cap"
 */
function parseOptionalDeviceCap(value) {
  const text = String(value ?? '').trim();
  if (!/^\d+$/.test(text)) return Number.POSITIVE_INFINITY;
  const limit = Number(text);
  return Number.isSafeInteger(limit) && limit > 0 ? limit : Number.POSITIVE_INFINITY;
}

export const parseDeviceConcurrencyLimit = parseOptionalDeviceCap;
export const parseDeviceRequestLimit = parseOptionalDeviceCap;

export const DEVICE_REQUEST_LIMIT = {
  windowMs: 60_000,
  max: parseDeviceRequestLimit(process.env.CREDENTIAL_CONSOLE_DEVICE_REQUEST_LIMIT_PER_MINUTE),
};
export const DEVICE_CONCURRENCY_LIMIT = parseDeviceConcurrencyLimit(
  process.env.CREDENTIAL_CONSOLE_DEVICE_CONCURRENCY_LIMIT,
);
export const authFailures = new Map();
export const deviceRequests = new Map();
export const deviceConcurrency = new Map();

export function passthroughCounter({ maxBytes = null } = {}) {
  let bytes = 0;
  const stream = new Transform({
    transform(chunk, encoding, callback) {
      bytes += chunk.length;
      if (maxBytes !== null && bytes > maxBytes) {
        const error = new Error('request body too large');
        error.code = 'ERR_REQUEST_BODY_TOO_LARGE';
        callback(error);
        return;
      }
      callback(null, chunk);
    },
  });
  return { stream, bytes: () => bytes };
}

export function unavailableUsage() {
  return {
    inputTokens: null,
    cacheCreationInputTokens: null,
    cacheReadInputTokens: null,
    outputTokens: null,
    usageState: 'unavailable',
  };
}

export function responseUsageFormat(contentType) {
  const mediaType = String(contentType ?? '').split(';', 1)[0].trim().toLowerCase();
  if (mediaType === 'text/event-stream') return 'sse';
  if (mediaType === 'application/json' || mediaType.endsWith('+json')) return 'json';
  return null;
}

export function usageObserver(parser) {
  return {
    write(chunk) {
      const state = parser.push(chunk).parseState;
      return !['invalid', 'limit', 'truncated'].includes(state);
    },
    end() { parser.finish(); },
    abort() { parser.finish({ truncated: true }); },
    snapshot() { return parser.snapshot(); },
  };
}

export function safeUsageSnapshot(observation) {
  let snapshot;
  try {
    snapshot = observation?.snapshot?.();
  } catch {
    return unavailableUsage();
  }
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
    return unavailableUsage();
  }
  const token = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : null);
  const usage = {
    inputTokens: token(snapshot.inputTokens),
    cacheCreationInputTokens: token(snapshot.cacheCreationInputTokens),
    cacheReadInputTokens: token(snapshot.cacheReadInputTokens),
    outputTokens: token(snapshot.outputTokens),
    usageState: ['unavailable', 'partial', 'complete'].includes(snapshot.usageState)
      ? snapshot.usageState
      : 'unavailable',
  };
  const known = [
    usage.inputTokens,
    usage.cacheCreationInputTokens,
    usage.cacheReadInputTokens,
    usage.outputTokens,
  ].some((value) => value !== null);
  if (!known) return unavailableUsage();
  if (usage.usageState === 'complete'
    && (usage.inputTokens === null || usage.outputTokens === null)) {
    usage.usageState = 'partial';
  } else if (usage.usageState === 'unavailable') {
    usage.usageState = 'partial';
  }
  return usage;
}

export function safeConversationResponse(observation) {
  let snapshot;
  try {
    snapshot = observation?.snapshot?.();
  } catch {
    return { responseText: '', responseState: 'unavailable', responseBytes: 0 };
  }
  if (!snapshot || typeof snapshot.text !== 'string') {
    return { responseText: '', responseState: 'unavailable', responseBytes: 0 };
  }
  const responseBytes = Buffer.byteLength(snapshot.text, 'utf8');
  if (responseBytes > RESPONSE_CONTENT_MAX_BYTES) {
    return { responseText: '', responseState: 'unavailable', responseBytes: 0 };
  }
  const unavailableReasons = new Set([
    'global_budget',
    'unsupported_encoding',
    'decode_error',
    'invalid_utf8',
    'invalid_text',
    'protocol_invalid',
    'observer_write_error',
    'observer_end_error',
  ]);
  const limitReasons = new Set(['raw_limit', 'decoded_limit']);
  let responseState = 'incomplete';
  if (snapshot.truncated === true || limitReasons.has(snapshot.reason)) responseState = 'truncated';
  else if (unavailableReasons.has(snapshot.reason)) responseState = 'unavailable';
  else if (snapshot.status === 'complete') responseState = 'complete';
  return { responseText: snapshot.text, responseState, responseBytes };
}

function claudeSessionId(headers) {
  const value = headers?.['x-claude-code-session-id'];
  return typeof value === 'string' && CLAUDE_SESSION_ID_PATTERN.test(value)
    ? value
    : null;
}

export function threadKeyForRequest(store, deviceId, sessionId) {
  if (!sessionId) return null;
  const derive = typeof store?.threadKeyForSession === 'function'
    ? store.threadKeyForSession
    : store?.conversationThreadKey;
  if (typeof derive !== 'function') return null;
  try {
    const threadKey = derive.call(store, { version: 1, deviceId, sessionId });
    return typeof threadKey === 'string' && /^[0-9a-f]{64}$/.test(threadKey)
      ? threadKey
      : null;
  } catch {
    // Invalid client correlation input must degrade to an ungrouped turn.  In
    // particular, never put the rejected session id into a log line.
    return null;
  }
}

export function log(event, detail = {}) {
  console.log(JSON.stringify({ at: new Date().toISOString(), event, ...detail }));
}

export function enqueueMetricSafely(requestMetrics, row, { accountId, deviceId, conversation = null }) {
  if (!requestMetrics?.enqueueRequest && !requestMetrics?.enqueueCompletion) return;
  try {
    const result = conversation && typeof requestMetrics.enqueueCompletion === 'function'
      ? requestMetrics.enqueueCompletion({ metrics: row, conversation })
      : requestMetrics.enqueueRequest?.(row);
    if (result && typeof result.then === 'function') {
      result.catch((error) => log('metrics_enqueue_failed', {
        account_id: accountId,
        device_id: deviceId,
        code: error?.code ?? error?.name ?? 'unknown',
      }));
    }
  } catch (error) {
    log('metrics_enqueue_failed', {
      account_id: accountId,
      device_id: deviceId,
      code: error?.code ?? error?.name ?? 'unknown',
    });
  }
}

export function sourceIp(req) {
  const peer = req.socket.remoteAddress ?? 'unknown';
  const loopback = peer === '127.0.0.1' || peer === '::1' || peer === '::ffff:127.0.0.1';
  if (!loopback) return peer;
  return String(req.headers['x-forwarded-for'] ?? peer).split(',')[0].trim();
}

export function rateLimited(bucket, key, limit) {
  // An uncapped budget needs no bookkeeping: counting would only grow the map.
  if (limit.max === Number.POSITIVE_INFINITY) return false;
  const now = Date.now();
  const record = bucket.get(key);
  if (!record || now - record.since > limit.windowMs) {
    bucket.set(key, { since: now, count: 1 });
    return false;
  }
  record.count += 1;
  return record.count > limit.max;
}

setInterval(() => {
  const now = Date.now();
  for (const [key, record] of authFailures) {
    if (now - record.since > AUTH_FAILURE_LIMIT.windowMs) authFailures.delete(key);
  }
  for (const [key, record] of deviceRequests) {
    if (now - record.since > DEVICE_REQUEST_LIMIT.windowMs) deviceRequests.delete(key);
  }
}, 60_000).unref();

function forwardHeaders(headers) {
  const allowed = [
    'accept',
    'accept-encoding',
    'anthropic-beta',
    'anthropic-version',
    'content-length',
    'content-type',
    'user-agent',
    'x-claude-code-agent-id',
    'x-claude-code-parent-agent-id',
    'x-claude-code-session-id',
  ];
  return Object.fromEntries(
    allowed
      .filter((name) => headers[name] !== undefined)
      .map((name) => [name, headers[name]]),
  );
}

// The subscription quota headers, forwarded whole. Claude Code reads them to
// tell "your usage limit is reached, resets at 3am" from a transient server
// limit; without them every exhausted-quota 429 was shown as "Server is
// temporarily limiting requests (not your usage limit)" and retried. They
// describe the account's allowance and nothing else — no credential, nothing
// about other members' requests.
const CLAUDE_QUOTA_HEADER_PREFIX = 'anthropic-ratelimit-unified-';

function responseHeaders(headers) {
  const allowed = [
    'content-encoding',
    'content-type',
    'request-id',
    'retry-after',
    'x-request-id',
  ];
  const forwarded = Object.fromEntries(
    allowed
      .filter((name) => headers[name] !== undefined)
      .map((name) => [name, headers[name]]),
  );
  for (const [name, value] of Object.entries(headers)) {
    if (name.startsWith(CLAUDE_QUOTA_HEADER_PREFIX) && value !== undefined) forwarded[name] = value;
  }
  return forwarded;
}

export async function handleClaudeProxy(req, res, {
  store,
  upstreamBaseUrl = 'https://api.anthropic.com',
  requestMetrics = null,
  metadataTeeFactory = createRequestMetadataTee,
  responseObservationFactory = createResponseObservationTee,
  responseUsageParserFactory = createResponseUsageParser,
  responseContentAssemblerFactory = createResponseContentAssembler,
  usageSnapshotFor = () => null,
  exhaustion = quotaExhaustion,
  quotaSignal = claudeQuotaSignal,
  relay = null,
  // Gemini turns inside a Claude Code session (`/model gemini-...`); see
  // gemini-anthropic.js. Consulted before the relay, on the same body head.
  geminiBridge = null,
}) {
  const requestUrl = new URL(req.url, 'https://credential-console.invalid');
  const upstreamPath = requestUrl.pathname.slice('/claude'.length);
  if ((req.method === 'GET' || req.method === 'HEAD') && upstreamPath === '/api/hello') {
    sendJson(res, 200, { message: 'hello' });
    return;
  }

  const token = deviceToken(req);
  const publicEntrance = isPublicEntrance(req);
  const device = token ? store.deviceByToken(token, 'claude', { publicEntrance }) : null;
  if (!device) {
    const ip = sourceIp(req);
    if (rateLimited(authFailures, ip, AUTH_FAILURE_LIMIT)) {
      log('claude_proxy_auth_rate_limited', { ip });
      sendJson(
        res,
        429,
        { type: 'error', error: { type: 'rate_limit_error', message: 'too many authentication failures' } },
        { 'Retry-After': '60' },
      );
      return;
    }
    log('claude_proxy_auth_failed', { ip });
    sendJson(res, 401, { type: 'error', error: { type: 'authentication_error', message: 'unauthorized' } });
    return;
  }


  // A guest key with third-party models and no Claude account answers here as
  // a device that reaches those models and nothing else.
  if (isGuestRelayOnlyDevice(device)) {
    if (relay && req.method === 'POST' && upstreamPath === '/v1/messages') {
      const relayed = await relay.intercept(req, res, { device, kind: 'messages', path: upstreamPath });
      if (relayed.handled) return;
    }
    log('claude_proxy_guest_relay_only_refused', { device_id: device.id, guest_key_id: device.guest_key_id, path: upstreamPath });
    refuseAfterDraining(req, res, () => sendJson(res, 403, {
      type: 'error',
      error: { type: 'permission_error', message: guestRelayOnlyMessage(store.guestRelayModels?.(device) ?? []) },
    }, { 'x-should-retry': 'false' }), { limitBytes: MAX_REQUEST_BYTES });
    return;
  }

  // A turn naming an allowed third-party model goes to that platform instead
  // of to an account. Any other turn carries on below, with the bytes read to
  // find out put back in front of the body by the gate code.
  // A guest key's turn goes to a third-party platform only for a model its
  // key names; the relay judges that, and charges the key for it.
  const guestDevice = isGuestDevice(device);
  let relayPrefix = null;
  if (geminiBridge && !guestDevice) {
    const bridged = await geminiBridge.intercept(req, res, { device, path: upstreamPath });
    if (bridged.handled) return;
    relayPrefix = bridged.prefix;
  }
  if (relay && upstreamPath === '/v1/messages') {
    const relayed = await relay.intercept(req, res, { device, kind: 'messages', path: upstreamPath, prefix: relayPrefix });
    if (relayed.handled) return;
    relayPrefix = relayed.prefix;
  }

  const authenticatedAtMs = Date.now();
  const authenticatedAtMonotonic = performance.now();
  let accountId = device.account_id;
  let account = null;
  let accountResolutionError = null;
  try {
    if (typeof store.resolveDeviceAccount === 'function') {
      const resolved = store.resolveDeviceAccount(device);
      accountId = resolved.effective_account_id;
      account = resolved.account;
    } else {
      account = store.accountById(device.account_id);
    }
  } catch (error) {
    accountResolutionError = error;
    if (typeof device.selected_account_id === 'string' && device.selected_account_id) {
      accountId = device.selected_account_id;
    }
  }
  const recordRejected = (statusCode, outcome = 'rejected', extra = {}) => {
    enqueueMetricSafely(requestMetrics, {
      startedAtMs: authenticatedAtMs,
      method: req.method ?? 'UNKNOWN',
      path: upstreamPath,
      deviceId: device.id,
      machineId: device.machine_id ?? null,
      memberLabel: device.member_label,
      accountId,
      accountAlias: account?.alias ?? 'unavailable',
      model: null,
      stream: null,
      statusCode,
      outcome,
      ttfbMs: null,
      durationMs: Math.max(0, Math.round(performance.now() - authenticatedAtMonotonic)),
      requestBytes: 0,
      responseBytes: 0,
      upstreamRequestId: null,
      ...unavailableUsage(),
      ...extra,
    }, { accountId, deviceId: device.id });
  };
  if (accountResolutionError) {
    log('claude_proxy_device_account_invalid', {
      device_id: device.id,
      account_id: accountId,
      code: accountResolutionError.code ?? accountResolutionError.name ?? 'unknown',
    });
    if (accountResolutionError.code === 'ACCOUNT_RESTRICTED') {
      recordRejected(403);
      sendJson(res, 403, { type: 'error', error: { type: 'permission_error', message: ACCOUNT_RESTRICTED_MESSAGE } });
      return;
    }
    recordRejected(503);
    sendJson(res, 503, {
      type: 'error',
      error: { type: 'api_error', message: 'device account configuration unavailable' },
    });
    return;
  }
  if (!account || account.provider !== 'claude' || account.status === 'disabled') {
    recordRejected(403);
    sendJson(res, 403, { type: 'error', error: { type: 'permission_error', message: 'account unavailable' } });
    return;
  }
  if (account.expires_at && Date.parse(account.expires_at) <= Date.now()) {
    recordRejected(503);
    sendJson(res, 503, { type: 'error', error: { type: 'authentication_error', message: 'account credential expired' } });
    return;
  }

  if (!ALLOWED_PATHS.has(upstreamPath)) {
    recordRejected(404);
    sendJson(res, 404, { type: 'error', error: { type: 'not_found_error', message: 'unsupported gateway path' } });
    return;
  }

  // A guest key whose allowance is spent is refused here, before the body is
  // read or anything is sent. Only inference is refused, as it is all that is
  // charged. 403, not 429: Claude Code prints a permission error at once,
  // where it would retry a rate limit.
  if (guestDevice && upstreamPath === '/v1/messages') {
    const budget = typeof store.guestKeyBudget === 'function' ? store.guestKeyBudget(device) : null;
    if (!budget || budget.exhausted) {
      log('claude_proxy_guest_budget_exhausted', {
        account_id: account.id,
        device_id: device.id,
        guest_key_id: device.guest_key_id,
        spent_micro_usd: budget?.spentMicroUsd ?? null,
        budget_micro_usd: budget?.budgetMicroUsd ?? null,
      });
      recordRejected(403, 'guest_budget_exhausted');
      refuseAfterDraining(req, res, () => {
        sendJson(res, 403, {
          type: 'error',
          error: {
            type: 'permission_error',
            message: guestBudgetMessage({
              name: budget?.name ?? device.name,
              budgetMicroUsd: budget?.budgetMicroUsd ?? 0,
              revoked: !budget || budget.revoked,
            }),
          },
        }, { 'x-should-retry': 'false', 'x-gateway-guest-budget': 'exhausted', Connection: 'close' });
      }, { limitBytes: MAX_REQUEST_BYTES });
      return;
    }
  }

  // The console-wide model block rules, evaluated before anything is acquired.
  // Only an inference call is judged — counting tokens against a blocked model
  // costs nothing and refusing it would only break the client's bookkeeping —
  // and with no rule switched on the body is not touched at all.
  const blockRules = upstreamPath === '/v1/messages' && typeof store.modelBlockRules === 'function'
    ? store.modelBlockRules()
    : [];
  const judge = createModelJudge({ rules: blockRules });
  const refusalBody = (refusal) => ({
    type: 'error',
    error: {
      type: 'permission_error',
      message: refusal.code === 'model_blocked'
        ? modelBlockMessage(refusal.rule, refusal.model)
        : MODEL_POLICY_UNCHECKABLE_MESSAGE,
    },
  });
  const logRefusal = (refusal, model, stage) => {
    log('claude_proxy_model_blocked', {
      account_id: account.id,
      device_id: device.id,
      model,
      code: refusal.code,
      rule_id: refusal.rule?.id ?? null,
      stage,
    });
  };
  let gatePrefix = relayPrefix;
  const gateRulesOn = anyModelBlockRuleEnabled(blockRules);
  if (gateRulesOn) {
    gatePrefix ??= await readModelPrefix(req);
    // This is the only await before the listeners that free resources are
    // registered, so a client that left while it was pending is caught here
    // or not at all. A body read to its end leaves `req.destroyed` true on
    // the successful path, which is why that flag only counts when it was not.
    if (gatePrefix.aborted || res.destroyed || (!gatePrefix.ended && req.destroyed)) {
      log('claude_proxy_client_gone_during_model_read', {
        account_id: account.id,
        device_id: device.id,
      });
      recordRejected(null, 'client_disconnected');
      return;
    }
    // Everything read so far has to be something the gate can vouch for, not
    // just the first `model`: a body naming an allowed model and then a
    // blocked one would otherwise pass here and run the blocked one upstream.
    const refusal = modelHeadRefusal(gatePrefix, judge);
    if (refusal) {
      const recordedModel = gatePrefix.scanner.snapshot().model ?? gatePrefix.model;
      logRefusal(refusal, recordedModel, 'head');
      recordRejected(403, 'model_blocked', {
        model: recordedModel,
        requestBytes: gatePrefix.bytes,
      });
      // The rest of an upload nobody will forward is still arriving. It is
      // read and dropped before the refusal goes out: closing on it would
      // reset the connection and lose the refusal with it.
      refuseAfterDraining(req, res, () => {
        sendJson(res, 403, refusalBody(refusal), { Connection: 'close' });
      }, { limitBytes: MAX_REQUEST_BYTES });
      return;
    }
  }

  // The model, when the relay or the gate has already read it: a model whose
  // own allowance is gone on this account can go to a backup before sending.
  const prefixModel = gatePrefix ? gatePrefix.scanner.snapshot().model ?? gatePrefix.model : null;
  // Quota failover: possibly back home, possibly straight to a backup. See
  // beginFailover for the rules.
  const failover = beginFailover({
    store,
    device,
    account,
    exhaustion,
    usageSnapshotFor,
    // An account under its reserve threshold is kept for its owner: this
    // device is neither left on it nor moved to it. See claude-reserve.js.
    reservedFor: (candidate) => {
      let snapshot = null;
      try {
        snapshot = usageSnapshotFor(candidate.id);
      } catch {
        snapshot = null;
      }
      return claudeReserveHold({ account: candidate, device, quotaSignal, snapshot });
    },
    family: claudeModelFamily(prefixModel),
    // The usage poll is an hour old; the account's own answers are not.
    quotaReadingFor: (id) => quotaSignal.merge(id, usageSnapshotFor(id)),
    log,
    logPrefix: 'claude_proxy',
  });
  account = failover.account;
  // The account is held in reserve and no backup can take the request: say so
  // here. Nothing goes upstream — an answer from there is what the reserve
  // exists to prevent. Only inference is refused; counting tokens or listing
  // models spends nothing of the allowance being kept.
  if (failover.reserved && upstreamPath === '/v1/messages') {
    const hold = failover.reserved;
    log('claude_proxy_account_reserved', {
      account_id: account.id,
      device_id: device.id,
      remaining_percent: hold.remainingPercent,
      threshold_percent: hold.thresholdPercent,
      resets_at: Number.isFinite(hold.until) ? new Date(hold.until).toISOString() : null,
    });
    recordRejected(429, 'account_reserved');
    refuseAfterDraining(req, res, () => {
      sendJson(res, 429, {
        type: 'error',
        error: {
          type: 'rate_limit_error',
          message: claudeReserveMessage({
            alias: account.alias,
            thresholdPercent: hold.thresholdPercent,
            remainingPercent: hold.remainingPercent,
            resetsAtMs: hold.until,
          }),
        },
      }, {
        // Without this Claude Code retries a 429 ten times over several
        // minutes before showing anything; with it the message is printed at
        // once (checked against Claude Code 2.1.296).
        'x-should-retry': 'false',
        ...(Number.isFinite(hold.until)
          ? { 'Retry-After': String(Math.max(1, Math.ceil((hold.until - Date.now()) / 1000))) }
          : {}),
        'x-gateway-account-reserved': '1',
        Connection: 'close',
      });
    }, { limitBytes: MAX_REQUEST_BYTES });
    return;
  }
  // The account was refused for quota and has not reset, and no backup can
  // take the request: answer with that refusal now instead of spending a round
  // trip to collect it again.
  if (failover.refusal && upstreamPath === '/v1/messages') {
    log('claude_proxy_cached_refusal', {
      account_id: account.id,
      device_id: device.id,
      claim: failover.refusal.claim,
      resets_at: new Date(failover.refusal.until).toISOString(),
    });
    recordRejected(429, 'quota_exhausted_cached');
    // Nothing of the body is read. It is drained before the refusal goes out,
    // so the client reads the 429 instead of a reset.
    refuseAfterDraining(req, res, () => {
      sendCachedRefusal(res, failover.refusal);
    }, { limitBytes: MAX_REQUEST_BYTES });
    return;
  }
  // A backup whose credential cannot be read is skipped like an exhausted one.
  const backupWithCredential = (options) => {
    for (let backup = failover.nextBackup(options); backup; backup = failover.nextBackup(options)) {
      try {
        const token = store.accountCredential(backup.id)?.oauth_token;
        if (token) return { backup, token };
      } catch {
        // Try the next one.
      }
    }
    return null;
  };

  let credential;
  try {
    credential = store.accountCredential(account.id);
  } catch (error) {
    log('claude_proxy_credential_decrypt_failed', {
      account_id: account.id,
      device_id: device.id,
      error: error.message,
    });
    recordRejected(503);
    sendJson(res, 503, { type: 'error', error: { type: 'api_error', message: 'credential unavailable' } });
    return;
  }
  if (!credential?.oauth_token) {
    recordRejected(503);
    sendJson(res, 503, { type: 'error', error: { type: 'api_error', message: 'account login required' } });
    return;
  }

  if (rateLimited(deviceRequests, device.id, DEVICE_REQUEST_LIMIT)) {
    log('claude_proxy_device_rate_limited', { device_id: device.id });
    recordRejected(429);
    sendJson(
      res,
      429,
      { type: 'error', error: { type: 'rate_limit_error', message: 'device request limit exceeded' } },
      { 'Retry-After': '60' },
    );
    return;
  }
  const activeRequests = deviceConcurrency.get(device.id) ?? 0;
  if (activeRequests >= DEVICE_CONCURRENCY_LIMIT) {
    log('claude_proxy_device_concurrency_limited', { device_id: device.id, active: activeRequests });
    recordRejected(429);
    sendJson(
      res,
      429,
      { type: 'error', error: { type: 'rate_limit_error', message: 'device concurrency limit exceeded' } },
      { 'Retry-After': '1' },
    );
    return;
  }
  deviceConcurrency.set(device.id, activeRequests + 1);
  let concurrencyReleased = false;
  const releaseConcurrency = () => {
    if (concurrencyReleased) return;
    concurrencyReleased = true;
    const remaining = (deviceConcurrency.get(device.id) ?? 1) - 1;
    if (remaining > 0) deviceConcurrency.set(device.id, remaining);
    else deviceConcurrency.delete(device.id);
  };
  res.once('finish', releaseConcurrency);
  res.once('close', releaseConcurrency);

  const upstream = new URL(`${upstreamPath}${requestUrl.search}`, upstreamBaseUrl);
  const transport = upstream.protocol === 'http:' ? http : https;
  const headers = {
    ...forwardHeaders(req.headers),
    authorization: `Bearer ${credential.oauth_token}`,
    host: upstream.host,
  };
  delete headers['x-api-key'];
  const declaredLength = Number(req.headers['content-length'] ?? 0);
  if (Number.isFinite(declaredLength) && declaredLength > MAX_REQUEST_BYTES) {
    recordRejected(413, 'request_too_large');
    res.once('finish', () => {
      if (!req.destroyed) req.destroy();
    });
    sendJson(
      res,
      413,
      { type: 'error', error: { type: 'invalid_request_error', message: 'request body too large' } },
      { Connection: 'close' },
    );
    return;
  }

  const startedAtMs = Date.now();
  const startedAtMonotonic = performance.now();
  const capturePrompt = upstreamPath === '/v1/messages';
  const requestMetadata = metadataTeeFactory({
    capturePrompt,
    // Only pay the buffering cost where a prompt can actually be extracted.
    prefixLimit: capturePrompt ? CONVERSATION_PREFIX_BYTES : REQUEST_METADATA_PREFIX_BYTES,
    budget: captureBudget,
  });
  // Piping does not tell the tee that its source died; without this an aborted
  // upload keeps its share of the shared pool forever.
  requestMetadata.trackSource(req);
  const requestModel = () => {
    try {
      return requestMetadata.snapshot()?.model ?? prefixModel;
    } catch {
      return prefixModel;
    }
  };
  const requestLimit = passthroughCounter({ maxBytes: MAX_REQUEST_BYTES });
  // The request body still streams to the upstream exactly as before; this
  // Transform only records a side-copy so a transient upstream overload
  // (HTTP 529/503) can be replayed without re-reading the client.
  const bodyChunks = [];
  const bodyAccumulator = new Transform({
    transform(chunk, encoding, callback) {
      bodyChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      callback(null, chunk);
    },
  });
  const RETRYABLE_UPSTREAM_STATUS = new Set([529, 503]);
  const MAX_UPSTREAM_ATTEMPTS = 3;
  // Each backup is tried at most once anyway; this bounds a long backup list.
  // Eight is the largest backup list the console accepts (FAILOVER_MAX_BACKUPS).
  // A transient 429 also walks this list, so a burst limit on one account can
  // be answered by any other account with room instead of reaching the client.
  const MAX_FAILOVERS = 8;
  let failoversUsed = 0;
  const bodyFinishedWaiters = [];
  const RETRY_BASE_DELAY_MS = 250;
  const RETRY_MAX_DELAY_MS = 5000;
  let responseObservation = null;
  // The usage parser of the answer being relayed, kept only for a guest key.
  let guestUsageParser = null;
  let responseUsageFinished = true;
  let upstreamTtfbMs = null;
  let upstreamStatus = null;
  let upstreamRequestId = null;
  let upstreamEnded = false;
  let activeUpstreamRes = null;
  let clientAborted = false;
  let metricFinalized = false;
  let pendingOutcome = null;
  let requestBodyFinished = false;
  let responseFinished = false;
  let currentUpstreamReq = null;
  let retryTimer = null;
  let attemptsUsed = 0;
  let retryBackoffMs = RETRY_BASE_DELAY_MS;
  // When the gate stops a body partway through, the metadata tee has only seen
  // the head and would record the first model named. The one worth recording
  // is the one that got the body stopped.
  let gateRecordedModel = null;

  const nextRetryDelayMs = (retryAfterHeader) => {
    const backoff = retryBackoffMs;
    retryBackoffMs = Math.min(retryBackoffMs * 2, RETRY_MAX_DELAY_MS);
    if (typeof retryAfterHeader === 'string' && /^\s*\d+\s*$/.test(retryAfterHeader)) {
      const seconds = Number(retryAfterHeader.trim());
      if (Number.isFinite(seconds) && seconds >= 0) {
        return Math.min(seconds * 1000, RETRY_MAX_DELAY_MS);
      }
    }
    return backoff;
  };

  const cancelPendingRetry = () => {
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
  };

  const finalizeMetric = (outcome, statusCode = upstreamStatus) => {
    if (metricFinalized) return;
    metricFinalized = true;
    if (outcome !== 'completed') responseObservation?.abort?.(outcome);
    let metadata = {
      requestBytes: requestLimit.bytes(),
      model: null,
      stream: null,
    };
    try {
      metadata = { ...metadata, ...requestMetadata.snapshot() };
    } catch (error) {
      log('request_metadata_snapshot_failed', {
        account_id: account.id,
        device_id: device.id,
        code: error?.code ?? error?.name ?? 'unknown',
      });
    }
    const metricRow = {
      startedAtMs,
      method: req.method ?? 'UNKNOWN',
      path: upstreamPath,
      deviceId: device.id,
      machineId: device.machine_id ?? null,
      memberLabel: device.member_label,
      accountId: account.id,
      accountAlias: account.alias,
      model: gateRecordedModel ?? metadata.model ?? null,
      stream: typeof metadata.stream === 'boolean' ? metadata.stream : null,
      statusCode: Number.isInteger(statusCode) ? statusCode : null,
      outcome,
      ttfbMs: upstreamTtfbMs,
      durationMs: Math.max(0, Math.round(performance.now() - startedAtMonotonic)),
      requestBytes: Number.isSafeInteger(metadata.requestBytes)
        ? metadata.requestBytes
        : requestLimit.bytes(),
      responseBytes: responseObservation?.bytes?.() ?? 0,
      upstreamRequestId,
      ...safeUsageSnapshot(responseObservation),
    };
    // A guest key pays for what was answered, at list price, from the same
    // counts — read off the parser itself, which also knows the cache write's
    // lifetime split and how much of a cut-off answer had streamed.
    if (guestUsageParser) {
      chargeGuestRequest({
        store,
        device,
        provider: 'claude',
        model: metricRow.model,
        parser: guestUsageParser,
        log,
      });
    }
    let conversation = null;
    if (upstreamPath === '/v1/messages'
      && typeof requestMetrics?.enqueueCompletion === 'function') {
      try {
        const prompt = requestMetadata.conversationCandidate?.();
        if (prompt?.promptText) {
          const sessionId = claudeSessionId(req.headers);
          const display = displayPromptText(prompt.promptText, {
            // Only a validated Claude Code correlation header establishes that
            // the line-based root is a client envelope on new traffic. Legacy
            // rows use the same strict structural rule at presentation time.
            allowWrapperRemoval: sessionId !== null,
          });
          conversation = {
            promptText: display.text,
            promptBytes: Buffer.byteLength(display.text, 'utf8'),
            promptSource: display.source,
            promptSuffixOmitted: display.suffixOmitted,
            threadKey: threadKeyForRequest(store, device.id, sessionId),
            ...safeConversationResponse(responseObservation),
          };
        }
      } catch (error) {
        log('conversation_capture_failed', {
          account_id: account.id,
          device_id: device.id,
          code: error?.code ?? error?.name ?? 'unknown',
        });
      }
    }
    enqueueMetricSafely(requestMetrics, metricRow, {
      accountId: account.id,
      deviceId: device.id,
      conversation,
    });
  };

  const finalizeCompletedWhenReady = () => {
    if (!responseFinished || !requestBodyFinished || !responseUsageFinished || metricFinalized) return;
    finalizeMetric(pendingOutcome ?? 'completed', res.statusCode);
  };

  // The refused attempt gets its own row, on the account that refused it, so
  // the dashboard shows the exhaustion and the move rather than only a turn
  // that mysteriously ran on a different account.
  const recordFailedOverAttempt = (fromAccount, statusCode, outcome = 'quota_failover') => {
    let model = null;
    try {
      model = requestMetadata.snapshot()?.model ?? null;
    } catch {
      model = null;
    }
    enqueueMetricSafely(requestMetrics, {
      startedAtMs,
      method: req.method ?? 'UNKNOWN',
      path: upstreamPath,
      deviceId: device.id,
      machineId: device.machine_id ?? null,
      memberLabel: device.member_label,
      accountId: fromAccount.id,
      accountAlias: fromAccount.alias,
      model,
      stream: null,
      statusCode,
      outcome,
      ttfbMs: Math.max(0, Math.round(performance.now() - startedAtMonotonic)),
      durationMs: Math.max(0, Math.round(performance.now() - startedAtMonotonic)),
      requestBytes: requestLimit.bytes(),
      responseBytes: 0,
      upstreamRequestId: null,
      ...unavailableUsage(),
    }, { accountId: fromAccount.id, deviceId: device.id });
  };

  const sendUpstream = (bodyBuffer) => {
    if (clientAborted || metricFinalized) return undefined;
    attemptsUsed += 1;
    let attemptSettled = false;
    // Set when this attempt is abandoned for a backup, so the teardown of its
    // socket is not mistaken for a failure of the request.
    let superseded = false;

    const upstreamReq = transport.request(
      upstream,
      {
        method: req.method,
        headers: bodyBuffer
          ? { ...headers, 'content-length': String(bodyBuffer.length) }
          : headers,
        timeout: 10 * 60_000,
      },
      (upstreamRes) => {
        const status = upstreamRes.statusCode ?? 502;
        // Every answer says how much of the account's windows is used; the
        // reserve threshold is judged on the freshest of these.
        quotaSignal.observe(account.id, upstreamRes.headers);

        const rejection = claudeQuotaRejection(status, upstreamRes.headers);
        // By the time the upstream answers, the body has usually gone past the
        // metadata tee, so the model is known even when no prefix was read.
        const family = claudeModelFamily(requestModel());
        if (status === 429) {
          log('claude_proxy_upstream_rate_limited', {
            account_id: account.id,
            device_id: device.id,
            quota_exhausted: Boolean(rejection),
            ...(rejection ? { scope: rejection.scope, model_family: family } : {}),
            headers: claudeRateLimitHeaders(upstreamRes.headers),
          });
        }
        if (rejection) {
          const replayHeaders = { ...responseHeaders(upstreamRes.headers), 'content-type': 'application/json' };
          // The body is not the upstream's, so neither is its encoding.
          delete replayHeaders['content-encoding'];
          const refusal = { ...rejection, reply: { headers: replayHeaders, body: CLAUDE_REFUSAL_BODY } };
          // A model's own allowance running out says nothing about the
          // account's other models: only that model is avoided there, and the
          // device stays put. A model the gateway cannot name is not recorded.
          const accountWide = rejection.scope !== 'model';
          const entry = accountWide
            ? exhaustion.mark(account.id, refusal)
            : exhaustion.markModel(account.id, family, refusal);
          const found = failover.enabled && !clientAborted && failoversUsed < MAX_FAILOVERS
            ? backupWithCredential({ family })
            : null;
          if (found) {
            failoversUsed += 1;
            superseded = true;
            const exhausted = account;
            recordFailedOverAttempt(exhausted, status);
            const resetsAtMs = entry?.until ?? rejection.resetsAtMs;
            log('claude_proxy_quota_failover', {
              stage: 'response',
              device_id: device.id,
              from_account_id: exhausted.id,
              to_account_id: found.backup.id,
              claim: rejection.claim,
              scope: rejection.scope,
              ...(accountWide ? {} : { model_family: family }),
              resets_at: Number.isFinite(resetsAtMs) ? new Date(resetsAtMs).toISOString() : null,
            });
            failover.moveTo(found.backup, { accountWide });
            account = found.backup;
            headers.authorization = `Bearer ${found.token}`;
            upstreamRes.once('error', () => {});
            upstreamRes.resume();
            if (!requestBodyFinished) {
              // The upstream answered before the upload ended. Keep reading the
              // client into the buffer, but stop feeding a request that has
              // already been refused.
              bodyAccumulator.unpipe(upstreamReq);
              bodyAccumulator.resume();
              upstreamReq.destroy();
            }
            const replay = () => {
              if (clientAborted || metricFinalized) return;
              sendUpstream(Buffer.concat(bodyChunks));
            };
            if (requestBodyFinished) replay();
            else bodyFinishedWaiters.push(replay);
            return;
          }
        }

        // A bare 429 (no anthropic-ratelimit-unified-status: rejected) is a
        // burst/concurrency limit, not proof the account's allowance is gone.
        // Do not mark it exhausted or move the device, but do let another
        // account with room answer this same request. The client only ever
        // sees the final answer, so a transient limit on the bound account is
        // invisible as long as any backup can serve it.
        if (status === 429
          && !rejection
          && failover.enabled
          && !clientAborted
          && failoversUsed < MAX_FAILOVERS) {
          const found = backupWithCredential({ family });
          if (found) {
            failoversUsed += 1;
            superseded = true;
            const limited = account;
            log('claude_proxy_burst_failover', {
              stage: 'response',
              device_id: device.id,
              from_account_id: limited.id,
              to_account_id: found.backup.id,
            });
            account = found.backup;
            headers.authorization = `Bearer ${found.token}`;
            upstreamRes.once('error', () => {});
            upstreamRes.resume();
            if (!requestBodyFinished) {
              // The upstream answered before the upload ended. Keep reading
              // the client into the buffer, but stop feeding a request that
              // has already been refused.
              bodyAccumulator.unpipe(upstreamReq);
              bodyAccumulator.resume();
              upstreamReq.destroy();
            }
            const replay = () => {
              if (clientAborted || metricFinalized) return;
              sendUpstream(Buffer.concat(bodyChunks));
            };
            if (requestBodyFinished) replay();
            else bodyFinishedWaiters.push(replay);
            return;
          }
        }

        // A 401 means the account's credential is gone — revoked, or signed
        // out upstream — not that this request was wrong, so every account in
        // the chain is a better bet. Mark the account unhealthy now (this
        // attempt never reaches the health update below) so the device, once
        // moved, is not sent back to it when its quota window resets.
        if (status === 401
          && failover.enabled
          && !clientAborted
          && failoversUsed < MAX_FAILOVERS) {
          const found = backupWithCredential({ family });
          if (found) {
            failoversUsed += 1;
            superseded = true;
            const rejected = account;
            recordFailedOverAttempt(rejected, status, 'credential_failover');
            store.updateAccountHealth(rejected.id, {
              success: false,
              error: `upstream authentication failed (${status})`,
            }).catch(() => {});
            log('claude_proxy_credential_failover', {
              stage: 'response',
              device_id: device.id,
              from_account_id: rejected.id,
              to_account_id: found.backup.id,
            });
            failover.moveTo(found.backup, { credentialRejected: true });
            account = found.backup;
            headers.authorization = `Bearer ${found.token}`;
            upstreamRes.once('error', () => {});
            upstreamRes.resume();
            if (!requestBodyFinished) {
              bodyAccumulator.unpipe(upstreamReq);
              bodyAccumulator.resume();
              upstreamReq.destroy();
            }
            const replay = () => {
              if (clientAborted || metricFinalized) return;
              sendUpstream(Buffer.concat(bodyChunks));
            };
            if (requestBodyFinished) replay();
            else bodyFinishedWaiters.push(replay);
            return;
          }
        }

        if (RETRYABLE_UPSTREAM_STATUS.has(status)
          && attemptsUsed < MAX_UPSTREAM_ATTEMPTS
          && requestBodyFinished
          && !clientAborted) {
          log('claude_proxy_upstream_retry', {
            account_id: account.id,
            device_id: device.id,
            status,
            attempt: attemptsUsed,
          });
          upstreamRes.resume();
          upstreamRes.once('error', () => {});
          upstreamRes.once('end', () => {
            if (clientAborted || metricFinalized) return;
            retryTimer = setTimeout(() => {
              retryTimer = null;
              sendUpstream(bodyBuffer ?? Buffer.concat(bodyChunks));
            }, nextRetryDelayMs(upstreamRes.headers['retry-after']));
            if (typeof retryTimer.unref === 'function') retryTimer.unref();
          });
          return;
        }

        attemptSettled = true;
        activeUpstreamRes = upstreamRes;
        if (status >= 200 && status < 300) {
          exhaustion.succeeded(account.id, Date.now(), { family });
          failover.recordMove();
        }
        upstreamTtfbMs = Math.max(0, Math.round(performance.now() - startedAtMonotonic));
        upstreamStatus = status;
        const requestId = upstreamRes.headers['request-id'] ?? upstreamRes.headers['x-request-id'];
        upstreamRequestId = typeof requestId === 'string' ? requestId : null;
        res.writeHead(status, {
          ...responseHeaders(upstreamRes.headers),
          // `account` is reassigned on every failover before the replay, so
          // this names the account that answered, not the device's home.
          ...servingAccountHeaders(account, {
            plan: servingAccountPlan(account, usageSnapshotFor),
          }),
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        });
        const responseFormat = upstreamPath === '/v1/messages' && status >= 200 && status < 400
          ? responseUsageFormat(upstreamRes.headers['content-type'])
          : null;
        const observers = [];
        guestUsageParser = null;
        // Metering a guest key needs the usage whether or not this console
        // records metrics, and needs the whole answer read: see
        // GUEST_CLAUDE_USAGE_LIMITS.
        if (responseFormat && (requestMetrics?.enqueueRequest || guestDevice)) {
          try {
            const parser = responseUsageParserFactory({
              format: responseFormat,
              ...(guestDevice ? GUEST_CLAUDE_USAGE_LIMITS : {}),
            });
            observers.push(usageObserver(parser));
            if (guestDevice) guestUsageParser = parser;
          } catch (error) {
            log('response_usage_parser_init_failed', {
              account_id: account.id,
              device_id: device.id,
              code: error?.code ?? error?.name ?? 'unknown',
            });
          }
        }
        if (responseFormat && typeof requestMetrics?.enqueueCompletion === 'function') {
          try {
            observers.push(responseContentAssemblerFactory({ format: responseFormat }));
          } catch (error) {
            log('response_content_parser_init_failed', {
              account_id: account.id,
              device_id: device.id,
              code: error?.code ?? error?.name ?? 'unknown',
            });
          }
        }
        const observer = observers.length
          ? createCompositeResponseObserver(observers)
          : null;
        responseUsageFinished = false;
        try {
          responseObservation = responseObservationFactory({
            contentEncoding: upstreamRes.headers['content-encoding'],
            observer,
          });
        } catch (error) {
          log('response_observation_init_failed', {
            account_id: account.id,
            device_id: device.id,
            code: error?.code ?? error?.name ?? 'unknown',
          });
          responseObservation = createResponseObservationTee();
        }
        Promise.resolve(responseObservation.done).then(
          () => {
            responseUsageFinished = true;
            finalizeCompletedWhenReady();
          },
          () => {
            responseUsageFinished = true;
            finalizeCompletedWhenReady();
          },
        );
        upstreamRes.pipe(responseObservation.stream).pipe(res);
        upstreamRes.on('end', () => {
          upstreamEnded = true;
          store.markDeviceSeen(device.id).catch(() => {});
          if (status >= 200 && status < 400) {
            store.updateAccountHealth(account.id, { success: true }).catch(() => {});
          } else if (status === 401 || status === 403) {
            store.updateAccountHealth(account.id, {
              success: false,
              error: `upstream authentication failed (${status})`,
            }).catch(() => {});
          }
        });

        const failResponse = (error) => {
          if (upstreamEnded || clientAborted || metricFinalized
            || pendingOutcome === 'upstream_error_after_headers') return;
          pendingOutcome = 'upstream_error_after_headers';
          log('claude_proxy_failed', {
            account_id: account.id,
            device_id: device.id,
            code: error?.code ?? error?.name ?? 'upstream_response_incomplete',
            duration_ms: Math.max(0, Math.round(performance.now() - startedAtMonotonic)),
          });
          if (!res.destroyed) res.destroy(error instanceof Error ? error : undefined);
        };
        upstreamRes.once('aborted', () => failResponse(new Error('upstream response aborted')));
        upstreamRes.once('error', failResponse);
        upstreamRes.once('close', () => {
          if (!upstreamEnded && !upstreamRes.complete) {
            failResponse(new Error('upstream response closed before completion'));
          }
        });
      },
    );

    currentUpstreamReq = upstreamReq;
    upstreamReq.on('timeout', () => upstreamReq.destroy(new Error('upstream request timed out')));
    upstreamReq.on('error', (error) => {
      if (superseded || clientAborted || metricFinalized || upstreamEnded) return;
      if (error.code === 'ERR_REQUEST_BODY_TOO_LARGE') {
        pendingOutcome = 'request_too_large';
        if (!res.headersSent) {
          res.once('finish', () => {
            if (!req.destroyed) req.destroy();
          });
          sendJson(res, 413, {
            type: 'error',
            error: { type: 'invalid_request_error', message: 'request body too large' },
          }, { Connection: 'close' });
        } else if (!res.destroyed) {
          res.destroy(error);
        }
        return;
      }
      if (pendingOutcome?.startsWith('upstream_error')) return;
      pendingOutcome = attemptSettled
        ? 'upstream_error_after_headers'
        : 'upstream_error_before_headers';
      log('claude_proxy_failed', {
        account_id: account.id,
        device_id: device.id,
        code: error.code ?? error.name ?? 'unknown',
        duration_ms: Math.max(0, Math.round(performance.now() - startedAtMonotonic)),
      });
      if (!attemptSettled && !res.headersSent) {
        sendJson(res, 502, { type: 'error', error: { type: 'api_error', message: 'gateway upstream failure' } });
      } else {
        res.destroy(error);
      }
    });

    if (bodyBuffer) {
      upstreamReq.write(bodyBuffer);
      upstreamReq.end();
    }
    return upstreamReq;
  };

  res.once('finish', () => {
    responseFinished = true;
    const outcome = pendingOutcome ?? (upstreamEnded ? 'completed' : 'gateway_response');
    const statusCode = Number.isInteger(res.statusCode) ? res.statusCode : upstreamStatus;
    if (outcome === 'completed') finalizeCompletedWhenReady();
    else finalizeMetric(outcome, statusCode);
    if (outcome === 'completed') {
      log('claude_proxy_complete', {
        account_id: account.id,
        account_alias: account.alias,
        device_id: device.id,
        member_label: device.member_label,
        status: upstreamStatus,
        upstream_ttfb_ms: upstreamTtfbMs,
        duration_ms: Math.max(0, Math.round(performance.now() - startedAtMonotonic)),
      });
    }
  });
  res.once('close', () => {
    if (res.writableFinished || metricFinalized) return;
    if (!pendingOutcome) pendingOutcome = 'client_aborted';
    if (pendingOutcome === 'client_aborted') clientAborted = true;
    cancelPendingRetry();
    finalizeMetric(pendingOutcome, upstreamStatus);
    if (currentUpstreamReq && !currentUpstreamReq.destroyed) currentUpstreamReq.destroy();
    if (activeUpstreamRes && !activeUpstreamRes.destroyed) activeUpstreamRes.destroy();
  });
  req.once('aborted', () => {
    if (metricFinalized) return;
    clientAborted = true;
    pendingOutcome = 'client_aborted';
    cancelPendingRetry();
    finalizeMetric(pendingOutcome, upstreamStatus);
    if (currentUpstreamReq && !currentUpstreamReq.destroyed) currentUpstreamReq.destroy();
    if (activeUpstreamRes && !activeUpstreamRes.destroyed) activeUpstreamRes.destroy();
  });

  requestLimit.stream.once('error', (error) => {
    if (error.code !== 'ERR_REQUEST_BODY_TOO_LARGE') return;
    pendingOutcome = 'request_too_large';
    req.unpipe(requestMetadata.stream);
    // Declared further down; by the time a body can overflow it is assigned.
    if (gateTail) req.unpipe(gateTail);
    requestMetadata.stream.destroy();
    if (res.writableFinished) {
      finalizeMetric(pendingOutcome, upstreamStatus);
      if (!req.destroyed) req.destroy();
    } else if (currentUpstreamReq && !currentUpstreamReq.destroyed) {
      currentUpstreamReq.destroy(error);
    } else if (!res.headersSent) {
      // A failover was waiting for this body to finish; there is no live
      // upstream request left to carry the error, so answer here.
      res.once('finish', () => {
        if (!req.destroyed) req.destroy();
      });
      sendJson(res, 413, {
        type: 'error',
        error: { type: 'invalid_request_error', message: 'request body too large' },
      }, { Connection: 'close' });
    }
  });
  bodyAccumulator.once('finish', () => {
    requestBodyFinished = true;
    for (const waiter of bodyFinishedWaiters.splice(0)) waiter();
    finalizeCompletedWhenReady();
  });

  const initialUpstreamReq = sendUpstream(null);
  requestMetadata.stream.pipe(requestLimit.stream).pipe(bodyAccumulator).pipe(initialUpstreamReq);

  // While a block rule is on, the rest of the body is scanned on its way past
  // and a chunk is only forwarded once it has been cleared. A refused chunk is
  // withheld, so the upstream holds an incomplete body it cannot run, and the
  // request is torn down before it could. The body never finishes, so the
  // overload retry — which replays only a finished body — cannot resend it.
  let gateTail = null;
  if (gateRulesOn && gatePrefix && !gatePrefix.ended) {
    gateTail = createModelGateTail(gatePrefix.scanner, judge);
    gateTail.once('error', (error) => {
      req.unpipe(gateTail);
      if (metricFinalized) return;
      const refusal = error?.refusal ?? { code: error?.code ?? 'unknown' };
      gateRecordedModel = gatePrefix.scanner.snapshot().model ?? gatePrefix.model;
      logRefusal(refusal, gateRecordedModel, 'body');
      pendingOutcome = 'model_blocked';
      cancelPendingRetry();
      // Finalized before the upstream is destroyed, so the 'error' that
      // destruction raises finds the metric already written and stays quiet
      // instead of recording a 502.
      finalizeMetric('model_blocked', 403);
      if (currentUpstreamReq && !currentUpstreamReq.destroyed) currentUpstreamReq.destroy();
      requestMetadata.stream.destroy();
      if (!res.headersSent) {
        refuseAfterDraining(req, res, () => {
          sendJson(res, 403, refusalBody(refusal), { Connection: 'close' });
        }, { limitBytes: MAX_REQUEST_BYTES });
      } else if (!res.destroyed) {
        res.destroy();
      }
    });
    gateTail.pipe(requestMetadata.stream);
  }

  if (gatePrefix?.head) {
    // The bytes the gate consumed while looking for `model` go back in front
    // of the body, before anything else is written, so the upstream sees the
    // request exactly as the client sent it.
    requestMetadata.stream.write(gatePrefix.head);
  }
  if (gatePrefix?.ended) {
    // The gate read the whole body. Piping an already-ended stream would wait
    // forever for a 'data' or 'end' that has already happened.
    requestMetadata.stream.end();
  } else {
    req.pipe(gateTail ?? requestMetadata.stream);
  }
}
