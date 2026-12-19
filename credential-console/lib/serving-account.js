import { isCodexApiKeyAccount } from './codex-api-key.js';

/**
 * Which pooled account actually answered a request, told to the client on the
 * response itself.
 *
 * A device is pointed at one account but may be served by another: failover
 * moves a request to a backup mid-flight, and a device whose home account is
 * exhausted is resolved to a backup before anything is sent. A client that
 * keeps its own ledger (an orchestrator billing turns back to the subscription
 * that paid for them) has no other way to learn which one it was.
 *
 * Only metadata goes out — the console's own account id, the alias an
 * administrator typed, and the plan the usage poll reported. Never a token,
 * never the upstream's account identifier.
 *
 * Every value is percent-encoded and a reader decodes with decodeURIComponent.
 * Today's aliases and ids are already header-safe ASCII, so this changes
 * nothing on the wire; it is there so that a looser alias rule later cannot
 * turn into a writeHead that throws (Node rejects non-ASCII header values) in
 * the middle of serving a request. A value that encodes to nothing is left
 * out rather than sent empty.
 */
export const SERVING_ACCOUNT_ALIAS_HEADER = 'x-gateway-account-alias';
export const SERVING_ACCOUNT_ID_HEADER = 'x-gateway-account-id';
export const SERVING_ACCOUNT_PLAN_HEADER = 'x-gateway-account-plan';

/** Far past any alias or plan an administrator types; a header is not a document. */
const MAX_VALUE_CHARS = 128;

/** What a Codex API-key account is billed on: tokens, not a ChatGPT plan. */
export const API_KEY_PLAN = 'api_key';

function headerValue(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().slice(0, MAX_VALUE_CHARS);
  return trimmed ? encodeURIComponent(trimmed) : null;
}

/**
 * The plan to report for an account: an API-key account has none to poll, so
 * it says so; anything else reports what the usage poll last saw, or nothing.
 */
export function servingAccountPlan(account, usageSnapshotFor) {
  if (!account) return null;
  if (isCodexApiKeyAccount(account)) return API_KEY_PLAN;
  let snapshot = null;
  try {
    snapshot = typeof usageSnapshotFor === 'function' ? usageSnapshotFor(account.id) : null;
  } catch {
    // A usage reading is a nicety here; the answer goes out without it.
    snapshot = null;
  }
  const plan = snapshot?.plan_type;
  return typeof plan === 'string' && plan ? plan : null;
}

export function servingAccountHeaders(account, { plan = null } = {}) {
  if (!account) return {};
  const headers = {};
  const alias = headerValue(account.alias);
  const id = headerValue(account.id);
  const planValue = headerValue(plan);
  if (alias) headers[SERVING_ACCOUNT_ALIAS_HEADER] = alias;
  if (id) headers[SERVING_ACCOUNT_ID_HEADER] = id;
  if (planValue) headers[SERVING_ACCOUNT_PLAN_HEADER] = planValue;
  return headers;
}
