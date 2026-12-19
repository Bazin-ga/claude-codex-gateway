/**
 * Plan-aware routing: which Codex account in a device's pool may serve which
 * model, decided per request from each account's subscription plan.
 *
 * Plus and Pro accounts share one pool, but not one allowance. A Plus
 * account's windows are a small fraction of a Pro account's, and one turn of a
 * large model can spend a visible share of its five hours — guiying-codex ran
 * out in two hours on 2026-12-19 with an eighth of that spent on Astra. So a
 * Plus account serves the small model family only, and is the first choice for
 * it: that is the work its allowance is big enough for, and every Luna turn it
 * takes is one a Pro account does not have to.
 *
 * The plan is read from the usage poll (`plan_type`), never configured by
 * hand: a plan someone typed in goes stale the day the subscription changes,
 * and the poll already reports it hourly for every account.
 *
 * Off is free. A pool with no Plus account in it never has its request bodies
 * read on this account, and every request takes the path it took before.
 */

import { CODEX_GUARD_MODEL_KEYWORD, codexGuardAllowsModel } from './codex-model-guard.js';

/** The plan whose accounts serve the small model family only. */
export const CODEX_RESTRICTED_PLAN = 'plus';

/** Plans this console knows the meaning of. Anything else is logged once. */
const KNOWN_PLANS = Object.freeze(['plus', 'pro']);

/**
 * An account's plan, lower-cased, or null when the poll has not reported one.
 *
 * A stale snapshot still counts: a failed poll keeps the previous windows and
 * plan, and a subscription does not change tier between two polls often
 * enough to be worth unbanning a Plus account for.
 */
export function codexPlanOf(snapshot) {
  const plan = snapshot?.plan_type;
  return typeof plan === 'string' && plan.trim() ? plan.trim().toLowerCase() : null;
}

/** Whether a plan limits the account to the small model family. */
export function codexPlanRestricted(plan) {
  return plan === CODEX_RESTRICTED_PLAN;
}

/**
 * Whether an account on this plan may be sent this model.
 *
 * An unknown plan is not a restricted plan. A missing reading usually means a
 * broken or not-yet-run usage poll, and taking every large model away from an
 * account on that evidence would turn one failed fetch into an outage — the
 * same rule the low-quota guard follows for a missing quota reading.
 */
export function codexPlanAllowsModel(plan, model) {
  if (!codexPlanRestricted(plan)) return true;
  return codexGuardAllowsModel(model);
}

/** Whether the plan reading is one this console recognises. */
export function codexPlanKnown(plan) {
  return KNOWN_PLANS.includes(plan);
}

/**
 * Remembers which unknown plan readings were already logged, so an account
 * whose poll keeps failing produces one line, not one per request. Bounded:
 * the set only grows with distinct (account, plan) pairs.
 */
const MAX_LOGGED_UNKNOWN = 512;
const loggedUnknown = new Set();

export function logUnknownCodexPlan(log, account, plan, { logPrefix = 'codex_proxy' } = {}) {
  const key = `${account?.id ?? ''}:${plan ?? ''}`;
  if (loggedUnknown.has(key)) return;
  if (loggedUnknown.size >= MAX_LOGGED_UNKNOWN) loggedUnknown.clear();
  loggedUnknown.add(key);
  log(`${logPrefix}_plan_unknown`, {
    account_id: account?.id ?? null,
    plan_type: plan,
    // Said in the log so whoever reads it does not go looking for a ban.
    treated_as: 'unrestricted',
  });
}

/**
 * Pick the account a request should run on, or say why none can.
 *
 * `candidates` are the accounts this device may use, in the order to try them
 * within a tier: the account it is on now, then its home, then the failover
 * chain as configured. The tiers are:
 *
 * - a small-model (Luna) request: Plus accounts first, then everything else;
 * - any other request, or one whose model is not known: non-Plus accounts only.
 *
 * `usable(account)` says whether a candidate has quota left and is allowed to
 * take the request at all; it is asked lazily, in order, so the usual case —
 * the current account is already the right one — reads one snapshot.
 *
 * Returns `{ account }` with the chosen account, or `{ account: null,
 * eligible }` where `eligible` are the candidates whose plan could have served
 * the model but which `usable` turned down. The caller decides what to do with
 * that; this function never refuses on its own.
 */
export function chooseCodexPlanAccount({ candidates, model, planFor, usable }) {
  const small = codexGuardAllowsModel(model);
  const tiers = small
    ? [
      candidates.filter((account) => codexPlanRestricted(planFor(account))),
      candidates.filter((account) => !codexPlanRestricted(planFor(account))),
    ]
    : [candidates.filter((account) => !codexPlanRestricted(planFor(account)))];
  const eligible = [];
  for (const tier of tiers) {
    for (const account of tier) {
      eligible.push(account);
      if (usable(account)) return { account, eligible };
    }
  }
  return { account: null, eligible };
}

/**
 * What a caller reads when no account in the pool can take the request.
 *
 * Shaped like chatgpt.com's own quota refusal — a 429 of type
 * `usage_limit_reached` with `resets_at` — so the CLI shows "try again at"
 * instead of retrying in a loop. `plan_type` is left out for the reason given
 * in codex-credit-guard.js: the CLI parses it into a closed enum.
 */
export function codexPlanRefusalBody({ model, resetsAtMs = null }) {
  const name = typeof model === 'string' && model ? model : 'this model';
  const message = codexGuardAllowsModel(model)
    ? `no Codex account with quota for ${name} on this device `
      + `(该设备没有仍有额度的 Codex 账号可用于 ${name})`
    : `no Pro account with quota for ${name}; Plus accounts serve ${CODEX_GUARD_MODEL_KEYWORD} models only `
      + `(没有仍有额度的 Pro 账号可用于 ${name}；Plus 账号仅服务含 ${CODEX_GUARD_MODEL_KEYWORD} 的模型)`;
  return {
    error: {
      type: 'usage_limit_reached',
      code: 'no_plan_eligible_account',
      message,
      ...(Number.isFinite(resetsAtMs) ? { resets_at: Math.floor(resetsAtMs / 1000) } : {}),
    },
  };
}

/** What a caller reads when a Plus account's body names a large model after all. */
export function codexPlanRestrictedMessage(model) {
  const name = typeof model === 'string' && model ? model : 'this model';
  return `${name} cannot run on a Plus account; Plus accounts serve ${CODEX_GUARD_MODEL_KEYWORD} models only `
    + `(Plus 账号仅服务含 ${CODEX_GUARD_MODEL_KEYWORD} 的模型，不能运行 ${name})`;
}

/** The models an account serves, as the console shows it. */
export function codexPlanServes(plan) {
  return codexPlanRestricted(plan) ? CODEX_GUARD_MODEL_KEYWORD : 'all';
}
