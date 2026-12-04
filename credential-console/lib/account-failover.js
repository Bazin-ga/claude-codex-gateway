import { Buffer } from 'node:buffer';
import zlib from 'node:zlib';
import { isGuestDevice, isGuestPoolAccount } from './guest-keys.js';
import {
  expiringChoiceStands,
  expiringHoldUntil,
  expiringMoveHolds,
  expiringQuotaStatus,
  isExpiringMove,
  normalizeExpiringQuota,
} from './expiring-quota.js';

/**
 * Quota-exhaustion failover: when an account's subscription allowance is used
 * up, carry on with a backup account instead of handing the 429 to the client.
 *
 * The upstream refuses an exhausted account before it has produced a single
 * byte of the answer, and the gateway has not written anything to the client
 * by then either. So the same request body can be sent again under a backup
 * account's credential and the client only ever sees the backup's answer: the
 * conversation carries on, one round trip later. Thinking-block signatures are
 * valid across accounts, so a conversation started on one account continues on
 * another; what does not carry over is the prompt cache, so the first turn on
 * the backup is billed for its whole input.
 *
 * Only a refusal that means "this account's allowance is gone" moves anything.
 * A transient 429 — a burst limit, a malformed request an OAuth credential
 * answers with a bare 429 — is passed through untouched, because moving a
 * device off a healthy account would just spend the backup for nothing.
 *
 * Off by default, per account: an account nobody configured behaves exactly as
 * it did before this existed.
 */

/** How many backups one account may name. More would be a pool, not a list. */
export const FAILOVER_MAX_BACKUPS = 8;

/**
 * How long an exhausted account is avoided when the refusal did not say when
 * it resets. Short, so an account whose limit was transient is retried soon;
 * a refusal that does carry a reset time is believed instead.
 */
export const FAILOVER_UNKNOWN_RESET_MS = 15 * 60_000;

/**
 * How often an account the upstream refused is re-checked for an early
 * recovery, off the request path. The reset time a refusal announces is an
 * upper bound, not a promise: on Chicago (2026-10-18) an account refused with a
 * 19:30 reset was answering again at 17:00. That used to be found by spending
 * a member's request on a probe every few minutes, which on a console whose
 * accounts are all exhausted meant every request first collected one 429 per
 * account. The usage endpoint answers the same question for free.
 */
export const EXHAUSTION_RECHECK_INTERVAL_MS = 5 * 60_000;

/**
 * Remaining quota a usage reading has to show before a refused account is
 * believed recovered. Above zero rather than at it: a window reported at 99.6%
 * used is the reading the upstream refuses on, rounded.
 */
const RECOVERED_MIN_REMAINING_PERCENT = 2;

/** The largest refusal body kept for replay; a real one is a few hundred bytes. */
const MAX_REPLAY_BODY_BYTES = 16 * 1024;

/** The longest a refusal's reset time is believed: one weekly window. */
const MAX_EXHAUSTION_MS = 8 * 24 * 60 * 60_000;

/** Enough for every account a console holds, with room to spare. */
const MAX_TRACKED_ACCOUNTS = 256;

const CLAUDE_UNIFIED_PREFIX = 'anthropic-ratelimit-unified-';

/**
 * The stored setting, normalized. Anything that is not an explicit `true`
 * reads as off, and the backup list keeps only distinct, non-empty ids: a
 * record that cannot be understood must not be able to move traffic.
 */
export function normalizeAccountFailover(value) {
  const ids = Array.isArray(value?.backup_account_ids) ? value.backup_account_ids : [];
  const backupAccountIds = [];
  for (const id of ids) {
    if (typeof id !== 'string' || !id || id.length > 128) continue;
    if (backupAccountIds.includes(id)) continue;
    backupAccountIds.push(id);
    if (backupAccountIds.length === FAILOVER_MAX_BACKUPS) break;
  }
  return { enabled: value?.enabled === true, backup_account_ids: backupAccountIds };
}

function header(headers, name) {
  const value = headers?.[name];
  if (Array.isArray(value)) return typeof value[0] === 'string' ? value[0] : null;
  return typeof value === 'string' ? value : null;
}

/**
 * The epoch-seconds reset stamp the upstream sends, as milliseconds, or null.
 */
function resetMs(value) {
  if (typeof value !== 'string' || !/^\s*\d+(\.\d+)?\s*$/.test(value)) return null;
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 1000) : null;
}

/**
 * Whether a Claude response is the upstream saying this account's allowance is
 * used up, and if so which window and until when.
 *
 * Claude Code itself reads `anthropic-ratelimit-unified-status: rejected` as
 * hard exhaustion, so the gateway uses the same signal. The representative
 * claim names the window that ran out (`five_hour`, `seven_day`, ...).
 *
 * `scope` says what ran out. A refusal whose five-hour and seven-day windows
 * are both reported open is a narrower limit — a model's own weekly allowance
 * (Fable's, refused as `seven_day_overage_included` with 5h and 7d
 * `allowed`, Chicago 2026-10-25) — and the account still answers every other
 * model. Taking that for the whole account took claude-shawn out of every
 * failover chain until Fable's reset five days later, with its five-hour
 * window unused. So is one that reports neither window: the request was
 * judged on usage credits alone, which is how an organization plan that does
 * not include a model refuses it once its spend cap is reached (claude-atropos
 * refused only Fable that way, claim `overage`, while answering Opus).
 */
export function claudeQuotaRejection(statusCode, headers) {
  if (statusCode !== 429) return null;
  if (header(headers, `${CLAUDE_UNIFIED_PREFIX}status`)?.trim().toLowerCase() !== 'rejected') {
    return null;
  }
  const claim = header(headers, `${CLAUDE_UNIFIED_PREFIX}representative-claim`)?.trim() || null;
  const baseWindows = ['5h', '7d'].map((name) => header(headers, `${CLAUDE_UNIFIED_PREFIX}${name}-status`)
    ?.trim().toLowerCase());
  const baseOpen = baseWindows.every((status) => status && status !== 'rejected');
  const baseUnreported = baseWindows.every((status) => !status);
  return {
    claim: claim && /^[a-z0-9_]{1,40}$/i.test(claim) ? claim : null,
    resetsAtMs: resetMs(header(headers, `${CLAUDE_UNIFIED_PREFIX}reset`)),
    scope: baseOpen || baseUnreported ? 'model' : 'account',
  };
}

/**
 * The model family a Claude model id belongs to (`claude-fable-5-1` → fable),
 * which is what a model's own allowance is counted against; null when the id
 * names none the gateway knows.
 */
export function claudeModelFamily(model) {
  const match = /(fable|opus|sonnet|haiku)/i.exec(String(model ?? ''));
  return match ? match[1].toLowerCase() : null;
}

/** A small upstream error body, decoded; null when it cannot be read. */
function decodeErrorBody(body, contentEncoding) {
  const encoding = String(contentEncoding ?? '').trim().toLowerCase();
  try {
    if (!encoding || encoding === 'identity') return body.toString('utf8');
    if (encoding === 'gzip') return zlib.gunzipSync(body).toString('utf8');
    if (encoding === 'br') return zlib.brotliDecompressSync(body).toString('utf8');
    if (encoding === 'deflate') return zlib.inflateSync(body).toString('utf8');
    if (encoding === 'zstd' && typeof zlib.zstdDecompressSync === 'function') {
      return zlib.zstdDecompressSync(body).toString('utf8');
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Whether a Codex 429 is chatgpt.com saying the account's included quota is
 * used up. That refusal is a JSON body of type `usage_limit_reached` with the
 * reset in epoch seconds — the shape the CLI shows as "usage limit reached,
 * try again at …". The status line alone cannot tell it from a burst limit, so
 * the body is read; it is a few hundred bytes.
 */
export function codexQuotaRejection(statusCode, body, { contentEncoding = null, now = Date.now() } = {}) {
  if (statusCode !== 429 || !Buffer.isBuffer(body)) return null;
  const text = decodeErrorBody(body, contentEncoding);
  if (text === null) return null;
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  const error = parsed?.error;
  if (error?.type !== 'usage_limit_reached') return null;
  let resetsAtMs = null;
  const resetsAt = Number(error.resets_at);
  const resetsIn = Number(error.resets_in_seconds);
  if (Number.isFinite(resetsAt) && resetsAt > 0) resetsAtMs = Math.round(resetsAt * 1000);
  else if (Number.isFinite(resetsIn) && resetsIn > 0) resetsAtMs = now + Math.round(resetsIn * 1000);
  const code = typeof error.code === 'string' && /^[a-z0-9_]{1,60}$/i.test(error.code) ? error.code : null;
  return { claim: code, resetsAtMs };
}

/** The quota headers chatgpt.com puts on a Codex 429, for the log line. */
export function codexRateLimitHeaders(headers) {
  const picked = {};
  for (const [name, value] of Object.entries(headers ?? {})) {
    if (!name.startsWith('x-codex-') && name !== 'retry-after') continue;
    if (name === 'x-codex-turn-state') continue;
    const text = Array.isArray(value) ? value.join(',') : String(value);
    picked[name] = text.slice(0, 200);
  }
  return picked;
}

/**
 * The upstream's rate-limit headers on a 429, for the log line. None of these
 * carry a credential or anything about the request; they are what tells an
 * operator which window ran out.
 */
export function claudeRateLimitHeaders(headers) {
  const picked = {};
  for (const [name, value] of Object.entries(headers ?? {})) {
    if (!name.startsWith(CLAUDE_UNIFIED_PREFIX) && name !== 'retry-after') continue;
    const text = Array.isArray(value) ? value.join(',') : String(value);
    picked[name] = text.slice(0, 200);
  }
  return picked;
}

/**
 * Which accounts are known to be out of allowance, and until when.
 *
 * Fed by refusals the proxy has just seen, so a device still pointed at an
 * exhausted account goes straight to its backup instead of first collecting
 * another refusal — the upstream sees fewer requests against the exhausted
 * account than it did before failover existed, not more.
 *
 * In memory on purpose: a restart forgets it, and the first request after that
 * relearns it from the upstream at the cost of one refusal.
 */
export class QuotaExhaustion {
  constructor() {
    this.accounts = new Map();
    // Refusals of one model family on an account, keyed by modelKey(): the
    // account itself still answers every other model.
    this.models = new Map();
    // When each account last answered successfully.
    this.succeededAt = new Map();
  }

  /**
   * Record a refusal. `reply` is the refusal itself — the status headers and
   * body the upstream sent — kept so that later requests for this account can
   * be answered with it here instead of being sent to collect it again.
   */
  mark(accountId, refusal = {}, now = Date.now()) {
    if (typeof accountId !== 'string' || !accountId) return null;
    return remember(this.accounts, accountId, refusal, now);
  }

  /** Record a refusal that only covers one model family on the account. */
  markModel(accountId, family, refusal = {}, now = Date.now()) {
    if (typeof accountId !== 'string' || !accountId || !family) return null;
    return remember(this.models, modelKey(accountId, family), refusal, now);
  }

  /** The entry while it is still in force, otherwise null (and forgotten). */
  exhausted(accountId, now = Date.now()) {
    return inForce(this.accounts, accountId, now);
  }

  /** The model-family refusal on an account while it is in force, otherwise null. */
  modelExhausted(accountId, family, now = Date.now()) {
    if (!family) return null;
    return inForce(this.models, modelKey(accountId, family), now);
  }

  clear(accountId) {
    this.accounts.delete(accountId);
  }

  clearModel(accountId, family) {
    this.models.delete(modelKey(accountId, family));
  }

  /**
   * The account just answered. Whatever a refusal or the last usage poll said,
   * it is not exhausted now — and nor is the model family it answered for.
   */
  succeeded(accountId, now = Date.now(), { family = null } = {}) {
    if (typeof accountId !== 'string' || !accountId) return;
    this.accounts.delete(accountId);
    if (family) this.models.delete(modelKey(accountId, family));
    this.succeededAt.delete(accountId);
    this.succeededAt.set(accountId, now);
    while (this.succeededAt.size > MAX_TRACKED_ACCOUNTS) {
      this.succeededAt.delete(this.succeededAt.keys().next().value);
    }
  }

  /**
   * The refused accounts due an early-recovery check, oldest check first.
   * Claims each one, so overlapping sweeps do not check the same account twice.
   */
  dueForRecheck(now = Date.now(), intervalMs = EXHAUSTION_RECHECK_INTERVAL_MS) {
    const due = [];
    for (const [map, isModel] of [[this.accounts, false], [this.models, true]]) {
      for (const [key, entry] of map) {
        if (entry.until <= now) {
          map.delete(key);
          continue;
        }
        if (now - entry.checkedAt < intervalMs) continue;
        entry.checkedAt = now;
        due.push({
          accountId: isModel ? entry.accountId : key,
          family: isModel ? entry.family : null,
          claim: entry.claim,
          until: entry.until,
        });
      }
    }
    return due;
  }

  /** Whether the account has answered since `sinceMs`. */
  succeededSince(accountId, sinceMs) {
    const at = this.succeededAt.get(accountId);
    return Number.isFinite(at) && Number.isFinite(sinceMs) && at > sinceMs;
  }
}

function modelKey(accountId, family) {
  return `${accountId}\n${family}`;
}

function remember(map, key, { resetsAtMs = null, claim = null, reply = null } = {}, now = Date.now()) {
  const until = Number.isFinite(resetsAtMs) && resetsAtMs > now
    ? Math.min(resetsAtMs, now + MAX_EXHAUSTION_MS)
    : now + FAILOVER_UNKNOWN_RESET_MS;
  const [accountId, family = null] = key.split('\n');
  const entry = { accountId, family, until, claim, markedAt: now, checkedAt: now, reply: replayableReply(reply) };
  map.delete(key);
  map.set(key, entry);
  while (map.size > MAX_TRACKED_ACCOUNTS) {
    map.delete(map.keys().next().value);
  }
  return entry;
}

function inForce(map, key, now) {
  const entry = map.get(key);
  if (!entry) return null;
  if (entry.until <= now) {
    map.delete(key);
    return null;
  }
  return entry;
}

/**
 * A refusal worth replaying: a 429 with its headers and a small body. Anything
 * else is not kept, and an account marked without one is still skipped as a
 * backup — it is just not answered for locally.
 */
function replayableReply(reply) {
  if (!reply || typeof reply !== 'object') return null;
  const body = Buffer.isBuffer(reply.body) ? reply.body : null;
  if (!body || body.length > MAX_REPLAY_BODY_BYTES) return null;
  const headers = {};
  for (const [name, value] of Object.entries(reply.headers ?? {})) {
    // A request id names the request that was refused, not the one being
    // answered; a length is recomputed when the body is sent.
    if (['request-id', 'x-request-id', 'x-oai-request-id', 'content-length', 'x-codex-turn-state']
      .includes(name)) continue;
    if (typeof value === 'string' || (Array.isArray(value) && value.every((v) => typeof v === 'string'))) {
      headers[name] = value;
    }
  }
  return { headers, body };
}

/**
 * The windows a refusal's claim refers to, as the usage reader names them, or
 * null when the claim cannot be matched to a polled window. Claude names the
 * window it refused on; a Codex refusal names none, and any used-up window
 * refuses it.
 */
function windowsForClaim(provider, claim, family = null) {
  // A model family's own allowance is the usage reading's `<family>_weekly`.
  if (family) return [`${family}_weekly`];
  if (provider === 'codex') return ['five_hour', 'weekly', 'primary', 'secondary'];
  if (claim === 'five_hour') return ['five_hour'];
  if (claim === 'seven_day') return ['weekly'];
  // An overage refusal is a spend-cap refusal, not proof that the base
  // five-hour or weekly allowance is gone. Treat it like the base windows so
  // a usage reading can clear it as soon as those windows have room again.
  if (claim === 'overage') return ['five_hour', 'weekly'];
  return null;
}

/**
 * Whether a fresh usage reading shows a refused account usable again before
 * the reset it announced. Conservative on purpose: a reading that failed, a
 * claim the poll has no window for, or a window still at its limit all say no,
 * and the account simply waits for its reset or for a member's request to be
 * answered by it.
 */
export function usageShowsRecovered(snapshot, { provider, claim = null, family = null } = {}) {
  if (snapshot?.status !== 'available' || !Array.isArray(snapshot.windows)) return false;
  const kinds = windowsForClaim(provider, claim, family);
  if (!kinds) return false;
  const windows = snapshot.windows.filter((entry) => kinds.includes(entry?.kind));
  if (!windows.length) return false;
  return windows.every((entry) => Number.isFinite(entry.remaining_percent)
    && entry.remaining_percent >= RECOVERED_MIN_REMAINING_PERCENT);
}

/**
 * Check every refused account due for it against a fresh usage reading, and
 * forget the refusal of any that has recovered early. Runs on a timer in the
 * console, never on a member's request.
 */
export async function recheckExhaustedAccounts({
  store,
  refreshUsage,
  exhaustion = quotaExhaustion,
  log = () => {},
  now = Date.now(),
  shouldStop = () => false,
}) {
  for (const { accountId, family, claim } of exhaustion.dueForRecheck(now)) {
    if (shouldStop()) return;
    const forget = () => (family ? exhaustion.clearModel(accountId, family) : exhaustion.clear(accountId));
    const account = store.accountById(accountId);
    if (!account) {
      forget();
      continue;
    }
    let snapshot = null;
    try {
      snapshot = await refreshUsage(accountId);
    } catch {
      snapshot = null;
    }
    if (usageShowsRecovered(snapshot, { provider: account.provider, claim, family })) {
      forget();
      log('quota_exhaustion_cleared', {
        account_id: accountId,
        reason: 'usage_recovered',
        claim,
        ...(family ? { model_family: family } : {}),
      });
    }
  }
}

/** When a usage reading was taken, or null. */
function snapshotTakenAt(snapshot) {
  const at = Date.parse(String(snapshot?.observed_at ?? snapshot?.fetched_at ?? ''));
  return Number.isFinite(at) ? at : null;
}

/**
 * When the windows a reading shows used up reset — the latest of them, since
 * the account is only usable once all have — or null if it shows none used up
 * or does not say.
 */
export function usageExhaustedUntil(snapshot, now = Date.now()) {
  const windows = Array.isArray(snapshot?.windows) ? snapshot.windows : [];
  let until = null;
  for (const entry of windows) {
    if (!['five_hour', 'weekly', 'primary', 'secondary'].includes(entry?.kind)) continue;
    if (!(Number.isFinite(entry.remaining_percent) && entry.remaining_percent <= 0)) continue;
    const resetsAt = Date.parse(String(entry.resets_at ?? ''));
    if (Number.isFinite(resetsAt) && resetsAt > now && (until === null || resetsAt > until)) until = resetsAt;
  }
  return until;
}

/**
 * Whether an account counts as exhausted, from a refusal the gateway saw or
 * from the usage reading — unless it has answered since that reading was
 * taken, which outranks an hour-old poll.
 */
export function knownExhausted(accountId, {
  exhaustion = quotaExhaustion,
  snapshot = null,
  exhaustedBy = usageShowsExhausted,
  now = Date.now(),
} = {}) {
  if (exhaustion.exhausted(accountId, now)) return true;
  if (!exhaustedBy(snapshot, now)) return false;
  const takenAt = snapshotTakenAt(snapshot);
  return !(takenAt !== null && exhaustion.succeededSince(accountId, takenAt));
}

export const quotaExhaustion = new QuotaExhaustion();

/**
 * Whether the hourly usage poll already shows an account's allowance as gone.
 *
 * Only the windows every request draws on count. A model-specific window
 * (`fable_weekly`) running out only stops that model, and refusing the whole
 * account as a backup on that basis would waste it; if a request for that
 * model is refused there, the refusal itself moves on to the next backup.
 */
export function usageShowsExhausted(snapshot, now = Date.now()) {
  const windows = Array.isArray(snapshot?.windows) ? snapshot.windows : [];
  return windows.some((entry) => {
    if (!['five_hour', 'weekly', 'primary', 'secondary'].includes(entry?.kind)) return false;
    if (!(Number.isFinite(entry.remaining_percent) && entry.remaining_percent <= 0)) return false;
    const resetsAt = Date.parse(String(entry.resets_at ?? ''));
    return !Number.isFinite(resetsAt) || resetsAt > now;
  });
}

/**
 * Whether the usage reading shows a model family's own allowance (its
 * `<family>_weekly` window) used up on the account. Only that model is
 * stopped by it; see usageShowsExhausted for the windows that stop everything.
 */
export function usageShowsModelExhausted(snapshot, family, now = Date.now()) {
  if (!family) return false;
  const windows = Array.isArray(snapshot?.windows) ? snapshot.windows : [];
  return windows.some((entry) => {
    if (entry?.kind !== `${family}_weekly`) return false;
    if (!(Number.isFinite(entry.remaining_percent) && entry.remaining_percent <= 0)) return false;
    const resetsAt = Date.parse(String(entry.resets_at ?? ''));
    return !Number.isFinite(resetsAt) || resetsAt > now;
  });
}

/**
 * The account a device should fail over to, or null when no backup is usable.
 *
 * `homeAccount` is the account whose backup list governs: the one the device
 * was on before any failover. Backups are tried in the order configured, and a
 * backup is skipped when it is the wrong provider, unusable, already tried for
 * this request, known exhausted, or shown exhausted by the last usage poll.
 */
export function chooseFailoverAccount({
  store,
  homeAccount,
  // The device being moved, when known: a private backup it is not listed on
  // is skipped like an unusable one.
  device = null,
  exclude = [],
  exhaustion = quotaExhaustion,
  usageSnapshotFor = () => null,
  exhaustedBy = usageShowsExhausted,
  acceptCandidate = () => true,
  allowLastResort = true,
  // The model family the request is for, when known: a backup whose own
  // allowance for it is gone cannot answer it either.
  family = null,
  // The chain to walk, when it is not simply the home account's own; see
  // deviceFailoverChain.
  chain = null,
  now = Date.now(),
}) {
  const policy = chain ?? normalizeAccountFailover(homeAccount?.failover);
  if (!policy.enabled) return null;
  // Accounts only the usage reading shows as used up, in chain order: tried
  // when nothing else is left, because the reading can be an hour old and a
  // Codex account past its included quota may still answer on credits. One the
  // upstream itself refused is never among them: it is skipped until it resets
  // or is seen to recover.
  const lastResort = [];
  for (const id of policy.backup_account_ids) {
    if (id === homeAccount.id || exclude.includes(id)) continue;
    const candidate = store.accountById(id);
    if (!candidate || candidate.provider !== homeAccount.provider) continue;
    if (!['healthy', 'stored'].includes(candidate.status)) continue;
    if (typeof store.failoverCandidateProblem === 'function'
      && store.failoverCandidateProblem(candidate, device)) continue;
    if (!acceptCandidate(candidate)) continue;
    let snapshot = null;
    try {
      snapshot = usageSnapshotFor(candidate.id);
    } catch {
      snapshot = null;
    }
    if (exhaustion.exhausted(candidate.id, now)) continue;
    if (exhaustion.modelExhausted(candidate.id, family, now)) continue;
    if (knownExhausted(candidate.id, { exhaustion, snapshot, exhaustedBy, now })
      || usageShowsModelExhausted(snapshot, family, now)) {
      lastResort.push(candidate);
      continue;
    }
    return candidate;
  }
  return allowLastResort ? lastResort[0] ?? null : null;
}

/**
 * Apply one edit from the console to an account's failover policy.
 *
 * The console edits a chain one step at a time — switch it on or off, add a
 * backup, remove one, move one earlier — rather than resubmitting a list, so a
 * page listing a hundred accounts never has to render a hundred choices per
 * row. Returns the new `{ enabled, backup_account_ids }`; the store validates
 * it. Removing the last backup turns failover off, since a chain with nothing
 * in it cannot be on.
 */
export function applyFailoverEdit(current, { op, accountId = null, order = null } = {}) {
  const policy = normalizeAccountFailover(current);
  let enabled = policy.enabled;
  const ids = [...policy.backup_account_ids];
  const index = accountId ? ids.indexOf(accountId) : -1;
  if (op === 'enable') enabled = true;
  else if (op === 'disable') enabled = false;
  else if (op === 'add') {
    if (!accountId) throw new Error('choose an account to add');
    if (index !== -1) throw new Error('that account is already a backup');
    if (ids.length >= FAILOVER_MAX_BACKUPS) {
      throw new Error(`at most ${FAILOVER_MAX_BACKUPS} backup accounts`);
    }
    ids.push(accountId);
  } else if (op === 'remove') {
    if (index === -1) throw new Error('that account is not a backup');
    // Removing is the only edit that can leave nothing behind.
    ids.splice(index, 1);
    if (ids.length === 0) enabled = false;
  } else if (op === 'up') {
    if (index === -1) throw new Error('that account is not a backup');
    if (index > 0) [ids[index - 1], ids[index]] = [ids[index], ids[index - 1]];
  } else if (op === 'down') {
    if (index === -1) throw new Error('that account is not a backup');
    if (index < ids.length - 1) [ids[index], ids[index + 1]] = [ids[index + 1], ids[index]];
  } else if (op === 'order') {
    // A whole new order, from dragging. It has to be the same accounts, just
    // rearranged: a page that went stale must not add or drop one by accident.
    const next = Array.isArray(order) ? order : [];
    if (next.length !== ids.length || new Set(next).size !== next.length
      || !next.every((id) => ids.includes(id))) {
      throw new Error('the backup list changed meanwhile; reload and try again');
    }
    return { enabled, backup_account_ids: next };
  } else {
    throw new Error('unknown failover change');
  }
  return { enabled, backup_account_ids: ids };
}

/**
 * Everything a proxy decides about failover before it sends anything.
 *
 * The backup list that governs is the home account's: the one the device was
 * on before the gateway moved it, if it did. A moved device whose home has
 * since reset goes back first. A device still pointed at an account known to
 * be exhausted — from a refusal another device just collected, or from the
 * usage reading — goes straight to a backup instead of asking again.
 *
 * Returns the account to start with and a `nextBackup()` that hands out each
 * remaining usable backup once, plus what `recordMove()` needs to move the
 * device itself once a backup has answered.
 */
export function beginFailover({
  store,
  device,
  account,
  exhaustion = quotaExhaustion,
  usageSnapshotFor = () => null,
  exhaustedBy = usageShowsExhausted,
  acceptCandidate: acceptOtherwise = () => true,
  // Whether an account is being held back from this device for a reason that
  // is not exhaustion — a Claude account under its reserve threshold. Returns
  // null, or what is known about the hold: `{ until }`, the epoch
  // milliseconds it ends at when that is known. Such an account is neither
  // gone back to nor failed over to, and unlike a doubted one it is not worth
  // a try: the upstream would answer, which is exactly what is being avoided.
  reservedFor = () => null,
  // The Claude model family the request is for, when the gateway has read it
  // already; see claudeModelFamily.
  family = null,
  // The console's expiring-quota settings (see expiring-quota.js); read from
  // the store when not given.
  expiringQuota = undefined,
  // The freshest usage reading for an account, for judging whether its weekly
  // allowance is expiring unused. Defaults to the usage snapshot; a proxy that
  // sees fresher figures on its own traffic passes those.
  quotaReadingFor = null,
  log = () => {},
  logPrefix,
  now = Date.now,
}) {
  const held = (candidate) => {
    try {
      return reservedFor(candidate) ?? null;
    } catch {
      return null;
    }
  };
  const acceptCandidate = (candidate) => !held(candidate) && acceptOtherwise(candidate);
  const marker = device.account_failover;
  const markerHome = marker && marker.account_id === account.id
    ? store.accountById(marker.home_account_id)
    : null;
  const homeAccount = markerHome?.provider === account.provider ? markerHome : account;
  const chain = deviceFailoverChain(store, device, homeAccount);
  const enabled = chain.enabled;
  const snapshot = (id) => {
    try {
      return usageSnapshotFor(id);
    } catch {
      return null;
    }
  };
  const isExhausted = (id) => knownExhausted(id, {
    exhaustion,
    snapshot: snapshot(id),
    exhaustedBy,
    now: now(),
  });
  let expiringSettings;
  try {
    expiringSettings = normalizeExpiringQuota(expiringQuota === undefined
      ? store.expiringQuotaSettings?.()
      : expiringQuota);
  } catch {
    expiringSettings = normalizeExpiringQuota(null);
  }
  const expiringOn = enabled && expiringSettings.enabled;
  const expiringStatus = (candidate) => {
    let reading = null;
    try {
      reading = quotaReadingFor ? quotaReadingFor(candidate.id) : snapshot(candidate.id);
    } catch {
      reading = null;
    }
    return expiringQuotaStatus(candidate, reading, expiringSettings, now());
  };
  // An account worth moving to for its expiring quota. A guest key is only
  // ever moved onto an account open to guests: what a guest may fall back on
  // when its own account runs out is not a place to send it while that account
  // still answers.
  const expiringTarget = (candidate) => acceptCandidate(candidate)
    && (!isGuestDevice(device) || isGuestPoolAccount(candidate))
    && expiringStatus(candidate).qualifies;
  // A device moved here for expiring quota stays while its hold lasts, as long
  // as the account can still serve: a refusal or a broken credential ends the
  // stay like any other failover.
  const holdingExpiring = Boolean(markerHome) && isExpiringMove(marker)
    && ['healthy', 'stored'].includes(account.status)
    && !isExhausted(account.id)
    && !held(account)
    && !store.failoverCandidateProblem?.(account, device)
    && expiringMoveHolds(marker, { settings: expiringSettings, status: expiringStatus(account), now: now() });
  let current = account;
  // The account the device row points at, which is where a persistent move
  // has to start from.
  let deviceSelectedId = account.id;
  // The return_after stamp is only the reset the refusal announced. An
  // account can answer again sooner, and a fresh usage reading (or a
  // successful request) clears the exhaustion entry; when that happens the
  // device should go home immediately, not wait for the announced reset.
  if (markerHome && homeAccount === markerHome && !holdingExpiring
    && ['healthy', 'stored'].includes(markerHome.status)
    && !isExhausted(markerHome.id)
    && !held(markerHome)
    && !store.failoverCandidateProblem?.(markerHome, device)) {
    log(`${logPrefix}_quota_failback`, {
      device_id: device.id,
      from_account_id: account.id,
      to_account_id: markerHome.id,
    });
    store.failbackDeviceAccount?.({ deviceId: device.id, reason: 'home account reset' })
      ?.catch?.((error) => log(`${logPrefix}_failback_persist_failed`, {
        device_id: device.id,
        code: error?.code ?? error?.name ?? 'unknown',
      }));
    current = markerHome;
    deviceSelectedId = markerHome.id;
  } else if (markerHome && homeAccount === markerHome && !holdingExpiring && isExpiringMove(marker)) {
    // The stay is over but home still cannot take the device back — it was
    // already away on a backup when it was moved here. It goes back to that
    // backup rather than staying on, and spending, an account it was only
    // lent while its quota was expiring.
    const previous = marker.from_account_id && marker.from_account_id !== account.id
      ? store.accountById(marker.from_account_id)
      : null;
    if (previous?.provider === account.provider
      && ['healthy', 'stored'].includes(previous.status)
      && !isExhausted(previous.id)
      && !held(previous)
      && !store.failoverCandidateProblem?.(previous, device)) {
      log(`${logPrefix}_expiring_quota_return`, {
        device_id: device.id,
        from_account_id: account.id,
        to_account_id: previous.id,
        home_account_id: markerHome.id,
      });
      store.failoverDeviceAccount?.({
        deviceId: device.id,
        homeAccountId: markerHome.id,
        fromAccountId: account.id,
        toAccountId: previous.id,
        returnAfterMs: exhaustion.exhausted(markerHome.id, now())?.until
          ?? usageExhaustedUntil(snapshot(markerHome.id), now())
          ?? now() + FAILOVER_UNKNOWN_RESET_MS,
        reason: `expiring quota on ${account.alias} is over; back to ${previous.alias}`,
      })?.catch?.((error) => log(`${logPrefix}_failover_persist_failed`, {
        device_id: device.id,
        to_account_id: previous.id,
        code: error?.code ?? error?.name ?? 'unknown',
      }));
      current = previous;
      deviceSelectedId = previous.id;
    }
  }
  const tried = [current.id];
  const state = {
    enabled,
    homeAccount,
    account: current,
    // The account this request was moved off, once it has been.
    failedOverFrom: null,
    // Whether any move was for the account as a whole. Only such a move is
    // made the device's own: one made because a single model's allowance ran
    // out leaves every other model on the account the device is on.
    accountWide: false,
    nextBackup({ allowLastResort = true, family: requestFamily = family } = {}) {
      if (!enabled) return null;
      const pick = (options) => chooseFailoverAccount({
        family: requestFamily,
        store,
        homeAccount,
        chain,
        device,
        exclude: tried,
        exhaustion,
        usageSnapshotFor: snapshot,
        exhaustedBy,
        acceptCandidate,
        now: now(),
        ...options,
      });
      // A backup whose week is about to reset unused goes first; the chain's
      // own order decides among the rest.
      const backup = (expiringOn
        ? pick({ allowLastResort: false, acceptCandidate: expiringTarget })
        : null) ?? pick({ allowLastResort });
      if (backup) tried.push(backup.id);
      return backup;
    },
    /** Note that the request now runs on `backup` instead of the current account. */
    moveTo(backup, { accountWide = true, credentialRejected = false } = {}) {
      state.failedOverFrom ??= state.account;
      state.accountWide ||= accountWide;
      state.credentialMove ||= credentialRejected;
      state.account = backup;
    },
    /**
     * Once a backup has answered, move the device itself, so its next request
     * goes straight there and the console shows where it is. Fire and forget:
     * the answer is already on its way to the client.
     */
    recordMove() {
      if (state.recorded || !state.failedOverFrom || !state.accountWide
        || deviceSelectedId === state.account.id) return;
      state.recorded = true;
      const expiringMove = state.expiringMove?.accountId === state.account.id ? state.expiringMove : null;
      if (expiringMove) {
        store.failoverDeviceAccount?.({
          deviceId: device.id,
          homeAccountId: homeAccount.id,
          fromAccountId: deviceSelectedId,
          toAccountId: state.account.id,
          returnAfterMs: expiringMove.holdUntilMs,
          kind: 'expiring',
          resetsAtMs: expiringMove.resetsAtMs,
          reason: `expiring quota on ${state.account.alias}: ${expiringMove.remainingPercent}% left, `
            + `${expiringMove.hoursLeft}h before its weekly reset`,
        })?.catch?.((error) => log(`${logPrefix}_failover_persist_failed`, {
          device_id: device.id,
          to_account_id: state.account.id,
          code: error?.code ?? error?.name ?? 'unknown',
        }));
        return;
      }
      // Prefer what the gateway saw, then what the usage reading says; a
      // guessed quarter of an hour only when neither knows.
      const returnAfterMs = exhaustion.exhausted(homeAccount.id, now())?.until
        ?? usageExhaustedUntil(snapshot(homeAccount.id), now())
        ?? held(homeAccount)?.until
        ?? exhaustion.exhausted(state.failedOverFrom.id, now())?.until
        ?? usageExhaustedUntil(snapshot(state.failedOverFrom.id), now())
        ?? held(state.failedOverFrom)?.until
        ?? now() + FAILOVER_UNKNOWN_RESET_MS;
      store.failoverDeviceAccount?.({
        deviceId: device.id,
        homeAccountId: homeAccount.id,
        fromAccountId: deviceSelectedId,
        toAccountId: state.account.id,
        returnAfterMs,
        reason: state.reservedMove
          ? `reserve threshold reached on ${state.failedOverFrom.alias}`
          : state.credentialMove
            ? `credential rejected on ${state.failedOverFrom.alias}`
            : `quota exhausted on ${state.failedOverFrom.alias}`,
      })?.catch?.((error) => log(`${logPrefix}_failover_persist_failed`, {
        device_id: device.id,
        to_account_id: state.account.id,
        code: error?.code ?? error?.name ?? 'unknown',
      }));
    },
    recorded: false,
    preflight: false,
    // Set when the account this request would go to was refused by the
    // upstream and has not reset: the refusal to answer with instead of
    // sending the request to collect it again.
    refusal: null,
    // Set when the account this request would go to is held in reserve and no
    // backup can take the request: what `reservedFor` said about the hold. The
    // proxy answers for itself then; nothing is sent upstream.
    reserved: null,
    // Whether the move away was for a reserve rather than for exhaustion.
    reservedMove: false,
    // Whether the move away was because the upstream rejected the credential.
    credentialMove: false,
    // Set when the request was moved to an account whose weekly allowance is
    // about to reset unused: what recordMove needs to hold the device there.
    expiringMove: null,
  };
  const reserved = held(current);
  if (reserved) {
    // A held account must not be asked at all, so even a backup the usage
    // reading doubts is tried before giving up.
    const backup = state.nextBackup({ allowLastResort: true });
    if (!backup) {
      state.reserved = reserved;
      return state;
    }
    log(`${logPrefix}_reserve_failover`, {
      stage: 'preflight',
      device_id: device.id,
      from_account_id: current.id,
      to_account_id: backup.id,
    });
    state.moveTo(backup);
    state.preflight = true;
    state.reservedMove = true;
    return state;
  }
  const refused = exhaustion.exhausted(current.id, now());
  const refusedForModel = exhaustion.modelExhausted(current.id, family, now());
  const accountDoubted = Boolean(refused) || isExhausted(current.id);
  const modelDoubted = Boolean(refusedForModel)
    || usageShowsModelExhausted(snapshot(current.id), family, now());
  if (enabled && (accountDoubted || modelDoubted)) {
    // An account the upstream refused is certain to refuse again, so even a
    // backup only the usage reading doubts is worth trying. One that is only
    // doubted itself is as good a try as another doubted one, so then only a
    // backup believed usable is moved to.
    const backup = state.nextBackup({ allowLastResort: Boolean(refused || refusedForModel) });
    if (backup) {
      log(`${logPrefix}_quota_failover`, {
        stage: 'preflight',
        device_id: device.id,
        from_account_id: current.id,
        to_account_id: backup.id,
        ...(accountDoubted ? {} : { model_family: family }),
      });
      state.moveTo(backup, { accountWide: accountDoubted });
      state.preflight = true;
    }
  }
  // Expiring quota: a device on an account that is not about to waste its week
  // moves to one in its chain that is, before anything is sent. Only a backup
  // believed fully usable is taken — moving a healthy device on a doubt would
  // trade a sure answer for a likely refusal.
  if (expiringOn && state.account === current && !holdingExpiring
    && !expiringChoiceStands(device, expiringSettings, now())
    && !expiringStatus(current).qualifies) {
    const target = chooseFailoverAccount({
      allowLastResort: false,
      family,
      store,
      homeAccount,
      chain,
      device,
      exclude: tried,
      exhaustion,
      usageSnapshotFor: snapshot,
      exhaustedBy,
      acceptCandidate: expiringTarget,
      now: now(),
    });
    if (target) {
      tried.push(target.id);
      const status = expiringStatus(target);
      log(`${logPrefix}_expiring_quota_move`, {
        device_id: device.id,
        from_account_id: current.id,
        to_account_id: target.id,
        remaining_percent: status.remaining_percent,
        threshold_percent: status.threshold_percent,
        hours_left: status.hours_left,
      });
      state.moveTo(target);
      state.preflight = true;
      state.expiringMove = {
        accountId: target.id,
        holdUntilMs: expiringHoldUntil(expiringSettings, status, now()),
        resetsAtMs: status.resets_at_ms,
        remainingPercent: status.remaining_percent,
        hoursLeft: status.hours_left,
      };
    }
  }
  // Only a refusal that was kept can be replayed; without one the request
  // goes upstream as before and collects a fresh refusal to keep.
  const replay = refused ?? refusedForModel;
  if (replay?.reply && state.account === current) state.refusal = replay;
  return state;
}

/**
 * The chain a device on `account` fails over along: the account's own, then
 * the chain of the account the device was issued for, when that is another.
 *
 * A device somebody switched by hand would otherwise lose its chain with the
 * switch. Chicago, 2026-11-17: agent-workstation-2, issued for claude-jinglin
 * (chain zucan > shawn > ...), was moved to claude-zucan, which has no chain
 * of its own, and stopped with "limit reached" when zucan's five-hour window
 * ran out while shawn had most of its week left.
 */
export function deviceFailoverChain(store, device, account) {
  const own = normalizeAccountFailover(account?.failover);
  let issued = null;
  if (device?.account_id && device.account_id !== account?.id) {
    // Borrowing a chain is a bonus: failing to read one must not fail the
    // request it was for.
    try {
      issued = store.accountById?.(device.account_id) ?? null;
    } catch {
      issued = null;
    }
  }
  const inherited = issued?.provider === account?.provider
    ? normalizeAccountFailover(issued.failover)
    : { enabled: false, backup_account_ids: [] };
  const ids = [];
  for (const policy of [own, inherited]) {
    if (!policy.enabled) continue;
    for (const id of policy.backup_account_ids) {
      if (id !== account?.id && !ids.includes(id)) ids.push(id);
    }
  }
  return { enabled: ids.length > 0, backup_account_ids: ids };
}

/**
 * Answer a request with the refusal its account already collected, rather
 * than sending it upstream to be refused again. `Retry-After` is recomputed
 * from the reset the refusal announced, since the copied value counted from
 * when it was first sent.
 */
export function sendCachedRefusal(res, refusal, now = Date.now()) {
  const headers = { ...(refusal.reply?.headers ?? {}) };
  const seconds = Math.max(1, Math.ceil((refusal.until - now) / 1000));
  if ('retry-after' in headers) headers['retry-after'] = String(seconds);
  const body = refusal.reply?.body ?? Buffer.from('{}');
  res.writeHead(429, {
    ...headers,
    'content-length': String(body.length),
    'cache-control': 'no-store',
    // The caller drains the unread request body first (see refuseAfterDraining);
    // closing then ends the connection without resetting it.
    connection: 'close',
    'x-gateway-cached-refusal': '1',
  });
  res.end(body);
}
