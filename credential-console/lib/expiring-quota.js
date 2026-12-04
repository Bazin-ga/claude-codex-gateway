/**
 * Use expiring quota first: an account whose weekly window resets soon with
 * much of its allowance still unused draws the devices whose failover chain
 * names it, so that allowance is spent instead of thrown away at the reset.
 *
 * Raised in a team meeting (2026-12): an account was ten hours from its weekly
 * reset with 44% left while everybody kept spending their own accounts, and
 * the only way to use it was to switch every device over by hand. This makes
 * that switch, and undoes it.
 *
 * When an account counts as expiring is a line, not a single number. Within
 * `window_hours` of the reset, the account qualifies while the share of its
 * week left is at least a threshold that falls linearly from `start_percent`
 * (with `window_hours` to go) to `end_percent` (at the reset itself). Far from
 * the reset a lot has to be left before it is worth moving anybody; an hour
 * before it, whatever is left will be gone unused anyway.
 *
 * A device moved for this stays for `hold_hours` even if the account dips
 * under the line meanwhile — which it will, since moving devices to it is
 * exactly what spends it. Without the hold a device would bounce between its
 * own account and the expiring one every time the hourly reading crossed the
 * line. After the hold it stays only while the account still qualifies. The
 * weekly reset itself, or the account running out (its five-hour window, say),
 * ends the stay at once: that is ordinary failover's business.
 *
 * Only accounts in a device's own failover chain are candidates, and an
 * account can be excluded outright — one shared with somebody outside the
 * gateway, whose leftover allowance is theirs to spend.
 *
 * Off by default: a console nobody configured behaves exactly as before.
 */

export const EXPIRING_QUOTA_DEFAULTS = Object.freeze({
  enabled: false,
  window_hours: 36,
  start_percent: 40,
  end_percent: 0,
  hold_hours: 6,
});

const LIMITS = Object.freeze({
  window_hours: [1, 168],
  start_percent: [0, 100],
  end_percent: [0, 100],
  hold_hours: [0, 72],
});

/** Enough for every account a console holds, with room to spare. */
const MAX_EXCLUDED = 256;

/**
 * Below this a five-hour window is as good as used up: devices moved to the
 * account would be refused within a few requests and moved on again.
 */
const MIN_FIVE_HOUR_PERCENT = 2;

const HOUR_MS = 60 * 60_000;

function inRange(name, value) {
  const [low, high] = LIMITS[name];
  return Number.isFinite(value) && value >= low && value <= high;
}

/**
 * The stored setting, normalized. Anything that is not an explicit `true` is
 * off, and a number out of range falls back to its default: a record nobody
 * can explain must not be able to move devices.
 */
export function normalizeExpiringQuota(value) {
  const settings = { enabled: value?.enabled === true };
  for (const name of Object.keys(LIMITS)) {
    const number = value?.[name];
    settings[name] = inRange(name, number) ? number : EXPIRING_QUOTA_DEFAULTS[name];
  }
  const excluded = [];
  for (const id of Array.isArray(value?.excluded_account_ids) ? value.excluded_account_ids : []) {
    if (typeof id !== 'string' || !id || id.length > 128 || excluded.includes(id)) continue;
    excluded.push(id);
    if (excluded.length === MAX_EXCLUDED) break;
  }
  settings.excluded_account_ids = excluded;
  return settings;
}

/**
 * The settings as submitted from the console, validated. Throws on anything
 * the form's own attributes would have refused: an input attribute is a hint,
 * not a check. Exclusions are edited separately and are not part of the form.
 */
export function parseExpiringQuotaInput({ enabled, windowHours, startPercent, endPercent, holdHours }) {
  const fields = {
    window_hours: ['window', windowHours],
    start_percent: ['starting threshold', startPercent],
    end_percent: ['threshold at the reset', endPercent],
    hold_hours: ['hold', holdHours],
  };
  const parsed = { enabled: enabled === true };
  for (const [name, [label, raw]] of Object.entries(fields)) {
    const text = String(raw ?? '').trim();
    const number = /^\d{1,3}(\.\d{1,2})?$/.test(text) ? Number(text) : NaN;
    const [low, high] = LIMITS[name];
    if (!inRange(name, number)) throw new Error(`the ${label} must be a number from ${low} to ${high}`);
    parsed[name] = number;
  }
  return parsed;
}

/**
 * The share of its week an account must have left, `hoursLeft` hours before
 * its reset, to count as expiring; null outside the window.
 */
export function expiringThresholdPercent(settings, hoursLeft) {
  const { window_hours: window, start_percent: start, end_percent: end } = normalizeExpiringQuota(settings);
  if (!Number.isFinite(hoursLeft) || hoursLeft <= 0 || hoursLeft > window) return null;
  return Math.round((end + (start - end) * (hoursLeft / window)) * 10) / 10;
}

function windowOf(snapshot, kind) {
  const windows = Array.isArray(snapshot?.windows) ? snapshot.windows : [];
  return windows.find((entry) => entry?.kind === kind && Number.isFinite(entry.remaining_percent)) ?? null;
}

/**
 * Where an account stands: its weekly reading, the threshold that applies to
 * it now, and whether it qualifies. `reason` says why not when it does not —
 * the console shows it, and a test can tell the cases apart.
 */
export function expiringQuotaStatus(account, snapshot, settings, now = Date.now()) {
  const policy = normalizeExpiringQuota(settings);
  const weekly = windowOf(snapshot, 'weekly');
  const resetsAtMs = Date.parse(String(weekly?.resets_at ?? ''));
  const status = {
    qualifies: false,
    reason: null,
    remaining_percent: weekly ? weekly.remaining_percent : null,
    resets_at_ms: Number.isFinite(resetsAtMs) ? resetsAtMs : null,
    hours_left: null,
    threshold_percent: null,
  };
  if (!account || policy.excluded_account_ids.includes(account.id)) return { ...status, reason: 'excluded' };
  if (!weekly || !Number.isFinite(resetsAtMs) || resetsAtMs <= now) return { ...status, reason: 'no_reading' };
  status.hours_left = Math.round(((resetsAtMs - now) / HOUR_MS) * 10) / 10;
  status.threshold_percent = expiringThresholdPercent(policy, (resetsAtMs - now) / HOUR_MS);
  if (status.threshold_percent === null) return { ...status, reason: 'not_yet' };
  if (!(weekly.remaining_percent > 0) || weekly.remaining_percent < status.threshold_percent) {
    return { ...status, reason: 'below_line' };
  }
  const fiveHour = windowOf(snapshot, 'five_hour');
  const fiveHourResets = Date.parse(String(fiveHour?.resets_at ?? ''));
  if (fiveHour && fiveHour.remaining_percent < MIN_FIVE_HOUR_PERCENT
    && (!Number.isFinite(fiveHourResets) || fiveHourResets > now)) {
    return { ...status, reason: 'five_hour_used_up' };
  }
  return { ...status, qualifies: true };
}

/**
 * Whether a person chose this device's account recently enough that it is not
 * moved for expiring quota: within one hold of a switch, a reassignment or a
 * "Return now" from the console. Otherwise a member who picked an account, or
 * an administrator who sent a device home, would see it moved away again on
 * its next request. Running out still fails it over as before.
 */
export function expiringChoiceStands(device, settings, now = Date.now()) {
  const chosenAt = Date.parse(String(device?.account_chosen_at ?? ''));
  if (!Number.isFinite(chosenAt)) return false;
  return now - chosenAt < normalizeExpiringQuota(settings).hold_hours * HOUR_MS;
}

/** Whether a device's failover marker is a move made for expiring quota. */
export function isExpiringMove(marker) {
  return marker?.kind === 'expiring';
}

/**
 * Whether a device moved to `marker.account_id` for expiring quota still has
 * to stay there: within its hold and before the account's weekly reset, or
 * after the hold while the account still qualifies. The caller has already
 * checked that the account can serve at all.
 */
export function expiringMoveHolds(marker, { settings, status, now = Date.now() }) {
  if (!isExpiringMove(marker) || !normalizeExpiringQuota(settings).enabled) return false;
  const resetsAt = Date.parse(String(marker.resets_at ?? ''));
  if (Number.isFinite(resetsAt) && resetsAt <= now) return false;
  const holdUntil = Date.parse(String(marker.hold_until ?? ''));
  if (Number.isFinite(holdUntil) && holdUntil > now) return true;
  return Boolean(status?.qualifies);
}

/** When a move made now should stop holding the device. */
export function expiringHoldUntil(settings, status, now = Date.now()) {
  const holdUntil = now + normalizeExpiringQuota(settings).hold_hours * HOUR_MS;
  return Number.isFinite(status?.resets_at_ms) ? Math.min(holdUntil, status.resets_at_ms) : holdUntil;
}
