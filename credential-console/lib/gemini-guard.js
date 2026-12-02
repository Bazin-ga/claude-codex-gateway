/**
 * Per-account guard rails for Gemini (Antigravity) accounts.
 *
 * Google suspended the first account behind this gateway after traffic no
 * person makes: a probe hitting five models every half hour around the clock,
 * and a parallel sweep that ran the account's quota to zero and then kept
 * hammering it. These limits keep such traffic on this side, answered by the
 * gateway, instead of letting it reach Google on the account's name:
 *
 * - concurrency: at most N turns in flight per account; more wait briefly,
 *   then are refused.
 * - per_minute / per_day: turns admitted per account per rolling minute and
 *   per UTC day.
 * - reserve_percent: a model whose remaining quota is below this is not sent
 *   to at all, so the account never meets Google's own quota wall.
 * - after a quota refusal from Google, that model on that account is refused
 *   here until the reset Google announced, rather than retried into it.
 *
 * All refusals are local 429s with Retry-After. Counters live in memory: a
 * restart forgets today's count, which errs towards allowing, once.
 */

export const GEMINI_GUARD_DEFAULTS = Object.freeze({
  concurrency: 2,
  per_minute: 12,
  per_day: 600,
  reserve_percent: 20,
});

const BOUNDS = Object.freeze({
  concurrency: [1, 8],
  per_minute: [1, 120],
  per_day: [1, 20_000],
  reserve_percent: [0, 90],
});

/** How long a turn may wait for a free slot before it is refused. */
const SLOT_WAIT_MS = 30_000;
/** Cooldown when Google refuses for quota without saying when it resets. */
const DEFAULT_COOLDOWN_MS = 5 * 60_000;
/** "Resets in 0s" capacity refusals still get a short pause. */
const MIN_COOLDOWN_MS = 30_000;

function clampInt(value, [min, max], fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.round(number)));
}

/** The account's guard settings, defaults filled in and bounds enforced. */
export function normalizeGeminiGuard(value) {
  const source = value && typeof value === 'object' ? value : {};
  const out = {};
  for (const [key, bounds] of Object.entries(BOUNDS)) {
    out[key] = clampInt(source[key], bounds, GEMINI_GUARD_DEFAULTS[key]);
  }
  return out;
}

/** Form input → settings; refuses anything out of bounds instead of clamping it. */
export function parseGeminiGuardInput(input) {
  const out = {};
  for (const [key, [min, max]] of Object.entries(BOUNDS)) {
    const raw = String(input?.[key] ?? '').trim();
    if (!/^\d{1,6}$/.test(raw)) throw new Error(`${key.replace('_', ' ')} must be a whole number`);
    const number = Number(raw);
    if (number < min || number > max) throw new Error(`${key.replace('_', ' ')} must be between ${min} and ${max}`);
    out[key] = number;
  }
  return out;
}

/** "Resets in 1h35m6s" → milliseconds; null when the message names no reset. */
export function parseResetDelayMs(message) {
  const match = /resets? in\s+((?:\d+h)?(?:\d+m)?(?:\d+(?:\.\d+)?s)?)/i.exec(String(message ?? ''));
  if (!match || !match[1]) return null;
  const part = (unit) => Number(new RegExp(`(\\d+(?:\\.\\d+)?)${unit}`).exec(match[1])?.[1] ?? 0);
  return Math.round((part('h') * 3600 + part('m') * 60 + part('s')) * 1000);
}

/** Whether an upstream refusal is about quota (as opposed to anything else). */
export function isQuotaRefusal(status, message) {
  return status === 429 || /quota|exhausted|capacity/i.test(String(message ?? ''));
}

/** "45 秒" / "3 分钟" / "1 小时 20 分钟", rounded up, for refusal messages. */
export function formatWait(ms) {
  const seconds = Math.max(1, Math.ceil(ms / 1000));
  if (seconds < 60) return { zh: `${seconds} 秒`, en: `${seconds}s` };
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return { zh: `${minutes} 分钟`, en: `${minutes} min` };
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return {
    zh: rest ? `${hours} 小时 ${rest} 分钟` : `${hours} 小时`,
    en: rest ? `${hours} h ${rest} min` : `${hours} h`,
  };
}

function utcDay(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

export class GeminiGuard {
  constructor({ now = Date.now, slotWaitMs = SLOT_WAIT_MS } = {}) {
    this.now = now;
    this.slotWaitMs = slotWaitMs;
    this.active = new Map();
    this.waiters = new Map();
    this.minute = new Map();
    this.day = new Map();
    this.cooldowns = new Map();
  }

  /**
   * A refusal a person can act on: what limit, what it is, when to come back.
   * Chinese first, English after; Gemini CLI prints the message as it is.
   */
  #refusal(code, zh, en, retryAfterMs) {
    const wait = formatWait(retryAfterMs);
    return {
      ok: false,
      code,
      message: `【网关限制】${zh}（约 ${wait.zh}后可再试）/ Gateway limit: ${en} (retry in about ${wait.en}).`,
      retryAfterSeconds: Math.max(1, Math.ceil(retryAfterMs / 1000)),
    };
  }

  /**
   * Decide one turn. `{ ok: true, release }` admits it (call release exactly
   * once when it ends); otherwise `{ ok: false, code, message, retryAfterSeconds }`.
   * `remainingFraction` is the model's last known remaining quota, or null.
   */
  async admit(accountId, model, { settings, remainingFraction = null, signal = null } = {}) {
    const limits = normalizeGeminiGuard(settings);
    const now = this.now();
    const cooldownKey = `${accountId}\u0000${model}`;
    const cooldownUntil = this.cooldowns.get(cooldownKey) ?? 0;
    if (cooldownUntil > now) {
      return this.#refusal('cooldown',
        `模型 ${model} 的额度刚被 Google 判定用完，网关在额度重置前暂停这个模型，避免反复撞限额。请换一个模型，或等它恢复`,
        `Google refused ${model} on this account for quota; the gateway holds it until the reset. Use another model or wait`,
        cooldownUntil - now);
    }
    this.cooldowns.delete(cooldownKey);
    if (Number.isFinite(remainingFraction) && remainingFraction * 100 < limits.reserve_percent) {
      const left = Math.round(remainingFraction * 100);
      return this.#refusal('reserve',
        `模型 ${model} 只剩 ${left}% 额度，低于保留线 ${limits.reserve_percent}%，网关已暂停这个模型以保护账号。请换一个模型，或等额度重置`,
        `${model} has ${left}% of its quota left, below the ${limits.reserve_percent}% reserve; paused to protect the account. Use another model or wait for the reset`,
        15 * 60_000);
    }
    const today = utcDay(now);
    const dayEntry = this.day.get(accountId);
    const dayCount = dayEntry?.day === today ? dayEntry.count : 0;
    if (dayCount >= limits.per_day) {
      const midnight = Date.parse(`${today}T00:00:00Z`) + 86_400_000;
      return this.#refusal('per_day',
        `今天的请求次数已用完：这个 Gemini 账号每天最多 ${limits.per_day} 次（UTC 0 点重置）`,
        `this Gemini account's ${limits.per_day} turns for today (UTC) are used up`,
        midnight - now);
    }
    const recent = (this.minute.get(accountId) ?? []).filter((at) => now - at < 60_000);
    this.minute.set(accountId, recent);
    if (recent.length >= limits.per_minute) {
      return this.#refusal('per_minute',
        `请求太频繁：这个 Gemini 账号每分钟最多 ${limits.per_minute} 次`,
        `too many turns: this Gemini account allows ${limits.per_minute} a minute`,
        60_000 - (now - recent[0]));
    }

    if ((this.active.get(accountId) ?? 0) >= limits.concurrency) {
      const admitted = await this.#waitForSlot(accountId, limits.concurrency, signal);
      if (!admitted) {
        return this.#refusal('concurrency',
          `同时进行的请求太多：这个 Gemini 账号同时最多处理 ${limits.concurrency} 个请求，排队 30 秒仍没轮到`,
          `too many turns at once: this Gemini account runs at most ${limits.concurrency} at a time and the queue did not clear`,
          5_000);
      }
    }
    // Counted once admitted, so a turn that waited and then gave up does not
    // spend the minute's or the day's allowance.
    this.active.set(accountId, (this.active.get(accountId) ?? 0) + 1);
    const admittedAt = this.now();
    this.minute.set(accountId, [...(this.minute.get(accountId) ?? []), admittedAt]);
    const entry = this.day.get(accountId);
    this.day.set(accountId, { day: utcDay(admittedAt), count: (entry?.day === utcDay(admittedAt) ? entry.count : 0) + 1 });
    let released = false;
    return {
      ok: true,
      release: () => {
        if (released) return;
        released = true;
        const remaining = (this.active.get(accountId) ?? 1) - 1;
        if (remaining > 0) this.active.set(accountId, remaining);
        else this.active.delete(accountId);
        const queue = this.waiters.get(accountId);
        const next = queue?.shift();
        if (next) next();
      },
    };
  }

  #waitForSlot(accountId, concurrency, signal) {
    return new Promise((resolve) => {
      const queue = this.waiters.get(accountId) ?? [];
      this.waiters.set(accountId, queue);
      let settled = false;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener?.('abort', onAbort);
        const index = queue.indexOf(wake);
        if (index >= 0) queue.splice(index, 1);
        resolve(value);
      };
      const wake = () => {
        if ((this.active.get(accountId) ?? 0) < concurrency) finish(true);
        else queue.push(wake);
      };
      const onAbort = () => finish(false);
      const timer = setTimeout(() => finish(false), this.slotWaitMs);
      signal?.addEventListener?.('abort', onAbort, { once: true });
      queue.push(wake);
    });
  }

  /** Google refused `model` for quota: hold it here until the announced reset. */
  noteQuotaRefusal(accountId, model, message) {
    const delay = parseResetDelayMs(message);
    const ms = delay === null ? DEFAULT_COOLDOWN_MS : Math.max(MIN_COOLDOWN_MS, delay);
    this.cooldowns.set(`${accountId}\u0000${model}`, this.now() + ms);
    return ms;
  }

  /** For the account card: what the guard is holding right now. */
  snapshot(accountId) {
    const now = this.now();
    const dayEntry = this.day.get(accountId);
    const prefix = `${accountId}\u0000`;
    return {
      active: this.active.get(accountId) ?? 0,
      last_minute: (this.minute.get(accountId) ?? []).filter((at) => now - at < 60_000).length,
      today: dayEntry?.day === utcDay(now) ? dayEntry.count : 0,
      cooldowns: [...this.cooldowns]
        .filter(([key, until]) => key.startsWith(prefix) && until > now)
        .map(([key, until]) => ({ model: key.slice(prefix.length), until: new Date(until).toISOString() })),
    };
  }
}
