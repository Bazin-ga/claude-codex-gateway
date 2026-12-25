import { randomBytes } from 'node:crypto';
import { chmod, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { codexCreditBalance } from './codex-credit-guard.js';

const CACHE_VERSION = 1;
const DEFAULT_REFRESH_MS = 60 * 60_000;
const MIN_REFRESH_MS = 60_000;
const CLAUDE_USAGE_URL = 'https://api.anthropic.com/api/oauth/usage';
const CODEX_USAGE_URL = 'https://chatgpt.com/backend-api/wham/usage';

class UsageFetchError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

function percent(value) {
  if (value === null || value === undefined || value === '') return null;
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return null;
  return Math.round(Math.min(100, Math.max(0, numeric)) * 10) / 10;
}

function remainingPercent(used) {
  return Math.round((100 - used) * 10) / 10;
}

function resetIso(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return new Date(value * 1000).toISOString();
  }
  if (typeof value === 'string' && Number.isFinite(Date.parse(value))) {
    return new Date(value).toISOString();
  }
  return null;
}

function windowKind(seconds, fallback) {
  const duration = Number(seconds);
  if (Number.isFinite(duration)) {
    if (duration >= 4 * 60 * 60 && duration <= 6 * 60 * 60) return 'five_hour';
    if (duration >= 6 * 24 * 60 * 60 && duration <= 8 * 24 * 60 * 60) return 'weekly';
  }
  return fallback;
}

/**
 * `position` is the slot the provider reported this window in, kept separate
 * from `kind`, which describes how long the window is.
 *
 * They are not the same thing and assuming so was a bug: on a Pro plan the
 * provider puts the seven-day window in `primary_window` and reports no
 * secondary at all, so a window of kind 'weekly' can perfectly well be the
 * primary one. Anything that reads `x-codex-primary-used-percent` /
 * `x-codex-secondary-used-percent` has to line up by position, because that is
 * what those header names mean.
 */
function normalizedWindow(kind, used, resetsAt, durationSeconds = null, position = null) {
  const usedPercent = percent(used);
  if (usedPercent === null) return null;
  return {
    kind,
    position,
    used_percent: usedPercent,
    remaining_percent: remainingPercent(usedPercent),
    resets_at: resetIso(resetsAt),
    duration_seconds: Number.isFinite(Number(durationSeconds)) ? Number(durationSeconds) : null,
  };
}

async function responseJson(response, provider) {
  let body = null;
  try {
    body = await response.json();
  } catch {
    // Status and provider are sufficient for the safe cached error below.
  }
  if (response.ok) return body ?? {};
  const message = String(body?.error?.message ?? body?.error ?? '');
  if (provider === 'claude' && response.status === 403 && message.includes('user:profile')) {
    throw new UsageFetchError('reauthorization_required');
  }
  if (response.status === 401 || response.status === 403) {
    throw new UsageFetchError('authentication_failed');
  }
  throw new UsageFetchError(`upstream_${response.status}`);
}

export async function fetchClaudeUsage({ oauthToken, fetchImpl = fetch }) {
  const response = await fetchImpl(CLAUDE_USAGE_URL, {
    headers: {
      Authorization: `Bearer ${oauthToken}`,
      'Anthropic-Beta': 'oauth-2025-04-20',
      'User-Agent': 'claude-code',
    },
    signal: AbortSignal.timeout(15_000),
  });
  const body = await responseJson(response, 'claude');
  const fableWeekly = Array.isArray(body.limits)
    ? body.limits.find((limit) => limit?.kind === 'weekly_scoped'
      && /^fable(?:\s|$)/i.test(String(limit?.scope?.model?.display_name ?? '').trim()))
    : null;
  const windows = [
    normalizedWindow('five_hour', body.five_hour?.utilization, body.five_hour?.resets_at),
    normalizedWindow('weekly', body.seven_day?.utilization, body.seven_day?.resets_at),
    normalizedWindow('fable_weekly', fableWeekly?.percent, fableWeekly?.resets_at),
  ].filter(Boolean);
  if (!windows.length) throw new UsageFetchError('usage_not_reported');
  return {
    provider: 'claude',
    status: 'available',
    fetched_at: new Date().toISOString(),
    plan_type: null,
    windows,
  };
}

export async function fetchCodexUsage({ accessToken, accountId, fetchImpl = fetch }) {
  const response = await fetchImpl(CODEX_USAGE_URL, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'ChatGPT-Account-Id': accountId,
      'User-Agent': 'codex-cli',
    },
    signal: AbortSignal.timeout(15_000),
  });
  const body = await responseJson(response, 'codex');
  const rateLimit = body.rate_limit ?? {};
  const windows = [
    ['primary', rateLimit.primary_window],
    ['secondary', rateLimit.secondary_window],
  ].flatMap(([position, value]) => {
    if (!value) return [];
    const kind = windowKind(value.limit_window_seconds, position);
    const window = normalizedWindow(
      kind,
      value.used_percent,
      value.reset_at,
      value.limit_window_seconds,
      position,
    );
    return window ? [window] : [];
  });
  if (!windows.length) throw new UsageFetchError('usage_not_reported');
  return {
    provider: 'codex',
    status: 'available',
    fetched_at: new Date().toISOString(),
    plan_type: typeof body.plan_type === 'string' ? body.plan_type : null,
    reset_credits: resetCreditCount(body.rate_limit_reset_credits),
    credits: codexCreditBalance(body.credits),
    windows,
  };
}

/**
 * The account's stock of rate-limit reset credits, which ride along on the same
 * response as the windows — no second upstream call, no second thing to fail.
 *
 * `available_count`, deliberately not `applicable_available_count`: the latter
 * counts only what may be spent against the CURRENT limit state, so it is 0
 * whenever the account is not actually rate-limited. That is most of the time,
 * and an account holding three credits would read as holding none exactly while
 * everything is fine.
 *
 * Absent on responses that predate the field and on plans that do not report it;
 * null then, so the panel omits the line rather than claiming a zero balance.
 */
function resetCreditCount(credits) {
  const count = Number(credits?.available_count);
  if (!Number.isFinite(count) || count < 0) return null;
  return Math.trunc(count);
}

async function writeAtomic(path, content) {
  const temporary = `${path}.${randomBytes(6).toString('hex')}.tmp`;
  let created = false;
  try {
    await writeFile(temporary, content, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    created = true;
    await rename(temporary, path);
    await chmod(path, 0o600);
  } finally {
    if (created) await unlink(temporary).catch(() => {});
  }
}

function unavailableSnapshot(account, code, previous = null) {
  const keepPrevious = previous?.windows?.length > 0;
  return {
    ...(keepPrevious ? previous : { provider: account.provider, windows: [] }),
    status: keepPrevious ? 'stale' : code === 'reauthorization_required'
      ? 'reauthorization_required'
      : code === 'authorization_required'
        ? 'authorization_required'
        : 'unavailable',
    attempted_at: new Date().toISOString(),
    last_error: code,
  };
}

/**
 * Gemini reports quota per model, but the models draw on shared pools: on a Pro
 * account every Gemini model reads the same fraction and reset, and the Claude
 * models another. Every Gemini and Claude model the account lists is kept as a
 * `model` window; the card folds identical readings back into their pools.
 */
export function geminiUsageSnapshotFrom(models, plan = null) {
  const windows = (Array.isArray(models) ? models : [])
    .filter((model) => model.remainingFraction !== null && model.remainingFraction !== undefined)
    .filter((model) => /gemini|claude/i.test(model.id) && !/image|embedding|tts|audio/i.test(model.id))
    .map((model) => {
      const window = normalizedWindow('model', 100 - model.remainingFraction * 100, model.resetTime);
      return window ? { ...window, model: model.id, label: model.displayName ?? model.id } : null;
    })
    .filter(Boolean)
    .sort((a, b) => a.model.localeCompare(b.model));
  if (!windows.length) throw new UsageFetchError('usage_not_reported');
  return {
    provider: 'gemini',
    status: 'available',
    fetched_at: new Date().toISOString(),
    plan_type: plan,
    windows,
  };
}

/**
 * The proxy re-reads the model list (and so the quota) at most every ten
 * minutes while an account is in use. Between polls that reading is the newer
 * one, and showing it costs no extra call to Google.
 */
export function freshestGeminiUsage(polled, cached, plan = null) {
  const cachedAtMs = cached?.fetchedAtMs;
  if (!Array.isArray(cached?.models) || !Number.isFinite(cachedAtMs) || cachedAtMs <= 0) return polled ?? null;
  const polledAtMs = Date.parse(String(polled?.fetched_at ?? ''));
  if (Number.isFinite(polledAtMs) && polledAtMs >= cachedAtMs) return polled ?? null;
  try {
    return {
      ...geminiUsageSnapshotFrom(cached.models, plan ?? polled?.plan_type ?? null),
      fetched_at: new Date(cachedAtMs).toISOString(),
    };
  } catch {
    return polled ?? null;
  }
}

export class UsageMonitor {
  constructor({
    store,
    home,
    fetchImpl = fetch,
    refreshIntervalMs = DEFAULT_REFRESH_MS,
    claudeRefreshIntervalMs = null,
    writeCache = writeAtomic,
    log = () => {},
    // `GeminiModelCache`: Gemini reports quota per model, on the same call that
    // lists the models, so the proxy's cache is the one place it is read.
    geminiModels = null,
  }) {
    this.store = store;
    this.geminiModels = geminiModels;
    this.cachePath = join(home, 'usage.json');
    this.fetchImpl = fetchImpl;
    this.refreshIntervalMs = Number.isFinite(Number(refreshIntervalMs))
      ? Math.max(MIN_REFRESH_MS, Number(refreshIntervalMs))
      : DEFAULT_REFRESH_MS;
    this.claudeRefreshIntervalMs = claudeRefreshIntervalMs === null || claudeRefreshIntervalMs === undefined
      ? null
      : Number.isFinite(Number(claudeRefreshIntervalMs))
        ? Math.max(MIN_REFRESH_MS, Number(claudeRefreshIntervalMs))
        : DEFAULT_REFRESH_MS;
    this.writeCache = writeCache;
    this.log = log;
    this.snapshots = new Map();
    this.timer = null;
    this.claudeTimer = null;
    this.accountRefreshes = new Map();
    this.refreshOperations = new Set();
    this.persistInFlight = Promise.resolve();
  }

  async init() {
    try {
      const cached = JSON.parse(await readFile(this.cachePath, 'utf8'));
      if (cached.version === CACHE_VERSION && cached.accounts) {
        this.snapshots = new Map(Object.entries(cached.accounts));
      }
    } catch (error) {
      if (error.code !== 'ENOENT') this.log('usage_cache_read_failed', { code: error.code ?? 'invalid' });
    }
    // With Claude on its own faster timer, this one covers every other
    // provider. It once named Codex alone, and a Gemini account was then read
    // only at authorization: its card showed that first reading for good.
    this.timer = setInterval(() => {
      const except = this.claudeRefreshIntervalMs === null ? null : 'claude';
      this.refresh(null, { except }).catch(() => {});
    }, this.refreshIntervalMs);
    this.timer.unref();
    if (this.claudeRefreshIntervalMs !== null) {
      this.claudeTimer = setInterval(() => {
        this.refresh('claude').catch(() => {});
      }, this.claudeRefreshIntervalMs);
      this.claudeTimer.unref();
    }
    this.refresh().catch(() => {});
    return this;
  }

  async stop() {
    if (this.timer) clearInterval(this.timer);
    if (this.claudeTimer) clearInterval(this.claudeTimer);
    this.timer = null;
    this.claudeTimer = null;
    await Promise.allSettled([...this.refreshOperations]);
    await this.persistInFlight;
  }

  snapshotForAccount(accountId) {
    return this.snapshots.get(accountId) ?? null;
  }

  refresh(provider = null, { except = null } = {}) {
    return this.#trackRefresh(this.#refresh(provider, except));
  }

  async #refresh(provider, except) {
    const accounts = this.store.publicAccounts().filter((account) => (
      (!provider || account.provider === provider) && account.provider !== except
    ));
    await Promise.all(accounts.map((account) => this.#refreshAccount(account)));
    this.#pruneDeletedSnapshots();
    await this.#persist();
  }

  refreshAccount(accountId) {
    return this.#trackRefresh(this.#refreshAccountAndPersist(accountId));
  }

  /**
   * A reading no older than `maxAgeMs`, asking the upstream only when there is
   * none. The usage endpoint throttles a second call right after the first, so
   * a caller running on its own timer beside the poll would otherwise collect
   * that 429 every time and never see a reading. A poll throttled since then
   * does not spoil the reading before it; any other failure does.
   */
  recentReading(accountId, maxAgeMs, now = Date.now()) {
    const snapshot = this.snapshotForAccount(accountId);
    const age = now - Date.parse(String(snapshot?.fetched_at ?? ''));
    const usable = snapshot?.status === 'available'
      || (snapshot?.status === 'stale' && snapshot.last_error === 'upstream_429');
    if (usable && age >= 0 && age <= maxAgeMs) return { ...snapshot, status: 'available' };
    return this.refreshAccount(accountId);
  }

  async #refreshAccountAndPersist(accountId) {
    const account = this.store.publicAccounts().find((entry) => entry.id === accountId);
    if (account) await this.#refreshAccount(account);
    this.#pruneDeletedSnapshots();
    await this.#persist();
    return this.snapshotForAccount(accountId);
  }

  #trackRefresh(operation) {
    let tracked;
    tracked = Promise.resolve(operation).finally(() => this.refreshOperations.delete(tracked));
    this.refreshOperations.add(tracked);
    return tracked;
  }

  #pruneDeletedSnapshots() {
    const currentIds = new Set(this.store.publicAccounts().map((account) => account.id));
    for (const accountId of this.snapshots.keys()) {
      if (!currentIds.has(accountId)) this.snapshots.delete(accountId);
    }
  }

  #accountStillExists(accountId) {
    return this.store.publicAccounts().some((account) => account.id === accountId);
  }

  async #refreshAccount(account) {
    const existing = this.accountRefreshes.get(account.id);
    if (existing) return existing;
    const refreshing = this.#refreshAccountOnce(account).finally(() => {
      if (this.accountRefreshes.get(account.id) === refreshing) this.accountRefreshes.delete(account.id);
    });
    this.accountRefreshes.set(account.id, refreshing);
    return refreshing;
  }

  async #refreshAccountOnce(account) {
    // Bedrock reports no quota to poll: it is billed per token rather than
    // against a rolling window. Leaving it out of the loop entirely, rather
    // than letting it fall through to `unsupported_provider`, keeps it from
    // logging an hourly refresh failure for a call that should never be made.
    if (account.provider === 'bedrock') {
      this.snapshots.delete(account.id);
      return;
    }
    const previous = this.snapshots.get(account.id) ?? null;
    try {
      let snapshot;
      if (account.provider === 'claude') {
        const credential = this.store.accountCredential(account.id);
        if (!credential?.oauth_token) throw new UsageFetchError('login_required');
        snapshot = await fetchClaudeUsage({
          oauthToken: credential.oauth_token,
          fetchImpl: this.fetchImpl,
        });
      } else if (account.provider === 'codex') {
        const internal = this.store.accountById(account.id);
        // A platform API key is billed per token; there is no plan window to read.
        if (internal?.codex_auth === 'api-key') throw new UsageFetchError('usage_not_reported');
        if (internal?.external?.kind !== 'codex-credential') {
          // Registered but never authorized. That is the expected state of a row
          // the dashboard just created, not a failure to report in red.
          throw new UsageFetchError('authorization_required');
        }
        const current = JSON.parse(
          await readFile(`${internal.external.home}/public/current.json`, 'utf8'),
        );
        if (!current.access_token || !current.account_id) {
          throw new UsageFetchError('credential_unavailable');
        }
        snapshot = await fetchCodexUsage({
          accessToken: current.access_token,
          accountId: current.account_id,
          fetchImpl: this.fetchImpl,
        });
      } else if (account.provider === 'gemini') {
        if (!this.geminiModels) throw new UsageFetchError('unsupported_provider');
        if (account.status === 'login_required') throw new UsageFetchError('authorization_required');
        let models;
        try {
          models = await this.geminiModels.modelsFor(account.id, { force: true });
        } catch (error) {
          if (error?.code === 'LOGIN_REQUIRED') throw new UsageFetchError('authorization_required');
          if (error?.code === 'INVALID_GRANT') throw new UsageFetchError('reauthorization_required');
          if (error?.code === 'ACCOUNT_SUSPENDED') throw new UsageFetchError('account_suspended', 403);
          throw new UsageFetchError(error?.httpStatus ? `upstream_${error.httpStatus}` : 'fetch_failed');
        }
        snapshot = geminiUsageSnapshotFrom(models, this.store.accountById(account.id)?.gemini?.plan ?? null);
      } else {
        throw new UsageFetchError('unsupported_provider');
      }
      if (!this.#accountStillExists(account.id)) return;
      this.snapshots.set(account.id, snapshot);
      this.log('account_usage_refreshed', {
        account_id: account.id,
        provider: account.provider,
        windows: snapshot.windows.map((window) => window.kind),
      });
    } catch (error) {
      const code = error instanceof UsageFetchError
        ? error.code
        : error.name === 'TimeoutError' || error.name === 'AbortError'
          ? 'timeout'
          : 'fetch_failed';
      if (!this.#accountStillExists(account.id)) return;
      this.snapshots.set(account.id, unavailableSnapshot(account, code, previous));
      this.log('account_usage_refresh_failed', {
        account_id: account.id,
        provider: account.provider,
        code,
      });
    }
  }

  async #persist() {
    const persist = this.persistInFlight.then(async () => {
      const payload = {
        version: CACHE_VERSION,
        accounts: Object.fromEntries(this.snapshots),
      };
      await this.writeCache(this.cachePath, `${JSON.stringify(payload, null, 2)}\n`);
    });
    this.persistInFlight = persist.catch(() => {});
    return persist;
  }
}

export const USAGE_DEFAULTS = Object.freeze({
  claudeUrl: CLAUDE_USAGE_URL,
  codexUrl: CODEX_USAGE_URL,
  refreshIntervalMs: DEFAULT_REFRESH_MS,
});
