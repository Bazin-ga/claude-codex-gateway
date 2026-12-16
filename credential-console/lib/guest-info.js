/**
 * What a guest can find out about their own key: how much allowance is left
 * and which models it can run, at what list price.
 *
 * Served at `<base>/key-info` under both data routes (`/claude/key-info`,
 * `/codex-api/key-info`), so a guest reaches it with exactly the address and
 * headers their client is already set up with, inside the tailnet and through
 * the public entrance alike. It answers only to a guest key's own token; a
 * member's device token is told it is not a guest key.
 */
import { claudeApiPrice } from './claude-api-pricing.js';
import { modelBlockRuleFor } from './model-block-rules.js';
import { openaiApiPrice } from './openai-api-pricing.js';

export const GUEST_INFO_PATHS = Object.freeze({
  '/claude/key-info': 'claude',
  '/codex-api/key-info': 'codex',
});

/**
 * The subscription models a guest is told about, as the gateway's clients
 * name them. Not a gate — the account decides what runs — but the list is
 * filtered by the console's block rules, so a blocked model is not offered.
 * Overridable with CREDENTIAL_CONSOLE_GUEST_CLAUDE_MODELS / _CODEX_MODELS.
 */
export const GUEST_DEFAULT_MODELS = Object.freeze({
  claude: Object.freeze(['claude-fable-5-2', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-sonnet-5', 'claude-haiku-5-5']),
  codex: Object.freeze(['gpt-6-luna']),
});

/** A comma-separated model list from the environment, or the default. */
export function guestModelList(value, fallback) {
  const names = String(value ?? '').split(',').map((name) => name.trim()).filter(Boolean);
  return names.length ? [...new Set(names)] : [...fallback];
}

const usd = (microUsd) => Math.round(Number(microUsd) || 0) / 1e6;

function claudeRow(model) {
  const row = claudeApiPrice(model)?.short;
  return row ? { input_usd_per_m: row.input, cached_input_usd_per_m: row.read, output_usd_per_m: row.output } : null;
}

function codexRow(model) {
  const row = openaiApiPrice(model)?.short;
  return row ? { input_usd_per_m: row.input, cached_input_usd_per_m: row.cached, output_usd_per_m: row.output } : null;
}

function relayRow(row) {
  if (!row) return null;
  const number = (value) => (Number.isFinite(Number(value)) ? Number(value) : null);
  return {
    input_usd_per_m: number(row.input_usd_per_m),
    cached_input_usd_per_m: number(row.cached_input_usd_per_m ?? row.cache_read_usd_per_m),
    output_usd_per_m: number(row.output_usd_per_m),
  };
}

/**
 * The description of one guest key, as JSON a guest reads. `key` is the
 * administrator's view of it (store.publicGuestKeys shape); `relay` is the
 * third-party router or null.
 */
export function guestKeyInfo({ key, models = GUEST_DEFAULT_MODELS, blockRules = [], relay = null }) {
  const remaining = Math.max(0, key.budget_micro_usd - key.spent_micro_usd);
  const has = (provider) => Boolean(key.devices?.[provider] && !key.devices[provider].revoked);
  const allowed = (model) => !modelBlockRuleFor(blockRules, model);
  const list = [];
  if (has('claude')) {
    for (const id of models.claude ?? []) {
      if (allowed(id)) list.push({ id, kind: 'claude', clients: ['claude-code'], price: claudeRow(id) });
    }
  }
  if (has('codex')) {
    for (const id of models.codex ?? []) {
      if (allowed(id)) list.push({ id, kind: 'codex', clients: ['codex'], price: codexRow(id) });
    }
  }
  for (const id of key.relay_models ?? []) {
    const available = Boolean(relay?.active?.() && relay.allows?.(id));
    list.push({
      id,
      kind: 'third_party',
      clients: ['claude-code', 'codex'],
      available,
      price: relayRow(relay?.guestPrice?.(id)?.row ?? null),
    });
  }
  return {
    object: 'guest_key',
    name: key.name,
    status: remaining > 0 ? 'active' : 'exhausted',
    allowance_usd: usd(key.budget_micro_usd),
    spent_usd: usd(key.spent_micro_usd),
    remaining_usd: usd(remaining),
    spent_usd_by: {
      claude: usd(key.spent_by_provider?.claude),
      codex: usd(key.spent_by_provider?.codex),
      third_party: usd(key.spent_by_provider?.relay),
    },
    requests: key.requests ?? 0,
    last_used_at: key.last_charged_at ?? null,
    public_access: key.public_access === true,
    accounts: { claude: has('claude'), codex: has('codex') },
    models: list,
    notes: {
      en: 'Spend is an estimate at the public API list price, in US dollars per million tokens. '
        + 'Claude models run in Claude Code, Codex models in Codex; third-party models run in either. '
        + 'Switch model with /model <id> in Claude Code, or codex -m <id>.',
      zh: '花费按官方 API 标价估算，价格单位为美元/百万 token。Claude 模型在 Claude Code 里用，Codex 模型在 Codex 里用，'
        + '第三方模型两个客户端都能用。在 Claude Code 里用 /model <模型名> 切换，Codex 用 codex -m <模型名>。',
    },
  };
}
