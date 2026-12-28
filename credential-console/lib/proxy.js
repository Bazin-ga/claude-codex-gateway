import http from 'node:http';
import https from 'node:https';
import { performance } from 'node:perf_hooks';
import { Readable, Transform } from 'node:stream';
import { sendJson } from './http.js';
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
  deviceBlocksAccount,
  quotaExhaustion,
  sendCachedRefusal,
} from './account-failover.js';
import {
  ACCOUNT_CONCURRENCY_DEFAULTS,
  accountConcurrency,
  accountLimits,
  balancePool,
  queueRefusal,
} from './account-concurrency.js';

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
  concurrency = accountConcurrency,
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
  let device = token ? store.deviceByToken(token) : null;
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

  // A turn naming an allowed third-party model goes to that platform instead
  // of to an account. Any other turn carries on below, with the bytes read to
  // find out put back in front of the body by the gate code.
  let relayPrefix = null;
  if (geminiBridge) {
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
    // A body read to its end leaves `req.destroyed` true on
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
      // The rest of an upload nobody will forward is still arriving; closing
      // the connection is what stops it.
      res.once('finish', () => {
        if (!req.destroyed) req.destroy();
      });
      sendJson(res, 403, refusalBody(refusal), { Connection: 'close' });
      return;
    }
  }

  // The model, when the relay or the gate has already read it: a model whose
  // own allowance is gone on this account can go to a backup before sending.
  const prefixModel = gatePrefix ? gatePrefix.scanner.snapshot().model ?? gatePrefix.model : null;
  const inference = req.method === 'POST' && upstreamPath === '/v1/messages';
  const settingsForRequest = () => store.accountConcurrencySettings?.() ?? ACCOUNT_CONCURRENCY_DEFAULTS;
  const settings = inference ? settingsForRequest() : ACCOUNT_CONCURRENCY_DEFAULTS;
  const limitsFor = (id) => accountLimits(settingsForRequest(), id);
  const family = claudeModelFamily(prefixModel);
  const selected = account;
  let poolHome = selected;
  const currentPool = (currentSettings) => {
    if (!currentSettings.balance_enabled) return [];
    const homeId = device.account_failover?.home_account_id ?? selected.id;
    poolHome = store.accountById(homeId);
    return balancePool({
      store, device, homeAccount: poolHome, settings: currentSettings, exhaustion, usageSnapshotFor, family,
    });
  };
  let pool = currentPool(settings);
  const sessionId = req.headers['x-claude-code-session-id'];
  let sessionKey = pool.length && sessionId
    ? `${device.id}\n${sessionId}\n${req.headers['x-claude-code-agent-id'] ?? ''}` : null;
  const controller = new AbortController();
  let slot = null;
  let waitingFor = null;
  let waitedForAdmission = false;
  let drainingQueuedUpload = false;
  const releaseSlot = (options) => {
    slot?.release(options);
    slot = null;
  };
  const stop = () => {
    controller.abort();
    releaseSlot();
  };
  const stopped = () => res.destroyed || req.aborted || res.writableEnded || controller.signal.aborted
    || req.socket?.destroyed || req.socket?.readableEnded;
  if (inference) {
    res.once('finish', stop);
    res.once('close', stop);
    req.once('aborted', stop);
    if (stopped()) {
      recordRejected(null, 'client_disconnected');
      return;
    }
  }
  const waitBudget = settings.wait_seconds * 1000;
  const acquire = async (accountIds, preferredId = null, waitMs = waitBudget) => {
    const target = accountIds.includes(preferredId) ? preferredId : accountIds[0];
    waitingFor = target === account.id ? account : store.accountById(target) ?? { id: target, alias: 'unavailable' };
    try {
      const result = await concurrency.acquire({
        accountIds, preferredId, deviceId: device.id, limitsFor,
        waitMs, maxWaiting: settings.max_waiting,
        spillMs: settings.spill_seconds * 1000, signal: controller.signal,
      });
      if (result.ok) {
        slot = result;
        waitedForAdmission ||= result.waitedMs > 0;
      }
      if (stopped()) releaseSlot();
      if (result.waitedMs >= 1000) log('claude_proxy_queued', {
        account_id: result.accountId ?? target, device_id: device.id, waited_ms: result.waitedMs,
      });
      return result;
    } finally {
      waitingFor = null;
    }
  };
  const refuseQueue = (result, id) => {
    const refusal = queueRefusal(result, limitsFor(id));
    sendJson(res, refusal.status, {
      type: 'error', error: { type: 'rate_limit_error', message: refusal.message },
    }, {
      'Retry-After': String(refusal.retryAfterSeconds),
      'x-gateway-queue': result.code === 'queue_full' ? 'full' : 'timeout',
      ...(!req.readableEnded ? { Connection: 'close' } : {}),
    });
  };
  const admitted = (result, target) => {
    const attribution = { accountId: target.id, accountAlias: target.alias };
    if (stopped() || result.code === 'aborted') {
      releaseSlot();
      recordRejected(null, 'client_disconnected', attribution);
      return false;
    }
    if (result.ok) return true;
    recordRejected(429, result.code, attribution);
    refuseQueue(result, target.id);
    return false;
  };
  const refreshDevice = () => {
    const fresh = store.deviceByToken(token);
    if (!fresh || fresh.id !== device.id) return false;
    device = fresh;
    return true;
  };
  const unavailable = () => {
    releaseSlot();
    recordRejected(403);
    sendJson(res, 403, { type: 'error', error: { type: 'permission_error', message: 'account unavailable' } });
  };
  const deadline = Date.now() + waitBudget;
  const remaining = () => Math.max(0, deadline - Date.now());
  while (pool.length) {
    const ids = pool.map((candidate) => candidate.id);
    const preferred = sessionKey ? concurrency.sessionAccount(sessionKey) : null;
    const target = pool.find((member) => member.id === preferred) ?? pool[0];
    const result = await acquire(ids, preferred, remaining());
    if (!admitted(result, target)) return;
    if (result.waitedMs > 0) {
      if (!refreshDevice()) return unavailable();
      pool = currentPool(settingsForRequest());
    }
    const member = pool.find((candidate) => candidate.id === slot.accountId);
    if (member) {
      account = member;
      break;
    }
    if (!pool.length) sessionKey = null;
    // Balancing was switched off meanwhile: a slot on the device's own account
    // is the one it needs now.
    if (pool.length || slot.accountId !== account.id) releaseSlot({ sent: false });
  }
  // Quota failover: possibly back home, possibly straight to a backup. See
  // beginFailover for the rules.
  const preflight = () => beginFailover({
    store,
    device,
    account,
    exhaustion,
    usageSnapshotFor,
    family,
    pool,
    poolHome,
    log,
    logPrefix: 'claude_proxy',
  });
  let failover = preflight();
  account = failover.account;
  let reconsidered = false;
  while (inference && !failover.refusal && slot?.accountId !== account.id) {
    releaseSlot({ sent: false });
    const result = await acquire([account.id], null, remaining());
    if (!admitted(result, account)) return;
    if (!waitedForAdmission) break;
    if (!refreshDevice()) return unavailable();
    const eligible = failover.revalidate(account, { device });
    if (eligible) {
      account = eligible;
      break;
    }
    const backup = failover.nextBackup({ allowLastResort: false });
    if (backup) {
      failover.moveTo(backup);
      account = backup;
      continue;
    }
    // Nothing else to offer. Decide once more from the device's own account,
    // as for a request arriving now: usually its cached refusal. After that it
    // answers for itself, unless that is a hard no.
    const own = store.accountById((failover.failedOverFrom ?? account).id);
    if (!own || own.status === 'disabled' || deviceBlocksAccount(device, own.id)) return unavailable();
    account = own;
    if (reconsidered) continue;
    reconsidered = true;
    failover = preflight();
    account = failover.account;
  }
  // The account was refused for quota and has not reset, and no backup can
  // take the request: answer with that refusal now instead of spending a round
  // trip to collect it again.
  if (failover.refusal && upstreamPath === '/v1/messages') {
    releaseSlot({ sent: false });
    log('claude_proxy_cached_refusal', {
      account_id: account.id,
      device_id: device.id,
      claim: failover.refusal.claim,
      resets_at: new Date(failover.refusal.until).toISOString(),
    });
    recordRejected(429, 'quota_exhausted_cached');
    // Nothing of the body is read; closing is what stops the rest of the upload.
    res.once('finish', () => {
      if (!req.destroyed) req.destroy();
    });
    sendCachedRefusal(res, failover.refusal);
    return;
  }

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
    const attributed = outcome === 'client_disconnected' && waitingFor ? waitingFor : account;
    const metricRow = {
      startedAtMs,
      method: req.method ?? 'UNKNOWN',
      path: upstreamPath,
      deviceId: device.id,
      machineId: device.machine_id ?? null,
      memberLabel: device.member_label,
      accountId: attributed.id,
      accountAlias: attributed.alias,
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
  const recordFailedOverAttempt = (fromAccount, statusCode) => {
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
      outcome: 'quota_failover',
      ttfbMs: Math.max(0, Math.round(performance.now() - startedAtMonotonic)),
      durationMs: Math.max(0, Math.round(performance.now() - startedAtMonotonic)),
      requestBytes: requestLimit.bytes(),
      responseBytes: 0,
      upstreamRequestId: null,
      ...unavailableUsage(),
    }, { accountId: fromAccount.id, deviceId: device.id });
  };

  const backupToken = (backup) => {
    try {
      return store.accountCredential(backup.id)?.oauth_token;
    } catch {
      return null;
    }
  };
  const afterQueuedUpload = (send) => {
    drainingQueuedUpload = true;
    bodyFinishedWaiters.push(() => setTimeout(() => {
      if (stopped() || metricFinalized || pendingOutcome || !req.complete) return;
      drainingQueuedUpload = false;
      send();
    }, 10));
    bodyAccumulator.resume();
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
          const candidate = failover.enabled && !clientAborted && failoversUsed < MAX_FAILOVERS
            ? failover.nextBackup({ family })
            : null;
          if (candidate) {
            const exhausted = account;
            activeUpstreamRes = upstreamRes;
            upstreamRes.once('error', () => {});
            if (!requestBodyFinished) req.pause();
            const switchAccount = async () => {
              const deadline = Date.now() + waitBudget;
              let waited = false;
              for (let backup = candidate; backup; backup = failover.nextBackup({ family })) {
                releaseSlot();
                if (inference) {
                  const result = await acquire([backup.id], null, Math.max(0, deadline - Date.now()));
                  if (stopped() || metricFinalized || pendingOutcome || result.code === 'aborted') {
                    releaseSlot();
                    return;
                  }
                  if (!result.ok) break;
                  waited ||= result.waitedMs > 0;
                  if (waited) {
                    if (!refreshDevice()) break;
                    const eligible = failover.revalidate(backup, {
                      device,
                      family,
                      members: pool.length ? currentPool(settingsForRequest()).map((member) => member.id) : [],
                    });
                    if (!eligible) continue;
                    backup = eligible;
                  }
                }
                const token = backupToken(backup);
                if (!token) continue;
                failoversUsed += 1;
                superseded = true;
                recordFailedOverAttempt(exhausted, status);
                activeUpstreamRes = null;
                // Nobody reads this answer any more, and it may never end.
                upstreamRes.destroy();
                const resetsAtMs = entry?.until ?? rejection.resetsAtMs;
                log('claude_proxy_quota_failover', {
                  stage: 'response',
                  device_id: device.id,
                  from_account_id: exhausted.id,
                  to_account_id: backup.id,
                  claim: rejection.claim,
                  scope: rejection.scope,
                  ...(accountWide ? {} : { model_family: family }),
                  resets_at: Number.isFinite(resetsAtMs) ? new Date(resetsAtMs).toISOString() : null,
                });
                failover.moveTo(backup, { accountWide });
                account = backup;
                headers.authorization = `Bearer ${token}`;
                const replay = () => sendUpstream(Buffer.concat(bodyChunks));
                if (requestBodyFinished) replay();
                else {
                  bodyAccumulator.unpipe(upstreamReq);
                  upstreamReq.destroy();
                  currentUpstreamReq = null;
                  if (waited) afterQueuedUpload(replay);
                  else {
                    bodyFinishedWaiters.push(replay);
                    bodyAccumulator.resume();
                  }
                  if (!req.readableEnded) req.resume();
                }
                return;
              }
              releaseSlot();
              if (upstreamRes.destroyed && !upstreamRes.complete) {
                pendingOutcome = 'upstream_error_before_headers';
                sendJson(res, 502, { type: 'error', error: { type: 'api_error', message: 'gateway upstream failure' } });
                return;
              }
              if (!requestBodyFinished) req.resume();
              forwardResponse(upstreamRes, status, family);
            };
            switchAccount().catch((error) => res.destroy(error));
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
          for (let backup = failover.nextBackup({ family }); backup; backup = failover.nextBackup({ family })) {
            const nextSlot = inference
              ? concurrency.tryAcquire({ accountId: backup.id, deviceId: device.id, limitsFor }) : null;
            if (inference && !nextSlot) continue;
            const token = backupToken(backup);
            if (!token) {
              nextSlot?.release();
              continue;
            }
            releaseSlot();
            slot = nextSlot;
            failoversUsed += 1;
            superseded = true;
            const limited = account;
            log('claude_proxy_burst_failover', {
              stage: 'response',
              device_id: device.id,
              from_account_id: limited.id,
              to_account_id: backup.id,
            });
            account = backup;
            headers.authorization = `Bearer ${token}`;
            upstreamRes.once('error', () => {});
            upstreamRes.destroy();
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
          superseded = true;
          activeUpstreamRes = upstreamRes;
          let settled = false;
          const retry = () => {
            if (settled) return;
            settled = true;
            activeUpstreamRes = null;
            if (stopped() || clientAborted || metricFinalized) return;
            retryTimer = setTimeout(() => {
              retryTimer = null;
              sendUpstream(bodyBuffer ?? Buffer.concat(bodyChunks));
            }, nextRetryDelayMs(upstreamRes.headers['retry-after']));
            if (typeof retryTimer.unref === 'function') retryTimer.unref();
          };
          for (const event of ['end', 'aborted', 'error', 'close']) upstreamRes.once(event, retry);
          upstreamRes.resume();
          return;
        }

        if (RETRYABLE_UPSTREAM_STATUS.has(status)) {
          activeUpstreamRes = upstreamRes;
          const chunks = [];
          let bytes = 0;
          let settled = false;
          const settle = () => {
            if (settled || stopped() || metricFinalized || pendingOutcome) return;
            settled = true;
            if (!upstreamRes.complete) {
              pendingOutcome = 'upstream_error_before_headers';
              sendJson(res, 502, { type: 'error', error: { type: 'api_error', message: 'gateway upstream failure' } });
              return;
            }
            forwardResponse(upstreamRes, status, family, Readable.from(chunks));
          };
          for (const event of ['end', 'aborted', 'error', 'close']) upstreamRes.once(event, settle);
          const collect = (chunk) => {
            bytes += chunk.length;
            chunks.push(chunk);
            if (bytes <= 1024 * 1024) return;
            settled = true;
            upstreamRes.pause();
            upstreamRes.off('data', collect);
            upstreamRes.unshift(Buffer.concat(chunks));
            forwardResponse(upstreamRes, status, family);
          };
          upstreamRes.on('data', collect);
          return;
        }
        forwardResponse(upstreamRes, status, family);
      },
    );

    function forwardResponse(upstreamRes, status, family, source = upstreamRes) {
      attemptSettled = true;
      activeUpstreamRes = source;
      if (status >= 400 && !requestBodyFinished) {
        // Refused before the upload ended: the upstream has stopped reading,
        // so take the rest in here or the client's connection stalls.
        bodyAccumulator.unpipe(upstreamReq);
        bodyAccumulator.resume();
      }
      if (status >= 200 && status < 300) {
        if (sessionKey) concurrency.rememberSession(sessionKey, account.id);
        exhaustion.succeeded(account.id, Date.now(), { family });
        failover.recordMove();
      }
      upstreamTtfbMs = Math.max(0, Math.round(performance.now() - startedAtMonotonic));
      upstreamStatus = status;
      const requestId = upstreamRes.headers['request-id'] ?? upstreamRes.headers['x-request-id'];
      upstreamRequestId = typeof requestId === 'string' ? requestId : null;
      res.writeHead(status, {
        ...responseHeaders(upstreamRes.headers),
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      const responseFormat = upstreamPath === '/v1/messages' && status >= 200 && status < 400
        ? responseUsageFormat(upstreamRes.headers['content-type'])
        : null;
      const observers = [];
      if (responseFormat && requestMetrics?.enqueueRequest) {
        try {
          observers.push(usageObserver(responseUsageParserFactory({ format: responseFormat })));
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
      source.pipe(responseObservation.stream).pipe(res);
      source.on('end', () => {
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
      source.once('aborted', () => failResponse(new Error('upstream response aborted')));
      source.once('error', failResponse);
      source.once('close', () => {
        if (!upstreamEnded && !upstreamRes.complete) {
          failResponse(new Error('upstream response closed before completion'));
        }
      });
    }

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
    if (!pendingOutcome) pendingOutcome = waitingFor || drainingQueuedUpload ? 'client_disconnected' : 'client_aborted';
    if (pendingOutcome === 'client_aborted') clientAborted = true;
    cancelPendingRetry();
    finalizeMetric(pendingOutcome, upstreamStatus);
    if (currentUpstreamReq && !currentUpstreamReq.destroyed) currentUpstreamReq.destroy();
    if (activeUpstreamRes && !activeUpstreamRes.destroyed) activeUpstreamRes.destroy();
  });
  req.once('aborted', () => {
    if (metricFinalized) return;
    clientAborted = true;
    pendingOutcome = waitingFor || drainingQueuedUpload ? 'client_disconnected' : 'client_aborted';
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

  requestMetadata.stream.pipe(requestLimit.stream).pipe(bodyAccumulator);
  // A client can leave while queued without this process seeing it: the close
  // sits behind upload bytes nobody has read. So after a wait the whole upload
  // is taken in first, and only one that arrives complete from a client still
  // connected goes upstream. (An interim 1xx answer would reveal the close
  // sooner, but nginx relays it as the final response.)
  if (waitedForAdmission && req.socket?.isPaused()) {
    afterQueuedUpload(() => sendUpstream(Buffer.concat(bodyChunks)));
  } else {
    bodyAccumulator.pipe(sendUpstream(null));
  }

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
        res.once('finish', () => {
          if (!req.destroyed) req.destroy();
        });
        sendJson(res, 403, refusalBody(refusal), { Connection: 'close' });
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
