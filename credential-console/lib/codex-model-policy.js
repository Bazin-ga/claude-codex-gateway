/**
 * The Codex model policy: which accounts in a device's pool may serve which
 * models, and which accounts a model should try first — an operator setting,
 * edited from the Administration tab.
 *
 * Nothing here is built in. With no rules and no preferences — the state every
 * console starts in — every account serves every model, no request body is
 * read for it, and every request goes exactly where it went before this
 * existed. One deployment keeps its Plus accounts for Luna (`plan=plus` →
 * `*luna*`); another lets them run Astra too. Which is right depends on the
 * allowances and the people sharing them, so it is configured, not decided
 * here.
 *
 * Two kinds of entry:
 *
 * - A **rule** limits the accounts it applies to, to an allow-list of model
 *   patterns (the block rules' syntax: whole-id, case-insensitive, `*` for any
 *   run). It applies by the plan the usage poll reports (`plus`, `pro`, …),
 *   by one account, or by both. An account no rule applies to serves every
 *   model.
 * - A **preference** says which plans a model tries first: `*luna*` → `plus`
 *   sends Luna to a Plus account with quota before anything else. Without one,
 *   the device's own order decides.
 *
 * The plan is read from the usage poll (`plan_type`), never typed in: a plan
 * someone recorded by hand goes stale the day the subscription changes.
 */

import { randomBytes } from 'node:crypto';
import {
  MODEL_BLOCK_MAX_PATTERNS,
  modelPatternMatches,
  normalizeModelPatternList,
  parseModelPatternList,
} from './model-block-rules.js';

/** Far past any real list; a pool has a handful of plans and accounts. */
export const CODEX_MODEL_POLICY_MAX_RULES = 50;
export const CODEX_MODEL_POLICY_MAX_PREFERENCES = 20;
export const CODEX_MODEL_POLICY_MAX_PLANS = 8;

// What the usage endpoint reports for plan_type: short lower-case words.
// Anything else is a typo, and a typo in a plan is a rule that never applies.
const PLAN_SHAPE = /^[a-z0-9][a-z0-9_-]{0,31}$/;

function normalizedPlan(value) {
  if (typeof value !== 'string') return null;
  const plan = value.trim().toLowerCase();
  return PLAN_SHAPE.test(plan) ? plan : null;
}

function normalizedAccountId(value) {
  return typeof value === 'string' && value && value.length <= 128 ? value : null;
}

function stamps(entry) {
  return {
    created_at: typeof entry.created_at === 'string' ? entry.created_at : null,
    updated_at: typeof entry.updated_at === 'string' ? entry.updated_at : null,
    updated_by: typeof entry.updated_by === 'string' ? entry.updated_by : null,
  };
}

/**
 * An account's plan, lower-cased, or null when the poll has not reported one.
 *
 * A stale snapshot still counts: a failed poll keeps the previous windows and
 * plan, and a subscription does not change tier between two polls often
 * enough to be worth lifting a rule on.
 */
export function codexPlanOf(snapshot) {
  return normalizedPlan(snapshot?.plan_type);
}

/**
 * The stored rules, normalized. A rule that cannot be understood is dropped
 * rather than guessed at — and dropping a rule only ever widens what an
 * account may serve, so a malformed record cannot refuse traffic nobody
 * asked to refuse.
 */
export function normalizeCodexModelRules(value) {
  if (!Array.isArray(value)) return [];
  const rules = [];
  for (const rule of value.slice(0, CODEX_MODEL_POLICY_MAX_RULES)) {
    if (!rule || typeof rule !== 'object' || typeof rule.id !== 'string' || !rule.id) continue;
    const plan = normalizedPlan(rule.plan);
    const accountId = normalizedAccountId(rule.account_id);
    const patterns = normalizeModelPatternList(rule.patterns);
    if ((!plan && !accountId) || !patterns.length) continue;
    rules.push({
      id: rule.id,
      enabled: rule.enabled === true,
      plan,
      account_id: accountId,
      patterns,
      ...stamps(rule),
    });
  }
  return rules;
}

/**
 * Validate a submitted rule. Refuses rather than falls back: a rule stored as
 * something other than what was typed would leave an operator believing a
 * limit is in force that is not.
 *
 * `accountExists(id)` says whether the id names a Codex account; a rule for an
 * account that is not there would apply to nothing.
 */
export function parseCodexModelRuleInput({ plan, accountId, patterns, enabled }, { accountExists = () => true } = {}) {
  const rawPlan = String(plan ?? '').trim();
  const parsedPlan = rawPlan ? normalizedPlan(rawPlan) : null;
  if (rawPlan && !parsedPlan) {
    throw new Error('a plan is one word of letters, digits, - or _, as the usage poll reports it (for example plus or pro)');
  }
  const rawAccount = String(accountId ?? '').trim();
  if (rawAccount && !accountExists(rawAccount)) throw new Error('that Codex account does not exist');
  if (!parsedPlan && !rawAccount) {
    throw new Error('a model rule needs a plan, an account, or both — a rule for every account is a block rule');
  }
  return {
    enabled: enabled === true,
    plan: parsedPlan,
    account_id: rawAccount || null,
    patterns: parseModelPatternList(patterns, { what: 'a model rule' }),
  };
}

/** The stored preferences, normalized; see normalizeCodexModelRules. */
export function normalizeCodexModelPreferences(value) {
  if (!Array.isArray(value)) return [];
  const preferences = [];
  for (const entry of value.slice(0, CODEX_MODEL_POLICY_MAX_PREFERENCES)) {
    if (!entry || typeof entry !== 'object' || typeof entry.id !== 'string' || !entry.id) continue;
    const patterns = normalizeModelPatternList(entry.patterns);
    const plans = Array.isArray(entry.plans)
      ? [...new Set(entry.plans.map(normalizedPlan).filter(Boolean))].slice(0, CODEX_MODEL_POLICY_MAX_PLANS)
      : [];
    if (!patterns.length || !plans.length) continue;
    preferences.push({ id: entry.id, enabled: entry.enabled === true, patterns, plans, ...stamps(entry) });
  }
  return preferences;
}

export function parseCodexModelPreferenceInput({ patterns, plans, enabled }) {
  const list = String(plans ?? '')
    .split(/[\s,，>]+/)
    .map((plan) => plan.trim())
    .filter(Boolean);
  if (!list.length) throw new Error('a preference names at least one plan to try first');
  if (list.length > CODEX_MODEL_POLICY_MAX_PLANS) {
    throw new Error(`a preference names at most ${CODEX_MODEL_POLICY_MAX_PLANS} plans`);
  }
  const parsed = list.map((plan) => {
    const value = normalizedPlan(plan);
    if (!value) throw new Error(`"${plan.slice(0, 32)}" is not a plan name`);
    return value;
  });
  return {
    enabled: enabled === true,
    patterns: parseModelPatternList(patterns, { what: 'a preference' }),
    plans: [...new Set(parsed)],
  };
}

export function newPolicyEntryId() {
  return randomBytes(9).toString('base64url');
}

/**
 * The rule governing one account, or null when none does.
 *
 * The most specific enabled rule wins: one naming both the account and its
 * plan, then one naming the account, then one naming the plan; among equals,
 * the first in the list. So `plan=plus → *luna*` can sit alongside "this one
 * Plus account may also run Astra" without either having to know about the
 * other.
 *
 * An unknown plan never matches a plan-scoped rule. A missing reading usually
 * means a broken or not-yet-run poll, and taking models away from an account
 * on that evidence would turn one failed fetch into an outage — the rule the
 * low-quota guard follows for a missing quota reading.
 */
export function codexModelRuleFor(rules, { accountId, plan }) {
  let best = null;
  let bestScore = 0;
  for (const rule of rules ?? []) {
    if (!rule?.enabled) continue;
    if (rule.account_id && rule.account_id !== accountId) continue;
    if (rule.plan && (!plan || rule.plan !== plan)) continue;
    const score = (rule.account_id ? 2 : 0) + (rule.plan ? 1 : 0);
    if (score > bestScore) {
      best = rule;
      bestScore = score;
    }
  }
  return best;
}

/** Whether a rule lets this model through. No rule lets everything through. */
export function codexModelRuleAllows(rule, model) {
  if (!rule) return true;
  if (typeof model !== 'string' || !model) return false;
  return rule.patterns.some((pattern) => modelPatternMatches(pattern, model));
}

/** The first enabled preference that names this model, or null. */
export function codexModelPreferenceFor(preferences, model) {
  if (typeof model !== 'string' || !model) return null;
  for (const preference of preferences ?? []) {
    if (!preference?.enabled) continue;
    if (preference.patterns.some((pattern) => modelPatternMatches(pattern, model))) return preference;
  }
  return null;
}

export function codexModelPolicyActive({ rules, preferences }) {
  return (rules ?? []).some((rule) => rule?.enabled)
    || (preferences ?? []).some((preference) => preference?.enabled);
}

/**
 * Pick the account a request should run on, or say why none can.
 *
 * `candidates` are the accounts this device may use, in the order to try them:
 * the account it is on now, then its home, then the failover chain as
 * configured. An account whose rule refuses the model is never offered. A
 * preference splits the rest into tiers — its plans in the order it names
 * them, then everyone else — and within a tier the device's order decides.
 *
 * `usable(account)` says whether a candidate has quota left and may take the
 * request at all; it is asked lazily, in order, so the usual case — the
 * current account is already the right one — reads one snapshot.
 *
 * Returns `{ account, eligible }`: the chosen account or null, and the
 * candidates whose rules allowed the model (whether or not they were usable).
 */
export function chooseCodexPolicyAccount({ candidates, model, planFor, ruleFor, preference = null, usable }) {
  const eligible = candidates.filter((account) => codexModelRuleAllows(ruleFor(account), model));
  const tiers = [];
  if (preference) {
    for (const plan of preference.plans) tiers.push(eligible.filter((account) => planFor(account) === plan));
    tiers.push(eligible.filter((account) => !preference.plans.includes(planFor(account))));
  } else {
    tiers.push(eligible);
  }
  for (const tier of tiers) {
    for (const account of tier) {
      if (usable(account)) return { account, eligible };
    }
  }
  return { account: null, eligible };
}

function modelName(model) {
  return typeof model === 'string' && model ? model : 'this model';
}

function patternsText(rule) {
  return rule.patterns.slice(0, MODEL_BLOCK_MAX_PATTERNS).join(', ');
}

/**
 * What a caller reads when no account in the pool can take the request.
 *
 * Shaped like chatgpt.com's own quota refusal — a 429 of type
 * `usage_limit_reached` with `resets_at` — so the CLI shows "try again at"
 * instead of retrying in a loop. `plan_type` is left out for the reason given
 * in codex-credit-guard.js: the CLI parses it into a closed enum.
 */
export function codexPolicyRefusalBody({ model, alias, rule, eligibleCount, resetsAtMs = null }) {
  const name = modelName(model);
  const allows = patternsText(rule);
  const message = eligibleCount > 0
    ? `${name} is not allowed on ${alias} by this gateway's model policy (allowed there: ${allows}), `
      + `and no other account on this device that may serve it has quota left `
      + `(网关模型策略不允许 ${alias} 运行 ${name}（该账号允许：${allows}），本设备其他可运行该模型的账号均无剩余额度)`
    : `${name} is not allowed on ${alias} by this gateway's model policy (allowed there: ${allows}), `
      + `and no other account on this device may serve it `
      + `(网关模型策略不允许 ${alias} 运行 ${name}（该账号允许：${allows}），本设备没有其他可运行该模型的账号)`;
  return {
    error: {
      type: 'usage_limit_reached',
      code: 'model_policy_no_eligible_account',
      message,
      ...(Number.isFinite(resetsAtMs) ? { resets_at: Math.floor(resetsAtMs / 1000) } : {}),
    },
  };
}

/** What a caller reads when a policed account's body names a refused model after all. */
export function codexPolicyRestrictedMessage(model, { alias, rule }) {
  const name = modelName(model);
  const allows = patternsText(rule);
  return `${name} is not allowed on ${alias} by this gateway's model policy (allowed there: ${allows}) `
    + `(网关模型策略不允许 ${alias} 运行 ${name}，该账号允许：${allows})`;
}

/**
 * Remembers which unknown plan readings were already logged, so an account
 * whose poll keeps failing produces one line, not one per request.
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
    // Said in the log so whoever reads it does not go looking for a refusal.
    treated_as: 'no plan-scoped rule applies',
  });
}
