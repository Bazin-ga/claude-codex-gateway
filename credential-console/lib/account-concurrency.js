import {
  deviceBlocksAccount, knownExhausted, quotaExhaustion, usageShowsModelExhausted,
} from './account-failover.js';

export const ACCOUNT_CONCURRENCY_DEFAULTS = Object.freeze({
  enabled: false, default_limit: 12, per_minute: 0, wait_seconds: 120,
  max_waiting: 200, balance_enabled: false, spill_seconds: 10,
});

const BOUNDS = {
  default_limit: [1, 500], per_minute: [0, 10000], wait_seconds: [0, 600],
  max_waiting: [0, 2000], spill_seconds: [0, 600],
};
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

function integer(key, value, fallback, strict) {
  const [min, max] = BOUNDS[key === 'limit' ? 'default_limit' : key];
  const number = typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : value;
  if (Number.isInteger(number) && number >= min && number <= max) return number;
  if (strict) throw new Error(`${key} must be an integer between ${min} and ${max}.`);
  return fallback;
}

function checked(value, form) {
  return value === true || (form && ['on', 'true', '1'].includes(value));
}

function globals(input, form) {
  const result = { enabled: checked(input?.enabled, form), balance_enabled: checked(input?.balance_enabled, form) };
  for (const key of Object.keys(BOUNDS)) {
    result[key] = integer(key, input?.[key], ACCOUNT_CONCURRENCY_DEFAULTS[key], form);
  }
  return result;
}

function override(input, form) {
  const result = { balanced: checked(input?.balanced, form) };
  for (const key of ['limit', 'per_minute']) {
    const value = input?.[key];
    result[key] = value == null || (typeof value === 'string' && !value.trim())
      ? null : integer(key, value, null, form);
  }
  return result;
}

export function normalizeAccountConcurrency(value) {
  const accounts = value?.accounts;
  const rows = accounts && typeof accounts === 'object' && !Array.isArray(accounts) ? Object.entries(accounts) : [];
  return {
    ...globals(value, false),
    accounts: Object.fromEntries(rows.filter(([id, row]) => id && row && typeof row === 'object' && !Array.isArray(row))
      .map(([id, row]) => [id, override(row, false)])),
    updated_at: typeof value?.updated_at === 'string' ? value.updated_at : null,
    updated_by: typeof value?.updated_by === 'string' ? value.updated_by : null,
  };
}

export function parseAccountConcurrencyInput(input) {
  return globals(input, true);
}

export function parseAccountConcurrencyAccountInput(input) {
  return override(input, true);
}

export function accountLimits(settings, accountId) {
  if (!settings?.enabled) return { limit: Infinity, perMinute: Infinity };
  const row = settings.accounts?.[accountId];
  return {
    limit: row?.limit ?? settings.default_limit ?? ACCOUNT_CONCURRENCY_DEFAULTS.default_limit,
    perMinute: (row?.per_minute ?? settings.per_minute) || Infinity,
  };
}

function accepts(request, now) {
  return now < request.spillAt ? [request.preferredId] : request.accountIds;
}

function refusal(code, waitedMs) {
  return { ok: false, code, waitedMs, retryAfterSeconds: 5 };
}

export class AccountConcurrency {
  constructor({ now = Date.now } = {}) {
    this.now = now;
    this.accounts = new Map();
    this.queue = new Set();
    this.sessions = new Map();
    this.timer = null;
  }

  #load(id, now) {
    let load = this.accounts.get(id);
    if (!load) {
      load = { active: 0, devices: new Map(), starts: [], peaks: [] };
      this.accounts.set(id, load);
    }
    let expired = 0;
    while (load.starts[expired] <= now - MINUTE) expired++;
    if (expired) load.starts.splice(0, expired);
    while (load.peaks[0]?.until <= now - HOUR) load.peaks.shift();
    return load;
  }

  #choose(request, now) {
    let best = null;
    let score = Infinity;
    request.next = request.spillAt > now ? request.spillAt : Infinity;
    for (const id of accepts(request, now)) {
      const load = this.#load(id, now);
      const { limit, perMinute } = request.limitsFor(id);
      if (load.active >= limit) continue;
      if (perMinute > 0 && load.starts.length >= perMinute) {
        request.next = Math.min(request.next, load.starts[load.starts.length - perMinute] + MINUTE);
        continue;
      }
      if (id === request.preferredId) return id;
      const ratio = limit === Infinity ? load.active : load.active / limit;
      if (ratio < score) {
        best = id;
        score = ratio;
      }
    }
    return best;
  }

  #grant(accountId, { deviceId, started }, now) {
    const load = this.#load(accountId, now);
    load.active++;
    load.devices.set(deviceId, (load.devices.get(deviceId) ?? 0) + 1);
    load.starts.push(now);
    while (load.peaks.at(-1)?.active <= load.active) load.peaks.pop();
    load.peaks.push({ active: load.active, at: now, until: Infinity });
    let released = false;
    return {
      ok: true, accountId, waitedMs: now - started,
      // `sent: false` hands back a slot nothing was sent on, so it does not
      // use up the account's requests for this minute.
      release: ({ sent = true } = {}) => {
        if (released) return;
        released = true;
        if (!sent) {
          const start = load.starts.lastIndexOf(now);
          if (start !== -1) load.starts.splice(start, 1);
        }
        const ended = this.now();
        load.peaks.at(-1).until = ended;
        load.active--;
        if (load.active) load.peaks.push({ active: load.active, at: ended, until: Infinity });
        const remaining = load.devices.get(deviceId) - 1;
        if (remaining) load.devices.set(deviceId, remaining);
        else load.devices.delete(deviceId);
        this.wake();
      },
    };
  }

  async acquire({ accountIds, preferredId = null, deviceId, limitsFor, waitMs, maxWaiting, spillMs = 0, signal = null }) {
    if (signal?.aborted) return refusal('aborted', 0);
    this.wake();
    const started = this.now();
    if (!accountIds.includes(preferredId)) preferredId = null;
    const request = {
      accountIds, preferredId, deviceId, limitsFor, started, signal,
      spillAt: started + (preferredId == null ? 0 : spillMs), deadline: started + waitMs,
    };
    const id = this.#choose(request, started);
    if (id != null) return this.#grant(id, request, started);
    if (!waitMs) return refusal('queue_timeout', 0);
    if (this.queue.size >= maxWaiting) return refusal('queue_full', 0);
    return new Promise((resolve) => {
      request.finish = (result) => {
        this.queue.delete(request);
        signal?.removeEventListener('abort', abort);
        resolve(result);
      };
      const abort = () => {
        request.finish(refusal('aborted', this.now() - started));
        this.wake();
      };
      signal?.addEventListener('abort', abort, { once: true });
      this.queue.add(request);
      this.#schedule();
    });
  }

  tryAcquire({ accountId, deviceId, limitsFor }) {
    this.wake();
    const started = this.now();
    const request = { accountIds: [accountId], deviceId, limitsFor, started, spillAt: started };
    return this.#choose(request, started) == null ? null : this.#grant(accountId, request, started);
  }

  #schedule() {
    clearTimeout(this.timer);
    this.timer = null;
    if (!this.queue.size) return;
    let next = Infinity;
    for (const request of this.queue) next = Math.min(next, request.deadline, request.next);
    this.timer = setTimeout(() => this.wake(), Math.max(1, next - this.now()));
    this.timer.unref();
  }

  wake() {
    if (!this.queue.size && !this.timer) return;
    const now = this.now();
    while (this.queue.size) {
      let winner = null;
      let fewest = Infinity;
      for (const request of this.queue) {
        if (now >= request.deadline) {
          request.finish(refusal('queue_timeout', now - request.started));
          continue;
        }
        const id = this.#choose(request, now);
        if (id == null) continue;
        const count = this.accounts.get(id).devices.get(request.deviceId) ?? 0;
        if (count < fewest) {
          winner = { id, request };
          fewest = count;
          if (!count) break;
        }
      }
      if (!winner) break;
      const slot = this.#grant(winner.id, winner.request, now);
      // Callers re-check the account after any wait, however short.
      slot.waitedMs ||= 1;
      winner.request.finish(slot);
    }
    this.#schedule();
  }

  snapshot(accountId) {
    const now = this.now();
    const { active, starts, peaks } = this.#load(accountId, now);
    let waiting = 0;
    for (const request of this.queue) if (accepts(request, now).includes(accountId)) waiting++;
    return {
      active, waiting, last_minute: starts.length,
      peak_active: peaks[0]?.active ?? active, peak_at: peaks.length ? new Date(peaks[0].at).toISOString() : null,
    };
  }

  sessionAccount(key) {
    const entry = this.sessions.get(key);
    if (!entry) return null;
    this.sessions.delete(key);
    if (this.now() - entry.at >= HOUR) return null;
    this.rememberSession(key, entry.accountId);
    return entry.accountId;
  }

  rememberSession(key, accountId) {
    if (!key || !accountId) return;
    this.sessions.delete(key);
    this.sessions.set(key, { accountId, at: this.now() });
    if (this.sessions.size > 10000) this.sessions.delete(this.sessions.keys().next().value);
  }
}

export const accountConcurrency = new AccountConcurrency();

export function balancePool({
  store, device, homeAccount, settings, exhaustion = quotaExhaustion, usageSnapshotFor,
  acceptCandidate = () => true, family = null, exhaustedBy, now = Date.now(),
}) {
  if (!settings?.balance_enabled || !homeAccount || !settings.accounts?.[homeAccount.id]?.balanced) return [];
  const pool = [];
  for (const [id, row] of Object.entries(settings.accounts)) {
    if (!row.balanced || deviceBlocksAccount(device, id)) continue;
    const account = id === homeAccount.id ? homeAccount : store.accountById(id);
    if (!account || account.provider !== homeAccount.provider || !['healthy', 'stored'].includes(account.status)) continue;
    if (account.expires_at && Date.parse(account.expires_at) <= now) continue;
    if (store.failoverCandidateProblem?.(account) || !acceptCandidate(account)) continue;
    let snapshot = null;
    try {
      snapshot = usageSnapshotFor?.(id);
    } catch {
      snapshot = null;
    }
    if (knownExhausted(id, { exhaustion, snapshot, exhaustedBy, now })) continue;
    if (family && (exhaustion.modelExhausted(id, family, now) || usageShowsModelExhausted(snapshot, family, now))) continue;
    const weekly = Array.isArray(snapshot?.windows) && snapshot.windows.find((entry) => entry?.kind === 'weekly');
    pool.push({ account, remaining: weekly?.remaining_percent ?? -1 });
  }
  return pool.sort((left, right) => right.remaining - left.remaining).map(({ account }) => account);
}

export function queueRefusal(result, { limit }) {
  const full = result.code === 'queue_full';
  const reason = full ? '账号请求队列已满' : '等待账号空位超时';
  const english = full ? 'Account queue full' : 'Account queue timed out';
  const cap = Number.isFinite(limit) ? ` (${limit})` : '';
  return {
    status: 429, retryAfterSeconds: result.retryAfterSeconds,
    message: `${reason}${cap}，请稍后重试。 ${english}${cap}. Please retry later.`,
  };
}
