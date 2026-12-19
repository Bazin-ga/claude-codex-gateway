import { normalizeGeminiGuard } from './gemini-guard.js';
import { APP_ASSET_URL } from './app-asset.js';
import { GATEWAY_PROVIDERS } from './store.js';
import { CODEX_RESET_QUOTA_CEILING, codexResetEligibility } from './codex-reset.js';
import { fableResetEligibility } from './claude-fable-reset.js';
import {
  CODEX_GUARD_MAX_THRESHOLD_PERCENT,
  CODEX_GUARD_MIN_THRESHOLD_PERCENT,
  CODEX_GUARD_MODEL_KEYWORD,
  normalizeCodexGuard,
} from './codex-model-guard.js';
import { normalizeCodexCreditGuard } from './codex-credit-guard.js';
import { codexPlanOf } from './codex-model-policy.js';
import {
  CLAUDE_RESERVE_MAX_THRESHOLD_PERCENT,
  CLAUDE_RESERVE_MIN_THRESHOLD_PERCENT,
  normalizeClaudeReserve,
} from './claude-reserve.js';
import { FAILOVER_MAX_BACKUPS, normalizeAccountFailover } from './account-failover.js';
import { expiringQuotaStatus, isExpiringMove, normalizeExpiringQuota } from './expiring-quota.js';
import { accountUsableByDevice, isRestrictedAccount, normalizeAccountRestriction } from './account-restriction.js';
import { PAGE_CONTENT_END, PAGE_CONTENT_START, escapeHtml } from './http.js';
import { MODEL_BLOCK_MAX_MESSAGE_CHARS } from './model-block-rules.js';
import { bedrockExampleModel } from './bedrock-models.js';
import { classifyCredentialAlerts } from './credential-alerts.js';
import { sanitizeUrl } from './onboarding.js';
import { derivePromptDisplay } from './prompt-display.js';
import { isCodexApiKeyAccount, isCodexGatewayAccount } from './codex-api-key.js';
import { OPENAI_PRICES_AS_OF } from './openai-api-pricing.js';
import { relayPriceMultiplier } from './relay.js';
import { GUEST_KEY_MAX_NOTE, GUEST_PROVIDERS, formatMicroUsd } from './guest-keys.js';
import { PUBLIC_GUEST_PASSPHRASE_HEADER_DISPLAY, guestClientSetup, publicGuestSetup } from './public-guest.js';
import {
  buildClaudeConversationHookEndpoint,
  CLAUDE_CONVERSATION_HOOK_UPDATER_FILENAME,
  renderClaudeConversationHookUpdaterSource,
} from './claude-conversation-hooks.js';
import {
  buildCodexConversationHookEndpoint,
  CODEX_CONVERSATION_HOOK_CLIENT_FILENAME,
  renderCodexConversationHookClientSource,
} from './codex-conversation-hooks.js';
import {
  CLAUDE_CLIENT_CONFIG_VERSION_KEY,
  CLIENT_CONFIG_VERSION,
  CODEX_UNIX_CLIENT_CONFIG_VERSION_FILE,
  CODEX_WINDOWS_CLIENT_CONFIG_VERSION_FILE,
} from './client-config-version.js';

const styles = `
:root {
  color-scheme: light;
  --ink: #16211d;
  --muted: #60706a;
  --paper: #f3f5ef;
  --card: #fffefa;
  --line: #d9dfd7;
  --green: #1f6b4f;
  --green-dark: #124333;
  --amber: #9a5d16;
  --red: #a33a31;
  --blue: #285e8e;
  --member: #0f5138;
  --member-soft: #e7f6ee;
  --space-1: 4px;
  --space-2: 8px;
  --space-3: 12px;
  --space-4: 16px;
  --space-5: 22px;
  --space-6: 28px;
  --radius-sm: 10px;
  --radius-md: 14px;
  --radius-lg: 18px;
  --shadow-soft: 0 10px 26px rgba(22,33,29,.06);
  --focus: #d78226;
  font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
}
html[data-language-pending] body {
  visibility: hidden;
  animation: language-failsafe 0s 1500ms forwards;
}
@keyframes language-failsafe { to { visibility: visible; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--paper); color: var(--ink); line-height: 1.45; }
a { color: var(--green); }
.shell { max-width: 1180px; margin: 0 auto; padding: 28px 22px 64px; }
.topbar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px 20px; margin-bottom: 28px; }
.topbar-actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 10px; margin-left: auto; }
.quota-window .until-left { color: var(--ink); }
.until-at { color: var(--muted); font-size: 12px; white-space: nowrap; }
.until[data-until="expires"].passed .until-left { color: var(--red); }
.relative-expiry .until-at, td .until-at, .quota-window .until-at { display: block; }
.language-switch { display: inline-flex; gap: 3px; padding: 3px; border: 1px solid var(--line); border-radius: 11px; background: white; }
.language-switch button { min-width: 46px; padding: 6px 9px; background: transparent; color: var(--muted); }
.language-switch button:hover, .language-switch button.active { background: var(--ink); color: white; }
.brand { display: flex; align-items: center; gap: 12px; }
.mark { width: 38px; height: 38px; border-radius: 12px; display: grid; place-items: center; background: var(--ink); color: white; font-weight: 800; }
h1 { font-size: clamp(28px, 4vw, 44px); letter-spacing: -0.04em; margin: 0; }
h2 { font-size: 20px; margin: 0 0 18px; }
p { line-height: 1.55; }
.muted { color: var(--muted); }
.grid { display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); gap: 18px; }
.card { min-width: 0; grid-column: span 12; background: var(--card); border: 1px solid var(--line); border-radius: var(--radius-lg); padding: var(--space-5); box-shadow: var(--shadow-soft); }
.summary { grid-column: span 4; }
.summary strong { display: block; font-size: 30px; margin-top: 8px; }
.split { grid-column: span 6; }
table { width: 100%; border-collapse: collapse; font-size: 14px; }
.table-wrap { width: 100%; min-width: 0; max-width: 100%; overflow-x: auto; }
th, td { text-align: left; padding: 13px 10px; border-bottom: 1px solid var(--line); vertical-align: top; }
th { color: var(--muted); font-size: 12px; text-transform: uppercase; letter-spacing: .08em; }
tr:last-child td { border-bottom: 0; }
.badge { display: inline-flex; align-items: center; border-radius: 999px; padding: 4px 9px; font-size: 12px; font-weight: 700; background: #e8eee9; color: var(--muted); }
.badge.healthy { background: #dff2e8; color: var(--green); }
.badge.unhealthy, .badge.expired { background: #f8e4e1; color: var(--red); }
.badge.stored { background: #e5edf4; color: var(--blue); }
.badge.login_required { background: #faecd7; color: var(--amber); }
.badge.pending { background: #faecd7; color: var(--amber); }
.badge.failed { background: #f8e4e1; color: var(--red); }
.badge.unavailable { background: #e8eee9; color: var(--muted); }
/* A revoked credential is an ordinary end of life, not a fault, so it is
   deliberately not given the red of an unhealthy account. */
.badge.credential-active { background: #dff2e8; color: var(--green); }
.badge.credential-revoked { background: #e8eee9; color: var(--muted); }
.badge.legacy { background: #faecd7; color: var(--amber); }
.badge.alert-critical { background: #f8e4e1; color: var(--red); }
.badge.alert-warning { background: #faecd7; color: var(--amber); }
.badge.alert-neutral { background: #e5edf4; color: var(--blue); }
.badge.alert-ok { background: #dff2e8; color: var(--green); }
.badge > span { margin-left: 4px; }
.credential-alert-summary { border-top: 5px solid var(--green); }
.credential-alert-summary.has-critical { border-top-color: var(--red); }
.credential-alert-summary.has-warning { border-top-color: var(--amber); }
.credential-alert-heading { display: flex; justify-content: space-between; gap: 16px; align-items: flex-start; flex-wrap: wrap; }
.credential-alert-heading h2 { margin-bottom: 5px; }
.credential-alert-counts { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.credential-alert-list { list-style: none; padding: 0; margin: 12px 0 0; display: grid; gap: 8px; }
.credential-alert-item { display: flex; justify-content: space-between; align-items: flex-start; gap: 14px; border: 1px solid var(--line); border-radius: 12px; padding: 11px 13px; background: #fbfcf9; }
.credential-alert-item > div { min-width: 0; }
.credential-alert-item strong { overflow-wrap: anywhere; }
.credential-alert-label { margin-top: 3px; color: var(--muted); font-size: 13px; }
.credential-alert-more { margin: 10px 0 0; }
.account-status-stack { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.account-history { display: grid; gap: 3px; min-width: 170px; }
.account-history > div { line-height: 1.4; }
.relative-expiry { white-space: nowrap; }
.relative-expiry strong { font-weight: 750; }
.relative-expiry.expired strong { color: var(--red); }
.credential-table-wrap { overflow-x: auto; }
.visually-hidden { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }
.machine-list { display: grid; grid-template-columns: minmax(0, 1fr); gap: 14px; min-width: 0; }
/* The filter bar: one row on a wide screen, wrapping rather than scrolling.
   a label is block with a bottom margin by default, which would stack three
   controls down the page and push the machine list below the fold. */
.machine-filter { display: flex; flex-wrap: wrap; gap: 12px; align-items: end; margin: 0 0 14px; }
.machine-filter label { margin-bottom: 0; flex: 1 1 200px; min-width: 0; }
.machine-search-bar { margin: 0 0 14px; }
.machine-search-field { display: block; margin: 0; }
.machine-search-field input[type="search"] { width: 100%; }
.machine-search-empty { margin: 10px 0 0; }
article.machine[hidden], .machine-group[hidden] { display: none; }
.bulk-switch { border: 1px solid var(--amber); background: #fff7e9; border-radius: 12px; padding: 14px; margin: 0 0 14px; }
.bulk-switch label { margin-bottom: 0; }
/* The registry sits above the list it explains, so it stays visually quieter
   than a machine card. */
.machine-group-registry { border: 1px dashed var(--line); border-radius: 12px; padding: 12px 14px; margin: 0 0 14px; background: #fbfcf9; }
.machine-group-registry > summary { font-weight: 700; font-size: 13px; cursor: pointer; }
.machine-group-registry > p { margin: 10px 0; }
.machine-group-list { list-style: none; margin: 12px 0 0; padding: 0; display: grid; gap: 8px; }
/* Rename and delete belong on one line per group; each is its own form, so
   they are laid out here rather than by the .inline rule, which stretches them. */
.machine-group-list > li { display: flex; flex-wrap: wrap; gap: 8px; align-items: end; }
.machine-group-list > li > form { margin: 0; }
.machine-group-list > li > form:first-child { flex: 1 1 220px; }
.machine-group-list input { margin-top: 0; }
.device-group-form { margin: 0 0 10px; }
.device-group-form select[multiple] { padding: 6px; margin-top: 8px; }
.device-group-form > details > summary { cursor: pointer; color: var(--muted); }
.device-group-form > details > p { margin: 8px 0; }
/* The membership, said in words rather than left to a listbox highlight. */
.group-chips { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.group-chip { display: inline-block; font-size: 12px; padding: 2px 8px; border-radius: 999px;
  background: var(--member-soft); color: var(--member); border: 1px solid var(--line); }
button.tiny, .button.tiny { padding: 6px 10px; font-size: 12px; }
.machine { min-width: 0; border: 1px solid var(--line); border-radius: 14px; padding: 16px; background: #fbfcf9; }
.machine-head { display: flex; justify-content: space-between; gap: 14px; align-items: flex-start; flex-wrap: wrap; margin-bottom: 12px; }
.machine-head > *, .machine-tags { min-width: 0; }
.machine-title { font-size: 15px; font-weight: 750; word-break: break-all; }
.machine-tags { display: flex; gap: 6px; flex-wrap: wrap; }
.machine details, .machine-group { margin-top: 18px; }
.machine summary, .machine-group > summary { cursor: pointer; color: var(--green); font-weight: 750; font-size: 13px; }
.machine-group > summary { font-size: 14px; }
.machine-group > h3 { margin: 0 0 4px; font-size: 15px; }
.machine-group > p { margin: 0 0 12px; }
.machine-group[open] > summary { margin-bottom: 12px; }
.merge-form { display: grid; grid-template-columns: 1fr auto; gap: 10px; align-items: end; margin-top: 14px; padding-top: 14px; border-top: 1px dashed var(--line); }
.merge-form label { margin-bottom: 0; }
form { margin: 0; }
label { display: block; min-width: 0; font-weight: 700; font-size: 13px; margin-bottom: 12px; }
input, select, textarea { width: 100%; min-width: 0; max-width: 100%; margin-top: 6px; border: 1px solid #c7d0c7; background: white; border-radius: 10px; padding: 10px 12px; color: var(--ink); font: inherit; }
textarea { min-height: 112px; resize: vertical; }
button, .button { appearance: none; border: 0; border-radius: 10px; padding: 10px 14px; background: var(--green); color: white; font-weight: 750; cursor: pointer; text-decoration: none; display: inline-block; }
button:hover, .button:hover { background: var(--green-dark); }
button:disabled, select:disabled, input:disabled { cursor: not-allowed; opacity: .58; }
.button.secondary, button.secondary { background: transparent; color: var(--ink); border: 1px solid var(--line); }
button.danger, .button.danger { background: var(--red); }
.delete-effect h2 { margin: 0 0 4px; font-size: 1.05rem; }
.delete-effect p, .delete-effect ul { margin: 4px 0; }
.delete-effect ul { padding-left: 1.2em; }
.relay-models { display: grid; gap: 12px; }
.relay-model-head { display: flex; gap: 12px; align-items: baseline; flex-wrap: wrap; }
.relay-model-head h3 { margin: 0; }
.relay-model-head form { margin-left: auto; }
.relay-price { margin: 6px 0 10px; }
.relay-usage { display: grid; gap: 10px; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); }
.relay-usage pre { margin: 4px 0; white-space: pre-wrap; }
.relay-filter { display: flex; gap: 8px; flex-wrap: wrap; margin: 8px 0; }
.relay-filter input { flex: 1 1 220px; width: auto; }
.relay-filter select, .relay-filter button { flex: 0 0 auto; width: auto; }
table.relay-catalog tr.relay-allowed td { background: #eef6f0; }
table.relay-catalog tr.relay-placeholder td { color: #8a5a12; }
.actions { display: flex; gap: 8px; flex-wrap: wrap; }
.stack { display: grid; grid-template-columns: minmax(0, 1fr); gap: 14px; min-width: 0; }
.stack > .card { grid-column: auto; min-width: 0; }
.notice { min-width: 0; overflow-wrap: anywhere; border-left: 4px solid var(--amber); background: #fff7e9; padding: 12px 14px; border-radius: 0 10px 10px 0; }
.success { border-left-color: var(--green); background: #eaf6ef; }
.error { border-left-color: var(--red); background: #faebe9; }
.open-banner { margin-bottom: 22px; font-weight: 700; }
code, pre { font-family: "SFMono-Regular", Consolas, "Liberation Mono", monospace; }
pre { background: #111a17; color: #e9f2ed; border-radius: 12px; padding: 16px; overflow-x: auto; white-space: pre-wrap; word-break: break-all; line-height: 1.5; }
.login { max-width: 450px; margin: 11vh auto 0; }
.login .card { padding: 30px; }
.empty { color: var(--muted); padding: 18px 0; }
.inline { display: flex; gap: 10px; align-items: end; }
.inline > * { flex: 1; }
.tiny { font-size: 12px; }
.member-zone { background: linear-gradient(135deg, #0d3f2d 0%, #176548 100%); color: white; border-radius: 24px; padding: 28px; box-shadow: 0 18px 48px rgba(15,81,56,.2); }
.member-zone .muted { color: #cce6d9; }
.zone-heading { display: flex; justify-content: space-between; gap: 20px; align-items: flex-start; margin-bottom: 22px; }
.zone-label { display: inline-flex; border-radius: 999px; padding: 6px 10px; margin-bottom: 12px; background: rgba(255,255,255,.14); color: white; font-size: 12px; font-weight: 800; letter-spacing: .08em; text-transform: uppercase; }
.identity-chip { border: 1px solid rgba(255,255,255,.24); border-radius: 12px; padding: 10px 12px; color: #e2f2ea; font-size: 13px; white-space: nowrap; }
.provider-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
.provider-card { background: white; color: var(--ink); border-radius: 18px; padding: 20px; min-height: 230px; }
.provider-title { display: flex; justify-content: space-between; gap: 12px; align-items: center; margin-bottom: 12px; }
.provider-title h2 { margin: 0; }
.provider-card .muted { color: var(--muted); }
.quota-list { display: grid; gap: 10px; margin: 14px 0; }
.quota-account { border: 1px solid var(--line); border-radius: 12px; padding: 12px; background: #fbfcf9; }
.quota-account-name { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 9px; }
.quota-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.quota-window { border-radius: 9px; padding: 9px 10px; background: #eef3ee; }
.quota-window > span, .quota-window > small { display: block; color: var(--muted); font-size: 11px; }
.quota-window strong { display: block; margin: 3px 0; font-size: 15px; }
.quota-meta { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 4px 12px; margin-top: 8px; color: var(--muted); font-size: 11px; }
.quota-fable, .quota-reset-credits { margin-left: auto; }
.quota-guard { margin-top: 6px; padding-top: 6px; border-top: 1px dashed var(--line); }
.api-spend-heading { margin-bottom: 8px; font-size: 12px; font-weight: 800; color: var(--muted); }
.api-spend-grid { grid-template-columns: minmax(0, 1fr); gap: 4px; }
.api-spend-grid .quota-window { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; padding: 6px 10px; }
.api-spend-grid .quota-window strong { margin: 0; }
.api-spend-details { margin-top: 8px; font-size: 12px; }
.api-spend-details summary { cursor: pointer; font-weight: 700; color: var(--blue); }
.api-spend-list-head { margin-top: 10px; color: var(--muted); font-size: 11px; font-weight: 800; }
.api-spend-list { list-style: none; margin: 4px 0 0; padding: 0; }
.api-spend-list li { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 0 8px; padding: 5px 0; border-top: 1px dashed var(--line); }
.api-spend-name { font-weight: 700; overflow-wrap: anywhere; }
.api-spend-list small { grid-column: 1 / -1; color: var(--muted); font-size: 11px; overflow-wrap: anywhere; }
.guard-form { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; margin-top: 4px; }
.guard-toggle, .guard-threshold { display: inline-flex; align-items: center; gap: 5px; font-size: 12px; color: var(--muted); }
.guard-toggle input[type="checkbox"] { width: auto; margin-top: 0; }
.guard-threshold input { width: 62px; }
.guard-form .muted.tiny { flex-basis: 100%; }
.block-rule { border: 1px solid var(--line); border-radius: 14px; padding: 14px 16px; background: var(--card); }
.block-rule.is-off { background: #f6f7f5; }
.block-rule-form { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px 14px; }
.block-rule-form .wide { grid-column: 1 / -1; }
.block-rule-form textarea { min-height: 64px; width: 100%; }
.block-rule-form input[type="text"] { width: 100%; }
.block-rule-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; margin-top: 10px; }
.block-rule-state { font-weight: 800; }
.block-rule-state.on { color: var(--red); }
.failover-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
.failover-row { position: relative; border: 1px solid var(--line); border-radius: var(--radius-md); background: #f8f9f5; padding: 14px 16px; }
.failover-row.is-on { background: var(--card); border-color: #bcd8c9; box-shadow: inset 4px 0 0 var(--green); }
.failover-row:target { outline: 2px solid var(--focus); outline-offset: 2px; }
.failover-head { display: flex; align-items: center; flex-wrap: wrap; gap: 10px 14px; }
.failover-name { display: flex; align-items: baseline; flex-wrap: wrap; gap: 2px 8px; min-width: 0; flex: 1 1 200px; }
.failover-name strong { font-size: 15px; }
.failover-facts { display: flex; flex-wrap: wrap; gap: 6px; }
.pill { display: inline-flex; align-items: center; gap: 4px; border-radius: 999px; padding: 3px 9px; font-size: 12px; font-weight: 700; background: #e8eee9; color: var(--muted); white-space: nowrap; }
.pill.ok { background: #dff2e8; color: var(--green); }
.pill.low { background: #faecd7; color: var(--amber); }
.pill.out { background: #f8e4e1; color: var(--red); }
.pill.moved { background: #e5edf4; color: var(--blue); }
.switch { display: inline-flex; align-items: center; gap: 8px; margin: 0; padding: 4px 2px; background: none; color: var(--muted); font-size: 12px; font-weight: 800; border-radius: 999px; min-width: 88px; }
.switch:hover { background: none; color: var(--ink); }
.switch:disabled, .switch[aria-disabled="true"] { opacity: .5; }
.failover-hint { position: absolute; z-index: 5; top: calc(100% - 8px); left: 12px; max-width: min(340px, calc(100% - 24px)); margin: 0; padding: 8px 12px; border-radius: var(--radius-md); background: var(--ink); color: white; font-size: 12px; font-weight: 700; line-height: 1.4; box-shadow: 0 6px 18px rgba(22,33,29,.22); }
.failover-hint::before { content: ''; position: absolute; top: -5px; left: 22px; width: 10px; height: 10px; background: var(--ink); transform: rotate(45deg); }
.switch-track { position: relative; flex: none; width: 38px; height: 22px; border-radius: 999px; background: #c9d1c9; transition: background .15s; }
.switch-thumb { position: absolute; top: 3px; left: 3px; width: 16px; height: 16px; border-radius: 50%; background: white; box-shadow: 0 1px 2px rgba(0,0,0,.25); transition: left .15s; }
.switch.is-on { color: var(--green); }
.switch.is-on .switch-track { background: var(--green); }
.switch.is-on .switch-thumb { left: 19px; }
.failover-chain { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 10px; margin-top: 12px; padding-left: 102px; }
.failover-chain-label { font-size: 12px; font-weight: 700; color: var(--muted); }
.chain { list-style: none; display: flex; flex-wrap: wrap; align-items: center; gap: 8px 22px; margin: 0; padding: 0; }
.chain-item { position: relative; display: inline-flex; align-items: center; gap: 6px; border: 1px solid var(--line); background: white; border-radius: 999px; padding: 3px 3px 3px 8px; font-size: 13px; font-weight: 700; cursor: grab; touch-action: none; user-select: none; transition: box-shadow .12s, transform .12s; }
.chain-item:not(:first-child)::before { content: '›'; position: absolute; left: -15px; color: var(--muted); font-weight: 800; pointer-events: none; }
.chain-item:hover { border-color: #b9c6bb; box-shadow: 0 2px 8px rgba(22,33,29,.08); }
.chain-item.is-dragging { cursor: grabbing; transform: scale(1.04); box-shadow: 0 8px 20px rgba(22,33,29,.18); border-color: var(--green); z-index: 2; }
.chain.is-sorting .chain-item:not(.is-dragging) { border-style: dashed; }
.chain.is-saving { opacity: .6; pointer-events: none; }
.chain-grip { color: #a7b2aa; font-size: 11px; letter-spacing: -2px; margin-right: 1px; }
.chain-actions { display: inline-flex; align-items: center; }
.chain-hint { font-weight: 600; color: #8a978f; }
.chain-arrow { color: var(--muted); font-weight: 700; }
.chain-index { display: inline-grid; place-items: center; width: 20px; height: 20px; border-radius: 50%; background: var(--ink); color: white; font-size: 11px; }
.chain-quota { color: var(--muted); font-size: 11px; font-weight: 600; }
.chain-item.is-out { background: #fbf3f2; }
.chain-item.is-out .chain-index { background: var(--red); }
.chain-item.is-out .chain-quota { color: var(--red); }
.chain-btn { margin: 0; padding: 2px 6px; background: none; color: var(--muted); font-size: 13px; line-height: 1.2; border-radius: 999px; cursor: pointer; }
.chain-btn:hover { background: #eef1ec; color: var(--ink); }
.chain-btn:disabled { opacity: .25; background: none; }
.chain-btn.remove:hover { background: #f8e4e1; color: var(--red); }
.chain-empty { font-size: 13px; color: var(--muted); }
.chain-add { display: inline-flex; align-items: center; gap: 6px; }
.chain-add input { width: 210px; margin: 0; padding: 6px 12px; border-radius: 999px; font-size: 13px; }
.chain-add button { padding: 6px 12px; border-radius: 999px; font-size: 12px; }
.failover-group { display: grid; gap: 10px; }
.failover-group-head { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 14px; margin-top: 6px; }
.failover-group-head h3 { margin: 0; font-size: 16px; }
.failover-group-head input[type="search"] { width: 220px; margin: 0 0 0 auto; padding: 7px 12px; border-radius: 999px; font-size: 13px; }
.failover-summary { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 8px; margin-top: 6px; font-size: 12px; color: var(--muted); }
.failover-summary a { font-weight: 700; }
@media (max-width: 720px) {
  .failover-chain { padding-left: 0; }
  .chain-btn { min-height: 30px; min-width: 30px; padding: 4px 8px; }
  .chain-item { padding: 1px 2px 1px 4px; }
  .chain-add input { width: 160px; }
  .failover-group-head input[type="search"] { width: 100%; margin-left: 0; }
}
@media (max-width: 720px) { .block-rule-form { grid-template-columns: minmax(0, 1fr); } }
.provider-tabs { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 14px; border-bottom: 1px solid var(--line); }
.provider-tab { display: inline-flex; align-items: center; gap: 8px; padding: 9px 15px; border: 1px solid var(--line); border-bottom: 0; border-radius: 11px 11px 0 0; margin-bottom: -1px; background: #f3f5f2; color: var(--muted); font-weight: 700; font-size: 14px; text-decoration: none; }
.provider-tab:hover { color: var(--ink); }
.provider-tab.is-current { background: var(--card); color: var(--green); border-color: var(--line); box-shadow: inset 0 2px 0 var(--green); }
.provider-tab-count { min-width: 20px; padding: 1px 7px; border-radius: 999px; background: #e4e9e3; color: var(--muted); font-size: 11px; font-weight: 800; text-align: center; }
.provider-tab.is-current .provider-tab-count { background: var(--green); color: #fff; }
.quota-message { margin: 8px 0 0; color: var(--amber); font-size: 12px; line-height: 1.4; display: flex; align-items: center; gap: 6px; }
.quota-message.error { color: var(--red); background: transparent; border: 0; padding: 0; }
.quota-help { display: inline-flex; align-items: center; justify-content: center; width: 15px; height: 15px; border-radius: 50%; border: 1px solid currentColor; opacity: 0.7; font-size: 10px; line-height: 1; cursor: help; flex: 0 0 auto; }
.quota-help:hover, .quota-help:focus { opacity: 1; outline: none; }
.member-form { display: grid; grid-template-columns: 1fr 1fr auto; gap: 10px; align-items: end; margin-top: 18px; }
.member-form.codex-form { grid-template-columns: 1fr auto; }
.member-form.with-label { grid-template-columns: 1fr 1fr 1fr auto; }
.member-form.codex-form.with-label { grid-template-columns: 1fr 1fr auto; }
.member-form.with-machine { grid-template-columns: 1fr 1fr; }
.member-form.with-machine.with-label { grid-template-columns: 1fr 1fr 1fr; }
.member-form label { margin-bottom: 0; }
.admin-zone { border-top: 1px solid var(--line); padding-top: 28px; margin-top: 12px; }
.admin-heading { margin-bottom: 18px; }
.admin-heading h2 { font-size: 26px; margin-bottom: 6px; }
.setup-actions { display: flex; gap: 10px; flex-wrap: wrap; }
.setup-actions > * { flex: 1; text-align: center; }
.installer-list { display: grid; gap: 14px; }
.installer-panel { border: 1px solid var(--line); border-radius: 14px; padding: 16px; background: #fbfcf9; }
.installer-panel h2 { margin-bottom: 12px; }
.installer-panel details { margin-top: 12px; }
.installer-panel summary { cursor: pointer; color: var(--green); font-weight: 750; }
.installer-panel pre { max-height: 320px; font-size: 12px; }
.run-command { background: #e9efea; border-radius: 10px; padding: 12px 14px; font-family: "SFMono-Regular", Consolas, monospace; word-break: break-all; }
.metrics-heading { display: flex; justify-content: space-between; gap: 16px; align-items: flex-start; flex-wrap: wrap; }
.metrics-filters { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; align-items: end; }
.metrics-filter-heading { grid-column: 1 / -1; margin: 0; }
.metrics-filters label { margin-bottom: 0; }
.metrics-filters .filter-actions { display: flex; gap: 8px; align-items: center; }
.metrics-summary { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.metrics-summary .summary { grid-column: auto; }
.metrics-summary .summary strong { font-size: clamp(22px, 6vw, 30px); overflow-wrap: anywhere; }
.metrics-token-summary { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
.metrics-token-summary .summary { grid-column: auto; }
.metrics-token-summary .summary strong { word-break: break-word; }
.metrics-token-known { display: block; margin-top: 6px; color: var(--muted); font-size: 12px; }
.metrics-chart-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
.metrics-chart { min-width: 0; border: 1px solid var(--line); border-radius: 14px; padding: 14px; background: #fbfcf9; }
.metrics-chart-wide { grid-column: 1 / -1; }
.metrics-chart h3 { margin: 0 0 10px; font-size: 16px; }
.metrics-chart svg { width: 100%; height: auto; display: block; overflow: visible; }
.metrics-chart .metrics-grid-line { stroke: var(--line); stroke-width: 1; opacity: .9; }
.metrics-chart .metrics-axis { fill: var(--muted); font-size: 11px; }
.metrics-chart .metrics-line { fill: none; stroke-width: 2.5; stroke-linecap: round; stroke-linejoin: round; }
.metrics-chart .metrics-line.total, .metrics-chart .metrics-swatch.total { stroke: var(--green); background: var(--green); }
.metrics-chart .metrics-line.success, .metrics-chart .metrics-swatch.success { stroke: var(--blue); background: var(--blue); }
.metrics-chart .metrics-line.error, .metrics-chart .metrics-swatch.error { stroke: var(--red); background: var(--red); }
.metrics-chart .metrics-line.ttfb, .metrics-chart .metrics-swatch.ttfb { stroke: var(--amber); background: var(--amber); }
.metrics-chart .metrics-line.duration, .metrics-chart .metrics-swatch.duration { stroke: var(--ink); background: var(--ink); }
.metrics-chart .metrics-line.input, .metrics-chart .metrics-swatch.input { stroke: var(--blue); background: var(--blue); }
.metrics-chart .metrics-line.cache-create, .metrics-chart .metrics-swatch.cache-create { stroke: var(--amber); background: var(--amber); }
.metrics-chart .metrics-line.cache-read, .metrics-chart .metrics-swatch.cache-read { stroke: var(--green); background: var(--green); }
.metrics-chart .metrics-line.output, .metrics-chart .metrics-swatch.output { stroke: var(--red); background: var(--red); }
.metrics-chart .metrics-line.device-0, .metrics-chart .metrics-swatch.device-0 { stroke: var(--green); background: var(--green); }
.metrics-chart .metrics-line.device-1, .metrics-chart .metrics-swatch.device-1 { stroke: var(--blue); background: var(--blue); }
.metrics-chart .metrics-line.device-2, .metrics-chart .metrics-swatch.device-2 { stroke: var(--amber); background: var(--amber); }
.metrics-chart .metrics-line.device-3, .metrics-chart .metrics-swatch.device-3 { stroke: var(--red); background: var(--red); }
.metrics-chart .metrics-line.device-4, .metrics-chart .metrics-swatch.device-4 { stroke: var(--ink); background: var(--ink); }
.metrics-chart .metrics-line.device-5, .metrics-chart .metrics-swatch.device-5 { stroke: #7b4ea3; background: #7b4ea3; }
.metrics-chart .metrics-line.device-6, .metrics-chart .metrics-swatch.device-6 { stroke: #008b8b; background: #008b8b; }
.metrics-chart .metrics-line.device-7, .metrics-chart .metrics-swatch.device-7 { stroke: #c26d2d; background: #c26d2d; }
.metrics-chart .metrics-point.total { fill: var(--green); }
.metrics-chart .metrics-point.success { fill: var(--blue); }
.metrics-chart .metrics-point.error { fill: var(--red); }
.metrics-chart .metrics-point.ttfb { fill: var(--amber); }
.metrics-chart .metrics-point.duration { fill: var(--ink); }
.metrics-chart .metrics-point.input { fill: var(--blue); }
.metrics-chart .metrics-point.cache-create { fill: var(--amber); }
.metrics-chart .metrics-point.cache-read { fill: var(--green); }
.metrics-chart .metrics-point.output { fill: var(--red); }
.metrics-chart .metrics-point.device-0 { fill: var(--green); }
.metrics-chart .metrics-point.device-1 { fill: var(--blue); }
.metrics-chart .metrics-point.device-2 { fill: var(--amber); }
.metrics-chart .metrics-point.device-3 { fill: var(--red); }
.metrics-chart .metrics-point.device-4 { fill: var(--ink); }
.metrics-chart .metrics-point.device-5 { fill: #7b4ea3; }
.metrics-chart .metrics-point.device-6 { fill: #008b8b; }
.metrics-chart .metrics-point.device-7 { fill: #c26d2d; }
.metrics-chart .metrics-point { stroke: white; stroke-width: 1.5; vector-effect: non-scaling-stroke; cursor: help; }
.metrics-chart .metrics-point:hover, .metrics-chart .metrics-point:focus { stroke: var(--ink); stroke-width: 2.5; }
.metrics-chart .metrics-swatch.device-0, .metrics-chart .metrics-swatch.device-1,
.metrics-chart .metrics-swatch.device-2, .metrics-chart .metrics-swatch.device-3,
.metrics-chart .metrics-swatch.device-4, .metrics-chart .metrics-swatch.device-5,
.metrics-chart .metrics-swatch.device-6, .metrics-chart .metrics-swatch.device-7 {
  height: 0; border-radius: 0; background: transparent; border-top-width: 3px; border-top-style: solid;
}
.metrics-chart .metrics-swatch.device-1 { border-top-style: dashed; }
.metrics-chart .metrics-swatch.device-2 { border-top-style: dotted; }
.metrics-chart .metrics-swatch.device-3 { border-top-style: double; }
.metrics-chart .metrics-swatch.device-4 { border-top-style: dashed; }
.metrics-chart .metrics-swatch.device-5 { border-top-style: dotted; }
.metrics-chart .metrics-swatch.device-6 { border-top-style: dashed; }
.metrics-chart .metrics-swatch.device-7 { border-top-style: double; }
.metrics-chart .metrics-swatch.device-0 { border-top-color: var(--green); }
.metrics-chart .metrics-swatch.device-1 { border-top-color: var(--blue); }
.metrics-chart .metrics-swatch.device-2 { border-top-color: var(--amber); }
.metrics-chart .metrics-swatch.device-3 { border-top-color: var(--red); }
.metrics-chart .metrics-swatch.device-4 { border-top-color: var(--ink); }
.metrics-chart .metrics-swatch.device-5 { border-top-color: #7b4ea3; }
.metrics-chart .metrics-swatch.device-6 { border-top-color: #008b8b; }
.metrics-chart .metrics-swatch.device-7 { border-top-color: #c26d2d; }
.metrics-legend { display: flex; min-width: 0; gap: 12px; flex-wrap: wrap; margin-top: 8px; color: var(--muted); font-size: 12px; }
.metrics-legend-item { display: inline-flex; min-width: 0; max-width: 100%; gap: 6px; align-items: center; flex-wrap: wrap; overflow-wrap: anywhere; }
.metrics-legend-item > span { min-width: 0; max-width: 100%; overflow-wrap: anywhere; }
.metrics-swatch { width: 10px; height: 10px; border-radius: 2px; display: inline-block; }
.metrics-empty { color: var(--muted); padding: 10px 0 0; }
.metrics-table th, .metrics-table td { font-size: 12px; padding: 9px 8px; }
.metrics-table-wrap { overflow-x: auto; }
.metrics-hourly-details > summary, .metrics-comparison-raw > summary { cursor: pointer; color: var(--green); font-weight: 800; padding: 8px 0; }
.metrics-hourly-details[open] > summary, .metrics-comparison-raw[open] > summary { margin-bottom: 8px; }
.metrics-attribution-notice { margin: 0; }
.metrics-attribution-notice p { margin: 0; }
.metrics-dashboard { gap: 18px; }
.docs-api-table code { font-size: 12px; }
.docs-api-table td:nth-child(2) { white-space: nowrap; }
.docs-api-method { font-weight: 800; color: var(--green-dark); }
.docs-base-url { margin-top: 10px; }
.docs-base-url pre { margin: 4px 0 0; }
.metrics-page-hero { position: relative; overflow: hidden; display: flex; justify-content: space-between; align-items: flex-end; gap: 24px; padding: 26px; border: 1px solid #cfd9d1; border-radius: 22px; background: linear-gradient(135deg, #fdfefa 0%, #edf5ef 56%, #e7eff4 100%); box-shadow: var(--shadow-soft); }
.metrics-page-hero::after { content: ''; position: absolute; width: 260px; height: 260px; right: -110px; top: -150px; border-radius: 50%; background: rgba(0,114,178,.09); pointer-events: none; }
.metrics-page-hero > * { position: relative; z-index: 1; min-width: 0; }
.metrics-page-hero h1 { font-size: clamp(30px, 4vw, 46px); }
.metrics-page-hero p { max-width: 760px; margin: 8px 0 0; }
.metrics-eyebrow { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 8px; color: var(--green); font-size: 12px; font-weight: 850; letter-spacing: .08em; text-transform: uppercase; }
.metrics-status-strip { display: flex; align-items: center; gap: 8px 18px; flex-wrap: wrap; padding: 11px 14px; border: 1px solid var(--line); border-radius: 13px; background: rgba(255,255,255,.78); color: var(--muted); font-size: 12px; }
.metrics-status-strip strong { color: var(--ink); }
.metrics-status-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--green); box-shadow: 0 0 0 4px rgba(31,107,79,.1); }
.metrics-status-dot.partial { background: var(--amber); box-shadow: 0 0 0 4px rgba(154,93,22,.1); }
.metrics-token-coverage { margin: 0; padding: 10px 13px; }
.metrics-token-coverage p { margin: 0; }
.metrics-token-coverage p + p { margin-top: 4px; }
.metrics-filter-details { min-width: 0; }
.metrics-filter-details > summary { display: none; }
.metrics-filter-details .metrics-filters { border-radius: 16px; padding: 16px; box-shadow: none; }
.metrics-filters { grid-template-columns: repeat(5, minmax(0, 1fr)) auto; }
.metrics-filters .filter-actions { justify-content: flex-end; }
.metrics-filters .filter-actions > * { min-height: 44px; display: inline-flex; align-items: center; justify-content: center; }
.metrics-kpi-grid { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 12px; }
.metrics-kpi { position: relative; overflow: hidden; min-width: 0; border: 1px solid var(--line); border-radius: 16px; padding: 16px; background: var(--card); box-shadow: 0 8px 22px rgba(22,33,29,.045); }
.metrics-kpi::before { content: ''; position: absolute; inset: 0 auto 0 0; width: 4px; background: var(--kpi-color, var(--green)); }
.metrics-kpi-primary { background: linear-gradient(145deg, #173c31 0%, #235e4b 100%); color: white; border-color: transparent; }
.metrics-kpi-primary .muted, .metrics-kpi-primary small { color: #cfe3da; }
.metrics-kpi > span { display: block; color: var(--muted); font-size: 12px; font-weight: 750; }
.metrics-kpi strong { display: block; margin: 7px 0 4px; font-size: clamp(22px, 2vw, 28px); line-height: 1.1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-variant-numeric: tabular-nums; }
.metrics-kpi small { display: block; color: var(--muted); font-size: 11px; }
.metrics-kpi-input { --kpi-color: #0072b2; }
.metrics-kpi-cache-create { --kpi-color: #e69f00; }
.metrics-kpi-cache-read { --kpi-color: #009e73; }
.metrics-kpi-output { --kpi-color: #cc79a7; }
.metrics-analytics-grid { display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); gap: 16px; align-items: stretch; }
.metrics-chart-panel { min-width: 0; grid-column: span 6; border: 1px solid var(--line); border-radius: 18px; padding: 18px; background: var(--card); box-shadow: var(--shadow-soft); }
.metrics-chart-panel-wide { grid-column: 1 / -1; }
.metrics-chart-panel h2 { margin-bottom: 5px; font-size: 18px; }
.metrics-chart-panel h3 { margin: 0; font-size: 15px; }
.metrics-chart-copy { margin: 0 0 8px; color: var(--muted); font-size: 12px; }
.metrics-chart-heading { display: flex; justify-content: space-between; gap: 12px; align-items: flex-start; flex-wrap: wrap; margin-bottom: 4px; }
.metrics-chart-host { width: 100%; height: clamp(260px, 28vw, 370px); min-height: 260px; }
.metrics-chart-host-compact { height: clamp(240px, 24vw, 320px); min-height: 240px; }
.metrics-chart-host[hidden] { display: none; }
.metrics-chart-panel.metrics-chart-empty .metrics-chart-host { height: 170px; min-height: 170px; }
.metrics-echarts-ready > .metrics-chart-fallback { display: none; }
.metrics-chart-fallback { min-width: 0; }
.metrics-chart-fallback svg { width: 100%; height: auto; display: block; overflow: visible; }
.metrics-chart-fallback summary { cursor: pointer; color: var(--green); font-size: 12px; font-weight: 800; }
.metrics-chart-fallback-list { display: grid; gap: 8px; margin: 14px 0 0; padding: 0; list-style: none; }
.metrics-chart-fallback-list li { display: flex; justify-content: space-between; gap: 12px; padding: 9px 10px; border-radius: 9px; background: #f3f6f2; font-size: 12px; }
.metrics-chart-fallback-list span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.metrics-chart-fallback-list strong { flex: 0 0 auto; }
.metrics-device-section { grid-column: 1 / -1; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
.metrics-device-section > .metrics-section-heading, .metrics-device-section > .metrics-device-notes, .metrics-device-section > .metrics-comparison-raw { grid-column: 1 / -1; }
.metrics-section-heading { display: flex; justify-content: space-between; gap: 16px; align-items: flex-start; flex-wrap: wrap; }
.metrics-section-heading h2 { margin-bottom: 5px; }
.metrics-section-heading p { margin: 0; max-width: 780px; }
.metrics-segmented { display: inline-flex; gap: 3px; padding: 3px; border: 1px solid var(--line); border-radius: 10px; background: #f3f6f2; }
.metrics-segmented button { min-height: 36px; padding: 7px 11px; border-radius: 7px; background: transparent; color: var(--muted); font-size: 12px; }
.metrics-segmented button.active { background: var(--ink); color: white; }
.metrics-device-chips { display: flex; gap: 6px; overflow-x: auto; padding: 8px 0 2px; scrollbar-width: thin; }
.metrics-device-chip { flex: 0 0 auto; max-width: 220px; padding: 5px 9px; border: 1px solid var(--line); border-radius: 999px; background: #f5f7f3; color: var(--muted); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.metrics-device-notes { display: grid; gap: 8px; }
.metrics-device-notes .notice { margin: 0; }
.metrics-table-card { min-width: 0; border: 1px solid var(--line); border-radius: 18px; padding: 18px; background: var(--card); box-shadow: var(--shadow-soft); }
.metrics-table-card > summary { cursor: pointer; color: var(--green); font-weight: 850; }
.metrics-table-card[open] > summary { margin-bottom: 12px; }
.metrics-scroll-hint { display: none; margin: 8px 0; color: var(--muted); font-size: 11px; }
.metrics-table-wrap, .metrics-comparison-table-wrap { overscroll-behavior-inline: contain; -webkit-overflow-scrolling: touch; }
.metrics-privacy-details > summary { cursor: pointer; color: var(--muted); font-size: 12px; font-weight: 750; }
.metrics-privacy-details p { margin: 8px 0 0; }
@media (max-width: 1100px) {
  .metrics-kpi-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}
@media (max-width: 720px) {
  .metrics-page-hero { align-items: flex-start; padding: 20px; }
  .metrics-page-hero, .metrics-section-heading { display: grid; }
  .metrics-page-hero .actions > * { flex: 1; text-align: center; }
  .metrics-chart-panel { grid-column: 1 / -1; padding: 15px; }
  .metrics-device-section { grid-template-columns: 1fr; }
  .metrics-device-section > * { grid-column: 1 / -1; }
}
@media (max-width: 640px) {
  .metrics-dashboard { gap: 14px; }
  .metrics-page-hero { padding: 17px; border-radius: 18px; }
  .metrics-page-hero h1 { font-size: 31px; }
  .metrics-page-hero .actions { display: grid; grid-template-columns: 1fr; width: 100%; }
  .metrics-filter-details > summary { display: block; cursor: pointer; padding: 12px 14px; border: 1px solid var(--line); border-radius: 13px; background: white; color: var(--green); font-weight: 850; }
  .metrics-filter-details[open] > summary { margin-bottom: 8px; }
  .metrics-filter-details .metrics-filters { padding: 13px; }
  .metrics-kpi-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 9px; }
  .metrics-kpi { padding: 13px; border-radius: 14px; }
  .metrics-kpi-primary { grid-column: 1 / -1; }
  .metrics-kpi strong { font-size: 23px; }
  .metrics-chart-host, .metrics-chart-host-compact { height: 240px; min-height: 240px; }
  .metrics-chart-panel { padding: 13px; border-radius: 15px; }
  .metrics-chart-panel h2 { font-size: 16px; }
  .metrics-status-strip { gap: 8px 12px; }
  .metrics-scroll-hint { display: block; }
  .metrics-table-card { padding: 14px; border-radius: 15px; }
}
.account-switch-form { min-width: 190px; }
.account-switch-form[aria-busy="true"] { opacity: .72; }
.account-switch-status { min-height: 1.4em; color: var(--muted); overflow-wrap: anywhere; }
.account-switch-status.success { color: var(--green); }
.account-switch-status.error { color: var(--red); }
.account-selection-details { display: grid; gap: 3px; margin-top: 5px; }
.page-tabs { position: sticky; top: 10px; z-index: 3; display: flex; gap: var(--space-2); flex-wrap: wrap; margin: -8px 0 24px; padding: 6px; border: 1px solid var(--line); border-radius: var(--radius-md); background: rgba(255,255,255,.94); box-shadow: 0 6px 18px rgba(22,33,29,.06); backdrop-filter: blur(8px); }
.page-tabs[hidden] { display: none; }
.page-tabs a { padding: 8px 12px; border-radius: 8px; color: var(--muted); font-size: 13px; font-weight: 750; text-decoration: none; }
.page-tabs a:hover, .page-tabs a[aria-current="page"] { background: var(--ink); color: white; }
.page-tabs a:focus-visible, button:focus-visible, a.button:focus-visible, input:focus-visible, select:focus-visible, textarea:focus-visible { outline: 3px solid var(--focus); outline-offset: 2px; }
.metrics-comparison { min-width: 0; }
.metrics-comparison svg { width: 100%; height: auto; display: block; }
.metrics-comparison-table-wrap { overflow-x: auto; }
.metrics-comparison-table th, .metrics-comparison-table td { font-size: 12px; padding: 9px 8px; }
.metrics-comparison-unknown { color: var(--amber); }
.metrics-comparison-note { margin: 0 0 10px; }
.metrics-comparison h3 { margin: 12px 0 8px; font-size: 15px; }
.conversation-disclosure { margin: 0; }
.conversation-disclosure h2 { margin-bottom: 8px; }
.conversation-disclosure p { margin: 6px 0 0; }
.conversation-subnav { display: inline-flex; width: fit-content; max-width: 100%; gap: 4px; padding: 4px; border: 1px solid var(--line); border-radius: 12px; background: white; }
.conversation-subnav a { min-width: 0; padding: 8px 12px; border-radius: 8px; color: var(--muted); font-size: 13px; font-weight: 800; text-decoration: none; overflow-wrap: anywhere; }
.conversation-subnav a[aria-current="page"], .conversation-subnav a:hover { background: var(--ink); color: white; }
.conversation-layout { display: grid; grid-template-columns: minmax(220px, 260px) minmax(0, 1fr); gap: 22px; align-items: start; }
.conversation-filter-details { position: sticky; top: 72px; min-width: 0; }
.conversation-filter-details > summary { display: none; }
.conversation-rail { display: grid; gap: 14px; min-width: 0; }
.conversation-rail h2 { margin: 0; font-size: 17px; }
.conversation-filter-hint { margin: 0; }
.conversation-rail label { margin: 0; }
.conversation-rail .filter-actions { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
/* Selects apply as soon as they change, so the button is only needed for the
   free-text field; Clear is a way out, not a peer of the primary action. */
.conversation-rail .filter-actions .button.secondary,
.conversation-rail .filter-actions a.button {
  background: none;
  border: 0;
  padding: 0 2px;
  color: var(--muted);
  text-decoration: underline;
  font-weight: 600;
  box-shadow: none;
}
/* Eight equally-weighted fields made a rail taller than the viewport. */
.conversation-rail label { display: grid; gap: 4px; }
.conversation-rail label > span { font-size: 12px; font-weight: 700; color: var(--muted); }
.conversation-rail { gap: 10px; }
.conversation-rows { display: inline-flex; align-items: center; gap: 6px; }
.conversation-rows select { padding: 2px 6px; font-size: 12px; }
/* Compact only where there is a pointer; a touch target keeps its size. */
@media (hover: hover) and (pointer: fine) {
  .conversation-rows select { min-height: 0; }
}
.conversation-rail .filter-actions > * { width: 100%; text-align: center; }
/* The results region while a filter is in flight. Without this the only
   feedback during a ~250 ms round trip was nothing at all: the full navigation
   this replaced at least moved the browser's own progress indicator. */
.conversation-results.is-loading { opacity: 0.55; pointer-events: none; }
/* Same idea for a whole-page navigation: without it a boosted click over a
   ~207 ms link looks like nothing happened, because the browser's own progress
   indicator no longer runs. */
[data-navigating] [data-page-content] { opacity: 0.55; pointer-events: none; }
@media (prefers-reduced-motion: no-preference) {
  [data-page-content] { transition: opacity 120ms ease-out; }
}
.conversation-results.is-loading * { cursor: progress; }
@media (prefers-reduced-motion: no-preference) {
  .conversation-results { transition: opacity 120ms ease-out; }
}
.conversation-results { display: grid; gap: 14px; min-width: 0; }
.conversation-results-head { display: flex; justify-content: space-between; gap: 16px; align-items: flex-start; flex-wrap: wrap; }
.conversation-results-head h1 { margin: 0; }
.conversation-result-summary { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; color: var(--muted); font-size: 13px; }
.conversation-chip-list { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 10px; }
.conversation-filter-chip { display: inline-flex; align-items: center; gap: 5px; max-width: 100%; border: 1px solid var(--line); border-radius: 999px; padding: 5px 9px; background: #eef3ee; color: var(--ink); font-size: 12px; overflow-wrap: anywhere; }
.conversation-filter-chip a { color: inherit; font-weight: 800; text-decoration: none; }
.conversation-list { display: grid; gap: 10px; }
.conversation-card, .conversation-result-row { border: 1px solid var(--line); border-radius: 14px; padding: 16px; background: #fbfcf9; }
.conversation-result-row { min-width: 0; box-shadow: 0 7px 18px rgba(22,33,29,.035); }
.conversation-session-row { border-left: 5px solid var(--green); }
.conversation-card h2, .conversation-result-row h2 { margin: 0; font-size: 17px; }
.conversation-card-head, .conversation-result-head { display: flex; justify-content: space-between; gap: 14px; align-items: flex-start; flex-wrap: wrap; }
.conversation-result-head { align-items: center; }
.conversation-result-actions { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.conversation-meta, .conversation-result-meta { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 6px; color: var(--muted); font-size: 12px; }
.conversation-result-meta { margin-top: 4px; white-space: normal; }
.conversation-result-meta span { overflow-wrap: anywhere; }
.conversation-snippets, .conversation-result-snippets { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; margin-top: 12px; }
.conversation-snippet, .conversation-result-snippet { min-width: 0; border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; background: white; }
.conversation-snippet strong, .conversation-result-snippet strong { display: block; margin-bottom: 6px; font-size: 12px; color: var(--muted); }
.conversation-result-snippet p { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; margin: 0; min-height: 2.7em; white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.35; font-size: 13px; }
.conversation-prompt-meta { display: flex; gap: 6px 10px; flex-wrap: wrap; margin-top: 8px; color: var(--muted); font-size: 11px; overflow-wrap: anywhere; }
.conversation-prompt-meta span { min-width: 0; overflow-wrap: anywhere; }
.conversation-snippet pre, .conversation-text pre { margin: 0; max-height: 260px; font-size: 12px; }
.conversation-text pre { max-height: none; white-space: pre-wrap; overflow-wrap: anywhere; word-break: break-word; }
.conversation-pagination { display: flex; justify-content: space-between; gap: 10px; align-items: center; flex-wrap: wrap; }
.conversation-pagination form { margin: 0; }
.conversation-filters { display: grid; gap: 12px; align-items: end; }
.conversation-filters label { margin: 0; }
.conversation-state { flex: 0 0 auto; white-space: nowrap; }
.conversation-queue-dropped { margin: 0; }
.conversation-legacy-notice { display: flex; align-items: center; justify-content: space-between; gap: 14px; padding: 12px 14px; }
.conversation-legacy-notice > div { min-width: 0; }
.conversation-legacy-notice p { margin: 3px 0 0; }
.conversation-legacy-notice .button { flex: 0 0 auto; }
.conversation-turns-pointer { margin-top: 12px; border-color: var(--green); background: var(--card); }
.conversation-detail-shell { width: min(100%, 900px); margin: 0 auto; }
.conversation-detail-meta { display: flex; gap: 8px 14px; flex-wrap: wrap; color: var(--muted); font-size: 13px; }
.conversation-detail-meta span { min-width: 0; overflow-wrap: anywhere; }
.conversation-detail-shell .topbar > * { min-width: 0; }
.conversation-detail-shell .conversation-text { max-width: 900px; }
.conversation-session-detail-shell { width: min(100%, 980px); margin: 0 auto; }
.conversation-session-summary { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
.conversation-session-summary .summary { grid-column: auto; }
.conversation-session-summary .summary strong { font-size: 20px; overflow-wrap: anywhere; }
.conversation-round-state-counts { display: flex; flex-wrap: wrap; gap: 6px 12px; margin-top: 10px; color: var(--muted); }
.conversation-round-state-counts span { white-space: nowrap; }
.conversation-round-empty { border-style: dashed; background: #fbfcf9; }
.conversation-round-empty h2 { margin-bottom: 8px; }
.conversation-timeline { display: grid; gap: 16px; min-width: 0; }
.conversation-timeline-turn { min-width: 0; border: 1px solid var(--line); border-radius: 16px; padding: 16px; background: #fbfcf9; box-shadow: var(--shadow-soft); }
.conversation-timeline-turn-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; margin-bottom: 14px; }
.conversation-timeline-turn-head h2 { margin: 0; font-size: 16px; }
.conversation-turn-messages { display: grid; gap: 12px; min-width: 0; }
.conversation-message { width: min(92%, 820px); min-width: 0; border-radius: 14px; padding: 13px 15px; overflow-wrap: anywhere; }
.conversation-message-user { margin-left: auto; background: #e8f2ec; border: 1px solid #cadfd2; }
.conversation-message-assistant { margin-right: auto; background: white; border: 1px solid var(--line); }
.conversation-message h3 { margin: 0 0 8px; font-size: 13px; color: var(--muted); }
.conversation-message pre { margin: 0; padding: 13px; max-width: 100%; color: var(--ink); background: rgba(255,255,255,.78); border: 1px solid rgba(22,33,29,.1); white-space: pre-wrap; overflow-wrap: anywhere; word-break: break-word; }
.conversation-message .conversation-prompt-disclaimer { margin: 0 0 8px; }
.conversation-session-state-note { margin: 8px 0 0; }
/* Wide data tables become cards on a phone.

   These tables are 6-9 columns wide,
   so on a 390px screen the only previous option was dragging a 1000px table
   sideways. Each cell instead becomes a labelled row; the label text is stamped
   from the (already translated) header by app.js, so it follows the language
   switch instead of being frozen at render time. Without scripting the table
   keeps its original scrolling layout, which still works. */
@media (max-width: 720px) {
  .table-wrap table:has(td[data-label]), .metrics-table:has(td[data-label]) {
    min-width: 0;
    display: block;
    table-layout: auto;
  }
  .table-wrap table:has(td[data-label]) thead, .metrics-table:has(td[data-label]) thead {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  .table-wrap table:has(td[data-label]) tbody, .metrics-table:has(td[data-label]) tbody { display: block; }
  .table-wrap table:has(td[data-label]) tr, .metrics-table:has(td[data-label]) tr {
    display: block;
    border: 1px solid var(--line);
    border-radius: var(--radius-md);
    background: white;
    padding: 4px 14px;
    margin-bottom: 12px;
  }
  .table-wrap table:has(td[data-label]) td, .metrics-table:has(td[data-label]) td {
    display: grid;
    grid-template-columns: minmax(0, 40%) minmax(0, 1fr);
    gap: 12px;
    align-items: baseline;
    padding: 9px 0;
    border: 0;
    border-bottom: 1px solid var(--line);
    width: auto;
    min-width: 0;
    white-space: normal;
    overflow-wrap: anywhere;
  }
  .table-wrap table:has(td[data-label]) tr td:last-child, .metrics-table:has(td[data-label]) tr td:last-child { border-bottom: 0; }
  /* Only label a cell once app.js has supplied one, so a scripting-off page
     never shows an empty label column. */
  .table-wrap table:has(td[data-label]) td[data-label]::before, .metrics-table:has(td[data-label]) td[data-label]::before {
    content: attr(data-label);
    font-weight: 700;
    color: var(--muted);
    font-size: 12px;
  }
  .table-wrap table:has(td[data-label]) td:not([data-label]), .metrics-table:has(td[data-label]) td:not([data-label]) {
    display: block;
  }
  /* A cell holding its own multi-column widget cannot survive being squeezed
     into 60% of a 390px card: the usage-quota cell rendered one character per
     line. Any cell with nested structure spans the card, not just the last. */
  .table-wrap table:has(td[data-label]) td:has(.quota-grid, .quota-window, form),
  .metrics-table:has(td[data-label]) td:has(.quota-grid, form) { display: block; }
  .table-wrap table:has(td[data-label]) td:has(.quota-grid, .quota-window, form)::before,
  .metrics-table:has(td[data-label]) td:has(.quota-grid, form)::before {
    display: block;
    margin-bottom: 6px;
  }
  /* The last cell holds the row's controls — a select, buttons, sometimes a
     whole form. At 60% of a 390px screen those get clipped, so it spans the
     card and its controls are held inside it. */
  .table-wrap table:has(td[data-label]) td:last-child, .metrics-table:has(td[data-label]) td:last-child { display: block; }
  .table-wrap table:has(td[data-label]) td:last-child::before, .metrics-table:has(td[data-label]) td:last-child::before {
    display: block;
    margin-bottom: 6px;
  }
  .table-wrap table:has(td[data-label]) td input, .table-wrap table:has(td[data-label]) td select, .table-wrap table:has(td[data-label]) td .button,
  .table-wrap table:has(td[data-label]) td button, .table-wrap table:has(td[data-label]) td form {
    min-width: 0;
    max-width: 100%;
    box-sizing: border-box;
  }
  .table-wrap table:has(td[data-label]) td:last-child input, .table-wrap table:has(td[data-label]) td:last-child select,
  .table-wrap table:has(td[data-label]) td:last-child button, .table-wrap table:has(td[data-label]) td:last-child .button {
    width: 100%;
  }
  .table-wrap table:has(td[data-label]) td.empty, .metrics-table:has(td[data-label]) td.empty { display: block; text-align: left; }
  /* Cards manage their own width, so the horizontal scroller is dead weight. */
  .table-wrap:has(td[data-label]) { overflow-x: visible; }
}

/* Desktop needs this too: the bar is ~49px there and still covers a section
   heading scrolled to by an anchor or by paging. */
:root { --sticky-nav-desktop: 70px; }
h1, h2, h3, [id], [tabindex], input, select, textarea, button, a.button, summary, label,
.conversation-results, [data-page-content] { scroll-margin-top: var(--sticky-nav-desktop); }

/* The sticky tab bar wraps to two lines on a phone (~110px) and then covers
   whatever you scroll to — measured, it hid the Model select and the Apply
   button on /metrics. Anything scrolled to keeps clear of it. */
@media (max-width: 800px) {
  /* The bar sticks at top: 10px and wraps to ~110px, so it occupies up to
     120px; the rest is breathing room rather than a flush fit. */
  :root { --sticky-nav: 132px; }
  /* On the elements themselves rather than their containers: the control that
     gets scrolled to is the one that must clear the bar, and enumerating
     containers missed the rows-per-page select sitting with the result count. */
  input, select, textarea, button, a.button, summary, label,
  h1, h2, h3, [id], [tabindex], .conversation-results, [data-page-content] {
    scroll-margin-top: var(--sticky-nav);
  }
}

@media (max-width: 800px) {
  .summary, .split { grid-column: span 12; }
  .topbar { align-items: flex-start; flex-wrap: wrap; }
  button, .button, input, select { min-height: 44px; }
  /* <summary> is a real control on touch; it was left at ~19px. */
  summary { min-height: 44px; display: flex; align-items: center; }
  /* Named explicitly because specificity, not cascade order, is the problem:
     a 0,1,1 rule outside this query beats the 0,0,1 rule inside it. */
  .metrics-segmented button, .metrics-segmented .button { min-height: 44px; }
  .page-tabs a, .language-switch button { min-height: 44px; display: inline-flex; align-items: center; }
  .table-wrap { overflow-x: auto; }
  .zone-heading { display: grid; }
  .identity-chip { white-space: normal; }
  .provider-grid, .member-form, .member-form.codex-form,
  .member-form.with-label, .member-form.codex-form.with-label,
  .member-form.with-machine, .member-form.with-machine.with-label,
  .merge-form, .metrics-filters, .metrics-chart-grid, .metrics-token-summary,
  .conversation-snippets, .conversation-result-snippets { grid-template-columns: 1fr; }
  .conversation-filters { grid-template-columns: 1fr; }
  .conversation-layout { grid-template-columns: 1fr; }
  .conversation-filter-details > summary { display: block; cursor: pointer; padding: 12px 14px; border: 1px solid var(--line); border-radius: var(--radius-md); background: white; color: var(--green); font-weight: 800; }
  .conversation-filter-details[open] > summary { margin-bottom: 10px; }
  .conversation-filter-details { position: static; }
  .conversation-results-head { display: grid; }
  .conversation-result-actions { justify-content: flex-start; }
  .conversation-subnav { display: grid; width: 100%; grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .conversation-subnav a { text-align: center; }
  .conversation-legacy-notice { align-items: stretch; flex-direction: column; }
  .conversation-legacy-notice .button { width: 100%; text-align: center; }
  .conversation-session-summary { grid-template-columns: 1fr; }
  .conversation-message { width: 100%; }
  .conversation-timeline-turn { padding: 12px; }
  .metrics-chart-wide { grid-column: auto; }
}
`;

// Open mode has no login at all. Say so on every page instead of letting the console
// look like something is guarding it.
const openBanner = '<div class="notice error open-banner" role="status" data-i18n="open-banner">No authentication: anyone who can reach this console can issue and revoke credentials.</div>';

function layout(title, content, {
  openMode = false,
  activeTab = null,
  metricsAsset = null,
  completedDraft = null,
} = {}) {
  const metricsScript = metricsAsset?.url && metricsAsset?.integrity
    ? `<script src="${escapeHtml(metricsAsset.url)}" integrity="${escapeHtml(metricsAsset.integrity)}" crossorigin="anonymous" defer></script>`
    : '';
  return `<!doctype html>
<html lang="en" data-language-pending${completedDraft ? ` data-completed-draft="${escapeHtml(completedDraft)}"` : ''}>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex,nofollow">
  <title>${escapeHtml(title)} · Credential Console</title>
  <style>${styles}</style>
  <noscript><style>html[data-language-pending] body { visibility: visible; animation: none; }</style></noscript>
  <script src="${escapeHtml(APP_ASSET_URL)}" defer></script>
  ${metricsScript}
</head>
<body>
  <main class="shell">
    <header class="topbar">
      <div class="brand"><div class="mark">N</div><div><strong>Credential Console</strong><div class="muted tiny" data-i18n="brand-tagline">Private account and device control plane</div></div></div>
      <div class="topbar-actions">
        <div class="language-switch" aria-label="Language">
          <button type="button" data-language="en" aria-pressed="true">EN</button>
          <button type="button" data-language="zh" aria-pressed="false">中文</button>
        </div>
      </div>
    </header>
    ${activeTab ? `<nav class="page-tabs" aria-label="Primary navigation">
      <a href="/" data-i18n="tab-overview"${activeTab === 'overview' ? ' aria-current="page"' : ''} data-tab="overview">Overview</a>
      <a href="/metrics" data-i18n="tab-metrics"${activeTab === 'metrics' ? ' aria-current="page"' : ''} data-tab="metrics">Usage &amp; metrics</a>
      <a href="/conversations" data-i18n="tab-conversations"${activeTab === 'conversations' ? ' aria-current="page"' : ''} data-tab="conversations">Conversations</a>
      <a href="/docs" data-i18n="tab-docs"${activeTab === 'docs' ? ' aria-current="page"' : ''} data-tab="docs">Docs &amp; API</a>
      <a href="/admin" data-i18n="tab-admin"${activeTab === 'admin' ? ' aria-current="page"' : ''} data-tab="admin">Administration</a>
      <a href="/guests" data-i18n="tab-guests"${activeTab === 'guests' ? ' aria-current="page"' : ''} data-tab="guests">Guest keys</a>
    </nav>` : ''}
    <div data-page-content data-active-tab="${escapeHtml(activeTab ?? '')}">${PAGE_CONTENT_START}${openMode ? openBanner : ''}
    ${content}${PAGE_CONTENT_END}</div>
  </main>
</body>
</html>`;
}

function statusBadge(status) {
  return `<span class="badge ${escapeHtml(status)}" data-i18n="status-${escapeHtml(status.replaceAll('_', '-'))}">${escapeHtml(status.replaceAll('_', ' '))}</span>`;
}

function instantMs(value) {
  if (value === null || value === undefined || value === '') return NaN;
  if (typeof value === 'number') return value;
  if (value instanceof Date) return value.getTime();
  return Date.parse(String(value));
}

/** The instant without milliseconds: these attributes repeat down long tables. */
function isoInstant(ms) {
  return new Date(ms).toISOString().replace('.000Z', 'Z');
}

/** "2026-11-11 06:40 UTC": the reading a page carries before its script runs. */
function utcText(ms, { date = false, seconds = false, zone = true } = {}) {
  const iso = new Date(ms).toISOString();
  if (date) return iso.slice(0, 10);
  return `${iso.slice(0, seconds ? 19 : 16).replace('T', ' ')}${zone ? ' UTC' : ''}`;
}

/**
 * A moment in time, shown in the time zone the reader picked in the header.
 *
 * The server writes the UTC reading and the instant; the client script rewrites
 * the text in the chosen zone (the browser's own by default). Formatting here
 * with toLocaleString used the server's zone instead — UTC on one host, UTC+8 on
 * another — and never said which. `bare` leaves the zone off, for a column whose
 * header already names it.
 */
function timeHtml(value, { date = false, seconds = false, bare = false } = {}) {
  const ms = instantMs(value);
  if (!Number.isFinite(ms) || !Number.isFinite(new Date(ms).getTime())) {
    return value ? escapeHtml(String(value)) : '—';
  }
  const flags = `${date ? ' data-time-date' : ''}${seconds ? ' data-time-seconds' : ''}${bare ? ' data-time-bare' : ''}`;
  return `<time datetime="${isoInstant(ms)}"${flags}>${escapeHtml(utcText(ms, { date, seconds, zone: !bare }))}</time>`;
}

const UNTIL_PHRASES = Object.freeze({
  resets: ['resets in', 'reset due'],
  returns: ['returns in', 'return due'],
  until: ['lifts in', 'lifted'],
  expires: ['expires in', 'expired'],
});

/**
 * How long until something happens — a quota reset, an expiry — first, and the
 * moment itself second. A bare reset time made every reader work out the zone
 * and then the gap; the client keeps the countdown current without a reload.
 */
function untilHtml(value, kind, { nowMs = Date.now() } = {}) {
  const ms = instantMs(value);
  if (!Number.isFinite(ms) || !Number.isFinite(new Date(ms).getTime())) {
    return value ? escapeHtml(String(value)) : '—';
  }
  const [ahead, passed] = UNTIL_PHRASES[kind] ?? UNTIL_PHRASES.resets;
  const left = ms - nowMs;
  const text = left > 0 ? `${ahead} ${compactDuration(left)}` : `${passed} ${compactDuration(left)} ago`;
  return `<span class="until${left > 0 ? '' : ' passed'}" data-until="${escapeHtml(kind)}" data-until-at="${isoInstant(ms)}"><span class="until-left">${escapeHtml(text)}</span> <span class="until-at">${timeHtml(ms)}</span></span>`;
}

function compactDuration(milliseconds) {
  const totalMinutes = Math.max(1, Math.round(Math.abs(milliseconds) / 60_000));
  if (totalMinutes >= 24 * 60) {
    const days = Math.floor(totalMinutes / (24 * 60));
    const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
    return hours ? `${days}d ${hours}h` : `${days}d`;
  }
  if (totalMinutes >= 60) {
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    return minutes ? `${hours}h ${minutes}m` : `${hours}h`;
  }
  return `${totalMinutes}m`;
}

const CREDENTIAL_ALERT_LABEL_KEYS = Object.freeze({
  current_invalid: 'credential-alert-current-invalid',
  current_unavailable: 'credential-alert-current-unavailable',
  access_expired: 'credential-alert-access-expired',
  access_expires_24h: 'credential-alert-access-expires-24h',
  access_expires_3d: 'credential-alert-access-expires-3d',
  access_expires_7d: 'credential-alert-access-expires-7d',
  credential_unavailable: 'credential-alert-credential-unavailable',
  health_missing: 'credential-alert-health-missing',
  health_invalid: 'credential-alert-health-invalid',
  health_unavailable: 'credential-alert-health-unavailable',
  health_stale: 'credential-alert-health-stale',
  refresh_failed: 'credential-alert-refresh-failed',
  refresh_quarantined: 'credential-alert-refresh-quarantined',
  refresh_stuck: 'credential-alert-refresh-stuck',
  refreshing: 'credential-alert-refreshing',
  persist: 'credential-alert-persist',
  persist_failed: 'credential-alert-persist-failed',
  publish: 'credential-alert-publish',
  publish_failed: 'credential-alert-publish-failed',
  read_failed: 'credential-alert-read-failed',
  unreadable: 'credential-alert-unreadable',
  unhandled: 'credential-alert-unhandled',
  operation_blocked: 'credential-alert-operation-blocked',
  configuration_invalid: 'credential-alert-configuration-invalid',
  quarantine: 'credential-alert-quarantine',
  provider_rejected: 'credential-alert-provider-rejected',
  timeout: 'credential-alert-timeout',
  pre_mint_rejected: 'credential-alert-pre-mint-rejected',
  account_unhealthy: 'credential-alert-account-unhealthy',
  login_required: 'credential-alert-login-required',
  pending: 'credential-alert-pending',
});

function credentialAlertLabelKey(code) {
  return CREDENTIAL_ALERT_LABEL_KEYS[code] ?? 'credential-alert-refresh-failed';
}

function credentialAlertBadge(alert) {
  const severity = ['critical', 'warning', 'neutral', 'ok'].includes(alert?.severity)
    ? alert.severity
    : 'neutral';
  return `<span class="badge alert-${severity}" data-i18n="credential-severity-${severity}">${escapeHtml(severity[0].toUpperCase() + severity.slice(1))}</span>`;
}

function expiryView(alert) {
  if (!alert || alert.expiresInMs === null || alert.expiresInMs === undefined) {
    return '<span class="muted" data-i18n="expires-unknown">Not available</span>';
  }
  const expired = alert.expiresInMs <= 0;
  const expiresAtMs = instantMs(alert.expiresAt);
  if (Number.isFinite(expiresAtMs)) {
    // Counted from the moment the alert was read, so the page and the alert agree.
    return `<div class="relative-expiry${expired ? ' expired' : ''}">${untilHtml(expiresAtMs, 'expires', { nowMs: expiresAtMs - alert.expiresInMs })}</div>`;
  }
  return `<div class="relative-expiry${expired ? ' expired' : ''}">
    <span data-i18n="${expired ? 'expires-ago' : 'expires-in'}">${expired ? 'Expired' : 'Expires in'}</span>
    <strong>${escapeHtml(compactDuration(alert.expiresInMs))}</strong>
  </div>`;
}

function credentialCheckText(value, i18nKey) {
  return `<div><span data-i18n="${i18nKey}">${i18nKey === 'last-successful-check' ? 'Last successful credential check' : 'Last rotation'}</span>: <span>${timeHtml(value)}</span></div>`;
}

function credentialAlertSummaryView(accounts, alerts) {
  if (!accounts.length || (!alerts?.criticalCount && !alerts?.warningCount)) return '';
  const summary = alerts?.summary ?? [];
  const stateClass = alerts?.criticalCount ? ' has-critical' : alerts?.warningCount ? ' has-warning' : '';
  const liveRole = alerts?.criticalCount ? 'alert' : 'status';
  const liveMode = alerts?.criticalCount ? 'assertive' : 'polite';
  const items = summary.map((alert) => {
    const provider = providerLabel(alert.provider);
    return `<li class="credential-alert-item">
      <div><strong>${escapeHtml(alert.alias || provider)}</strong><div class="muted tiny">${escapeHtml(provider)}</div>
        <div class="credential-alert-label" data-i18n="${credentialAlertLabelKey(alert.code)}">Credential status needs attention.</div>
      </div>${credentialAlertBadge(alert)}
    </li>`;
  }).join('');
  let body;
  if (items) {
    body = `<ul class="credential-alert-list">${items}</ul>${alerts.summaryTruncated
      ? '<p class="muted tiny credential-alert-more" data-i18n="credential-alert-more">More credential alerts are listed in the account table.</p>'
      : ''}`;
  }
  return `<section class="card credential-alert-summary${stateClass}" role="${liveRole}" aria-live="${liveMode}" aria-labelledby="credential-alert-heading">
    <div class="credential-alert-heading"><div><h2 id="credential-alert-heading" data-i18n="credential-health-heading">Credential health</h2>
      <p class="muted tiny" data-i18n="credential-health-intro">Live credential status from safe public metadata.</p></div>
      <div class="credential-alert-counts" aria-label="Credential alert counts">
        ${alerts.criticalCount ? `<span class="badge alert-critical"><strong>${alerts.criticalCount}</strong> <span data-i18n="credential-critical-label">critical</span></span>` : ''}
        ${alerts.warningCount ? `<span class="badge alert-warning"><strong>${alerts.warningCount}</strong> <span data-i18n="credential-warning-label">warning</span></span>` : ''}
      </div>
    </div>${body}
  </section>`;
}

/**
 * Gemini's allowance is per model rather than per account, so the card lists
 * the models the subscription reports, each with what is left and when it
 * refills — the same two facts the Claude and Codex windows give.
 */
/**
 * Readings that agree are one pool. Google lists every model and effort level
 * with its own fraction and reset, but on a Pro account all the Gemini models
 * move together and so do the Claude ones; 27 rows of the same number hide that
 * there are two allowances. Grouping by the reading rather than by name keeps
 * the card honest if Google ever does split a pool.
 */
export function geminiQuotaPools(windows) {
  const pools = new Map();
  for (const window of windows ?? []) {
    const model = String(window?.model ?? '');
    if (!model) continue;
    const family = /claude/i.test(model) ? 'claude' : 'gemini';
    const key = `${family}|${window.remaining_percent}|${window.resets_at ?? ''}`;
    if (!pools.has(key)) {
      pools.set(key, { family, remaining_percent: window.remaining_percent, resets_at: window.resets_at ?? null, models: [] });
    }
    pools.get(key).models.push(model);
  }
  return [...pools.values()]
    .map((pool) => ({ ...pool, models: pool.models.sort() }))
    .sort((a, b) => (a.family === b.family
      ? a.remaining_percent - b.remaining_percent
      : a.family === 'gemini' ? -1 : 1));
}

/** `gemini-4-neon-low`, `-high` ... as `gemini-4-neon (low / high ...)`. */
function geminiModelFamilies(models) {
  const families = new Map();
  for (const model of models) {
    const tier = /^(.*?)-((?:tiered-)?(?:low|medium|high|xhigh))$/.exec(model);
    const base = tier ? tier[1] : model;
    if (!families.has(base)) families.set(base, []);
    if (tier) families.get(base).push(tier[2]);
  }
  const rank = (tier) => ['low', 'medium', 'high', 'xhigh'].indexOf(tier.replace('tiered-', '')) + (tier.startsWith('tiered-') ? 10 : 0);
  return [...families].map(([base, tiers]) => (tiers.length
    ? `${base} (${tiers.sort((a, b) => rank(a) - rank(b)).join(' / ')})`
    : base));
}

function geminiPoolView(pool, blocked) {
  const open = pool.models.filter((model) => !blocked.has(model));
  const shut = pool.models.filter((model) => blocked.has(model));
  // Untouched, Google answers "full, resets five hours from now" on every read:
  // the window only starts with the first turn, so a countdown here would run
  // down on the page while nothing is actually ticking.
  const notStarted = Number(pool.remaining_percent) >= 100;
  return `<div class="quota-window quota-pool">
    <span><span data-i18n="${pool.family === 'claude' ? 'gemini-pool-claude' : 'gemini-pool-gemini'}">${pool.family === 'claude' ? 'Claude models, shared' : 'Gemini models, shared'}</span> · <span data-i18n="gemini-pool-window">5-hour window</span></span>
    <strong><span data-i18n="usage-remaining">Remaining</span> ${escapeHtml(pool.remaining_percent)}%</strong>
    <small>${notStarted
      ? '<span data-i18n="gemini-pool-not-started">Not started: the 5 hours begin with the first turn</span>'
      : pool.resets_at ? untilHtml(pool.resets_at, 'resets') : '<span data-i18n="usage-resets">Resets</span> —'}</small>
    <details class="quota-pool-models"><summary>${escapeHtml(open.length)} <span data-i18n="gemini-pool-open">open</span>${shut.length ? ` · ${escapeHtml(shut.length)} <span data-i18n="gemini-pool-blocked">blocked by gateway rules</span>` : ''}</summary>
      ${open.length ? `<div>${geminiModelFamilies(open).map((name) => escapeHtml(name)).join('<br>')}</div>` : ''}
      ${shut.length ? `<div class="quota-pool-blocked">${geminiModelFamilies(shut).map((name) => `<s>${escapeHtml(name)}</s>`).join('<br>')}</div>` : ''}
    </details>
  </div>`;
}

function geminiUsageView(account, { showAccount = false } = {}) {
  const usage = account.usage;
  const windows = (usage?.windows ?? []).filter((entry) => entry.kind === 'model');
  const updatedAt = usage?.observed_at ?? usage?.fetched_at ?? usage?.attempted_at;
  const plan = usage?.plan_type ?? account.gemini?.plan ?? null;
  const blocked = new Set(account.gemini_blocked_models ?? []);
  const pools = geminiQuotaPools(windows);
  // Its rules travel with the card rather than in the shared stylesheet, which
  // every page carries: Singapore's 30-day metrics page sits a few dozen bytes
  // under its 512 KiB ceiling (see the explainer video).
  return `${pools.length ? `<style>
.quota-pool-models { margin-top: 4px; color: var(--muted); font-size: 11px; }
.quota-pool-models summary { cursor: pointer; }
.quota-pool-blocked { margin-top: 3px; opacity: .7; }
@media (max-width: 720px) { .quota-grid:has(> .quota-pool) { grid-template-columns: minmax(0, 1fr); } }
</style>` : ''}<div class="quota-account">
    ${showAccount || plan ? `<div class="quota-account-name">${showAccount ? `<strong>${escapeHtml(account.alias)}</strong>` : ''}${plan ? `<span class="badge stored">${escapeHtml(plan)}</span>` : ''}</div>` : ''}
    ${pools.length ? `<div class="quota-grid">${pools.map((pool) => geminiPoolView(pool, blocked)).join('')}</div>` : ''}
    ${pools.length ? '<div class="quota-meta"><span data-i18n="gemini-pool-weekly">Google also applies a weekly cap it does not report here; once reached, the 5-hour refills stop until the week rolls over.</span></div>' : ''}
    ${usageMessage(usage)}
    ${updatedAt ? `<div class="quota-meta"><span><span data-i18n="usage-updated">Updated</span> ${timeHtml(updatedAt)}</span></div>` : ''}
  </div>`;
}

function quotaWindowView(usage, kind, label, i18n) {
  const window = usage?.windows?.find((entry) => entry.kind === kind);
  if (!window) {
    return `<div class="quota-window">
      <span data-i18n="${i18n}">${label}</span>
      <strong>—</strong>
      <small data-i18n="usage-not-reported">Not reported by provider</small>
    </div>`;
  }
  return `<div class="quota-window">
    <span data-i18n="${i18n}">${label}</span>
    <strong><span data-i18n="usage-remaining">Remaining</span> ${escapeHtml(window.remaining_percent)}%</strong>
    <small>${window.resets_at ? untilHtml(window.resets_at, 'resets') : '<span data-i18n="usage-resets">Resets</span> —'}</small>
  </div>`;
}

/**
 * Only a reading the provider refuses to give is an error. A row that has simply
 * never been authorized is the expected state of an account someone just added,
 * and rendering that in red reads as a fault the operator has to chase.
 */
const QUOTA_MESSAGES = {
  reauthorization_required: '<div class="quota-message" data-i18n="usage-reauthorize">Reauthorize this Claude account once to enable quota reporting.</div>',
  authorization_required: '<div class="quota-message" data-i18n="usage-authorize-first">Authorize this account to enable quota reporting.</div>',
  stale: '<div class="quota-message" data-i18n="usage-stale">Showing the last successful reading; the latest refresh failed.</div>',
  unavailable: '<div class="quota-message error" data-i18n="usage-unavailable">Usage is temporarily unavailable.</div>',
  pending: '<div class="quota-message" data-i18n="usage-loading">Waiting for the first hourly usage refresh.</div>',
};

/**
 * The concrete cause behind a usage state, phrased for a hover tooltip. Keyed off
 * the fine-grained `last_error` the fetcher records, not just the coarse status,
 * so an enterprise plan that simply does not report usage never reads as a
 * transient outage. Bilingual because the native `title` attribute is not run
 * through the client-side i18n text swap.
 */
function usageStatusTip(usage) {
  const code = String(usage?.last_error ?? usage?.status ?? '');
  switch (code) {
    case 'reauthorization_required':
      return '缺少 user:profile 权限（claude setup-token 生成的长期 token 不含该 scope），因此读不到额度；账号本身可正常使用。要显示额度，需账号拥有者通过控制台重新授权一次。 | Missing the user:profile scope (long-lived setup-token credentials omit it), so usage cannot be read; the account still works for inference. The owner must re-authorize once via the console to enable quota.';
    case 'authorization_required':
      return '该账号尚未完成授权，暂时无法读取额度。 | The account has not finished authorizing yet, so usage cannot be read.';
    case 'usage_not_reported':
      return '该订阅（企业 / 商业版）不提供消费级用量数据，属正常现象，账号可正常使用。 | This subscription (enterprise / business) does not report consumer usage windows. This is expected; the account works normally.';
    case 'authentication_failed':
      return '上游拒绝了该凭据（例如账号所属组织已禁用 OAuth，或 token 已被吊销）。该账号可能已不可用，请联系账号拥有者检查其组织的 OAuth / API 设置。 | The provider refused the credential (e.g. the account\'s organization has disabled OAuth, or the token was revoked). The account may be unusable — ask the owner to check their organization\'s OAuth / API policy.';
    case 'credential_unavailable':
      return '没有可用于查询额度的已发布凭据。 | No published credential is available to query usage with.';
    case 'account_suspended':
      return 'Google 以违反服务条款为由停用了这个账号的 Antigravity 访问（403）。控制台这边无法修复，只能由账号拥有者向 Google 申诉。 | Google has disabled Antigravity for this account for a terms-of-service violation (403). Nothing on this side fixes it; only the owner can appeal to Google.';
    default:
      if (code.startsWith('upstream_')) {
        const http = code.replace('upstream_', 'HTTP ');
        return `用量服务返回错误（${http}），通常是临时的，稍后会自动重试。 | The usage service returned ${http}; usually transient and retried automatically.`;
      }
      return '暂时无法取得用量，通常是临时的，稍后会自动重试。 | Usage is temporarily unavailable; usually transient and retried automatically.';
  }
}

/**
 * Surface a compact status with the detail behind a hover tooltip: the panel
 * stays scannable ("Unavailable") while the specific, per-account cause is one
 * mouseover away.
 */
function usageMessage(usage) {
  const status = usage ? usage.status : 'pending';
  if (status === 'available') return '';
  if (status === 'pending') return QUOTA_MESSAGES.pending;
  // Compact, non-alarming label plus a "?" whose tooltip carries the specific,
  // per-account cause. Deliberately NOT "Unavailable": the account itself is
  // usually fine — it is only the quota reading that cannot be shown, and each
  // reason differs, so the detail lives one hover away rather than on the label.
  const help = `<span class="quota-help" tabindex="0" role="note" aria-label="details" title="${escapeHtml(usageStatusTip(usage))}">?</span>`;
  if (status === 'stale') {
    return `<div class="quota-message"><span data-i18n="usage-stale">Showing the last successful reading; the latest refresh failed.</span>${help}</div>`;
  }
  return `<div class="quota-message"><span data-i18n="usage-quota-hidden">Quota unavailable</span>${help}</div>`;
}

/**
 * The control for spending a reset credit, and only when one may be spent.
 *
 * Rendered from the same `codexResetEligibility` the route enforces, so the
 * button is never offered for a click the server would refuse. When the account
 * holds credits but is not eligible, the reason is stated instead of the button
 * being silently absent — "why is there no button" is the question an operator
 * would otherwise be left with while an account sits at its limit.
 *
 * The confirmation text is built here rather than in the client script because
 * it names the account and quotes the numbers the decision rests on; a generic
 * "are you sure?" is a dialog people learn to dismiss.
 */
function codexResetControl(account, csrf) {
  const usage = account.usage;
  const { eligible, reason, resetCredits, remainingPercent } = codexResetEligibility(account, usage);
  if (eligible) {
    const confirm = `Spend one reset credit on ${account.alias}?\n\n`
      + `Quota remaining: ${remainingPercent}%\n`
      + `Reset credits after this: ${resetCredits - 1} of ${resetCredits}\n\n`
      + 'This cannot be undone and the credit cannot be recovered.';
    return `<form method="post" action="/accounts/${encodeURIComponent(account.id)}/codex-reset" class="inline" data-confirm="${escapeHtml(confirm)}">
      <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
      <button class="danger" type="submit" data-i18n="codex-reset-usage">Use a reset credit</button>
    </form>
    <div class="muted tiny"><span data-i18n="codex-reset-available">Reset credits</span>: ${escapeHtml(String(resetCredits))} · <span data-i18n="usage-remaining">Remaining</span> ${escapeHtml(String(remainingPercent))}%</div>`;
  }
  if (!resetCredits) return '';
  const explanation = reason === 'quota_not_low'
    ? `<span data-i18n="codex-reset-quota-not-low">A reset credit is only offered below ${CODEX_RESET_QUOTA_CEILING}% remaining.</span> <span data-i18n="usage-remaining">Remaining</span> ${escapeHtml(String(remainingPercent))}%`
    : '<span data-i18n="codex-reset-quota-unknown">Quota cannot be read right now, so no reset credit is offered.</span>';
  return `<div class="muted tiny"><span data-i18n="codex-reset-available">Reset credits</span>: ${escapeHtml(String(resetCredits))} · ${explanation}</div>`;
}

const FABLE_RESET_WINDOW_LABELS = {
  five_hour: '5-hour window',
  seven_day_overage_included: 'Fable share of the weekly limit',
};

/**
 * The control for using a Claude limit reset (the Fable launch resets), and
 * only when one may be used.
 *
 * Rendered from the same `fableResetEligibility` the route enforces. The route
 * re-reads the live status before it spends anything, so a stale snapshot can
 * at worst offer a button that is then refused, never spend a reset the
 * snapshot was wrong about. The confirmation names the account, what the reset
 * gives back, and when the remaining resets expire, because "are you sure?" on
 * its own is a dialog people learn to dismiss.
 */
function fableResetControl(account, csrf) {
  const resets = account.usage?.fable_resets ?? null;
  if (!resets || !resets.available) return '';
  const { eligible, reason, grant, givesBack } = fableResetEligibility(account, resets);
  const expiry = resets.earliest_expiry
    ? ` · <span data-i18n="fable-reset-expires">expires</span> ${timeHtml(resets.earliest_expiry, { date: true })}`
    : '';
  const summary = `<div class="muted tiny"><span data-i18n="fable-reset-available">Fable resets left</span>: ${escapeHtml(String(resets.available))}${expiry}</div>`;
  if (eligible) {
    const cleared = grant.clears
      .map((key) => `${FABLE_RESET_WINDOW_LABELS[key] ?? key}: ${grant.percent_used?.[key] ?? '?'}% used -> 0%`)
      .join('\n');
    const confirm = `Use one Claude limit reset on ${account.alias}?\n\n`
      + `${cleared}\n`
      + `(${grant.label || grant.id})\n\n`
      + `Resets left after this: ${resets.available - 1} of ${resets.available}\n\n`
      + 'This cannot be undone. Usage on other models is not given back.';
    return `<form method="post" action="/accounts/${encodeURIComponent(account.id)}/claude-fable-reset" class="inline" data-confirm="${escapeHtml(confirm)}">
      <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
      <button class="danger" type="submit" data-i18n="fable-reset-use">Use a Fable reset</button>
    </form>
    ${summary}
    <div class="muted tiny"><span data-i18n="fable-reset-gives-back">Gives back up to</span> ${escapeHtml(String(givesBack ?? '?'))}%</div>`;
  }
  const explanation = {
    nothing_to_restore: '<span data-i18n="fable-reset-nothing">No Fable usage this week for a reset to give back.</span>',
    cooldown: '<span data-i18n="fable-reset-cooldown">Resets are cooling down.</span>',
    not_usable_now: '<span data-i18n="fable-reset-not-usable">No reset can be used right now.</span>',
  }[reason] ?? '';
  return `${summary}${explanation ? `<div class="muted tiny">${explanation}</div>` : ''}`;
}

/**
 * The low-quota guard switch, on the account it governs.
 *
 * Deliberately not behind an admin-only gate: this deployment lets every member
 * change it, and the store records who did. The threshold is a number field
 * rather than a preset list so an account can be tuned to how its week actually
 * runs out, and the server refuses anything outside the same bounds the input
 * advertises — an input attribute is a hint, not a check.
 */
function codexModelGuardControl(account, csrf) {
  // The action cell this renders into is "everything that is not Claude", which
  // includes Bedrock -- an account with no quota window at all, where the store
  // refuses the setting outright. Offering the control there is offering a
  // control whose only possible outcome is an error.
  if (account.provider !== 'codex') return '';
  const guard = normalizeCodexGuard(account.codex_guard);
  // An API-key account has no quota to fall below: there the guard is simply on
  // or off, and the stored threshold rides along unchanged.
  if (isCodexApiKeyAccount(account)) {
    return `<form method="post" action="/accounts/${encodeURIComponent(account.id)}/codex-model-guard" class="guard-form">
    <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
    <input type="hidden" name="threshold_percent" value="${escapeHtml(String(guard.threshold_percent))}">
    <label class="guard-toggle"><input type="checkbox" name="enabled" value="1"${guard.enabled ? ' checked' : ''}><span data-i18n="codex-api-guard-enable">Only allow luna models</span></label>
    <button class="secondary" type="submit" data-i18n="codex-guard-save">Save guard</button>
    <div class="muted tiny" data-i18n="codex-api-guard-help">Billed per token: while on, any model not named luna is refused, including when a free account fails over to this one.</div>
  </form>`;
  }
  return `<form method="post" action="/accounts/${encodeURIComponent(account.id)}/codex-model-guard" class="guard-form">
    <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
    <label class="guard-toggle"><input type="checkbox" name="enabled" value="1"${guard.enabled ? ' checked' : ''}><span data-i18n="codex-guard-enable">Low-quota guard</span></label>
    <label class="guard-threshold"><span data-i18n="codex-guard-threshold">Weekly quota below</span>
      <input type="number" name="threshold_percent" min="${CODEX_GUARD_MIN_THRESHOLD_PERCENT}" max="${CODEX_GUARD_MAX_THRESHOLD_PERCENT}" step="1" value="${escapeHtml(String(guard.threshold_percent))}" aria-label="Low-quota guard threshold for ${escapeHtml(account.alias)}">%
    </label>
    <button class="secondary" type="submit" data-i18n="codex-guard-save">Save guard</button>
    <div class="muted tiny"><span data-i18n="codex-guard-help">Under the threshold, only models named</span> ${escapeHtml(CODEX_GUARD_MODEL_KEYWORD)} <span data-i18n="codex-guard-help-tail">are allowed through the gateway.</span></div>
  </form>`;
}

/**
 * The same rule, stated where members read quota rather than where it is set.
 *
 * Without this a refused request looks like an outage. Only rendered when the
 * guard is on: an off switch is not news.
 */
function codexModelGuardNote(account) {
  const guard = normalizeCodexGuard(account.codex_guard);
  if (!guard.enabled) return '';
  if (isCodexApiKeyAccount(account)) {
    return '<div class="quota-guard muted tiny" data-i18n="codex-api-guard-active">Only luna models</div>';
  }
  return `<div class="quota-guard muted tiny"><span data-i18n="codex-guard-active">Low-quota guard</span> ${escapeHtml(String(guard.threshold_percent))}% · <span data-i18n="codex-guard-luna-only">only ${escapeHtml(CODEX_GUARD_MODEL_KEYWORD)} models below that</span></div>`;
}

/**
 * Which models a Codex account serves under the console's model policy, next
 * to the plan its usage poll reports.
 *
 * Shown on every card, not only where a rule applies: "why did my Astra turn
 * land on another account?" is answered by seeing the rule, and an account
 * whose plan reads unknown is exactly the one worth noticing — no plan-scoped
 * rule can apply to it until the poll says what it is.
 */
function codexPlanNote(account) {
  if (account.provider !== 'codex' || isCodexApiKeyAccount(account)) return '';
  const plan = codexPlanOf(account.usage);
  const rule = account.codex_model_rule ?? null;
  const label = plan
    ? `<span data-i18n="codex-plan">Plan</span> <span data-codex-plan="${escapeHtml(plan)}">${escapeHtml(plan)}</span>`
    : '<span data-i18n="codex-plan-unknown" data-codex-plan="">Plan unknown</span>';
  const served = rule
    ? `<span data-codex-model-rule="${escapeHtml(rule.id)}"><span data-i18n="codex-policy-serves-only">serves only</span> ${escapeHtml(rule.patterns.join(', '))}</span> <span class="muted">(${rule.account_id
      ? '<span data-i18n="codex-policy-by-account">account rule</span>'
      : `<span data-i18n="codex-policy-by-plan">rule for plan</span> ${escapeHtml(rule.plan)}`})</span>`
    : '<span data-i18n="codex-plan-all-models">serves all models</span>';
  return `<div class="quota-guard muted tiny" data-codex-plan-note>${label} · ${served}</div>`;
}

/**
 * The switch that stops the gateway spending this account's credits.
 *
 * Says in the help line what it cannot do, because that is the part people
 * get wrong: anyone holding the account's token directly still spends credits,
 * and this console never sees those requests.
 */
function codexCreditGuardControl(account, csrf) {
  // Credits belong to a ChatGPT plan; an API key has none to protect.
  if (account.provider !== 'codex' || isCodexApiKeyAccount(account)) return '';
  const guard = normalizeCodexCreditGuard(account.codex_credit_guard);
  return `<form method="post" action="/accounts/${encodeURIComponent(account.id)}/codex-credit-guard" class="guard-form">
    <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
    <label class="guard-toggle"><input type="checkbox" name="enabled" value="1"${guard.enabled ? ' checked' : ''}><span data-i18n="codex-credit-guard-enable">Don't spend credits through the gateway</span></label>
    <button class="secondary" type="submit" data-i18n="codex-credit-guard-save">Save credit setting</button>
    <div class="muted tiny" data-i18n="codex-credit-guard-help">Once the included quota is used up, gateway requests are refused instead of paid for in credits. Clients that log in to the account directly are not affected.</div>
  </form>`;
}

/**
 * The failover chain in one line, on the account row. Editing lives on the
 * Administration tab, where a chain is built one account at a time; this is
 * only where people look first.
 */
function accountFailoverSummary(account, accounts) {
  if (!['claude', 'codex'].includes(account.provider)) return '';
  const policy = normalizeAccountFailover(account.failover);
  const chain = policy.backup_account_ids
    .map((id) => escapeHtml(accountForId(accounts, id)?.alias ?? id))
    .join(' › ');
  const link = `<a href="/admin#failover-${encodeURIComponent(account.id)}" data-i18n="failover-summary-edit">Set up on the Administration tab</a>`;
  return policy.enabled
    ? `<div class="failover-summary"><span class="pill ok" data-i18n="failover-summary-on">Failover on</span><span>${chain}</span>${link}</div>`
    : `<div class="failover-summary"><span class="pill" data-i18n="failover-summary-off">Failover off</span>${link}</div>`;
}

/**
 * Make an account private to a list of machines. Only machines that reported a
 * handle can be listed; a legacy credential has to be merged into one first.
 */
/** One line saying what the last save did. */
function dashboardNoticeView(notice) {
  if (!notice) return '';
  const name = (value) => `<strong>${escapeHtml(value)}</strong>`;
  const count = (i18n, label, value) => `<span data-i18n="${i18n}">${label}</span> ${value}`;
  if (notice.key === 'member-switched') {
    return `<div class="notice success" role="status">${name(notice.device)} <span data-i18n="member-switched">now uses</span> ${name(notice.target)}</div>`;
  }
  if (notice.key === 'restriction-private') {
    return `<div class="notice success" role="status">${name(notice.account)}: <span data-i18n="notice-restriction-private">only the ticked machines may use it now.</span>
      ${count('notice-machines', 'Machines:', notice.machines)} · ${count('notice-moved', 'devices moved:', notice.moved)}${notice.target ? ` → ${name(notice.target)}` : ''} · ${count('notice-disconnected', 'devices disconnected:', notice.disconnected)}</div>`;
  }
  if (notice.key === 'restriction-shared-ticked') {
    return `<div class="notice error" role="status">${name(notice.account)}: <span data-i18n="notice-restriction-shared-ticked">saved as shared with everyone. The ticked machines only take effect once "Only the machines ticked below" is chosen.</span></div>`;
  }
  return `<div class="notice success" role="status">${name(notice.account)}: <span data-i18n="notice-restriction-shared">shared with everyone.</span></div>`;
}

/**
 * Member self-service: the devices on shared accounts, each movable to another
 * shared account. Private accounts and the devices on them never appear.
 */
function memberDevicesView(devices, csrf) {
  if (!devices.length) return '';
  const rows = devices.map((device) => {
    const others = device.targets.filter((target) => target.id !== device.account.id);
    return `<tr>
      <td><strong>${escapeHtml(device.name)}</strong><div class="muted tiny">${escapeHtml(providerLabel(device.account.provider))} · <span data-i18n="last-seen">Last seen</span> ${timeHtml(device.lastSeenAt)}</div></td>
      <td>${escapeHtml(device.account.alias)}</td>
      <td>${others.length ? `<form method="post" action="/member/devices/${encodeURIComponent(device.id)}/account" class="member-switch">
        <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
        <select name="selected_account_id" aria-label="Account for ${escapeHtml(device.name)}">${others.map((target) => `<option value="${escapeHtml(target.id)}">${escapeHtml(target.alias)}</option>`).join('')}</select>
        <button type="submit" class="secondary" data-i18n="switch-account">Switch account</button>
      </form>` : '<span class="muted tiny" data-i18n="member-no-other-account">No other shared account</span>'}</td>
    </tr>`;
  }).join('');
  return `<article class="member-devices" id="member-devices">
    <style>
    .member-devices{margin-top:18px;background:#fff;color:var(--ink);border-radius:16px;padding:16px 18px}
    .member-devices h2{margin:0 0 4px;font-size:17px}
    .member-devices .muted{color:var(--muted)}
    .member-devices table{width:100%}
    .member-switch{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
    .member-switch select{width:auto;min-width:160px;margin:0}
    .member-switch button{min-height:0;padding:8px 14px;font-size:13px}
    </style>
    <h2 data-i18n="member-devices-heading">Devices and their accounts</h2>
    <p class="muted tiny" data-i18n="member-devices-intro">Find your device by name and move it to another shared account. The change applies from its next request; nothing needs reinstalling.</p>
    <div class="table-wrap"><table>
      <thead><tr><th scope="col" data-i18n="device-name">Device name</th><th scope="col" data-i18n="member-devices-current">Current account</th><th scope="col" data-i18n="member-devices-move">Move to</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>
  </article>`;
}

function accountRestrictionControl(account, machines, csrf) {
  if (!GATEWAY_PROVIDERS.includes(account.provider)) return '';
  const restriction = normalizeAccountRestriction(account.restriction);
  const known = new Map();
  for (const machine of machines) {
    if (!machine.machine_id || (machine.active_devices === 0 && !restriction.machine_ids.includes(machine.machine_id))) continue;
    known.set(machine.machine_id, {
      name: (machine.names ?? []).join(', ') || machine.machine_id,
      member: (machine.member_labels ?? []).join(', '),
    });
  }
  for (const id of restriction.machine_ids) if (!known.has(id)) known.set(id, { name: id, member: '' });
  const chips = [...known].map(([id, { name, member }]) => `<label class="machine-chip" title="${escapeHtml([name, member, id].filter(Boolean).join('\n'))}">
      <input type="checkbox" name="machine:${escapeHtml(id)}" value="1"${restriction.machine_ids.includes(id) ? ' checked' : ''}>
      <span class="machine-chip-text"><strong>${escapeHtml(name)}</strong>${member ? `<small>${escapeHtml(member)}</small>` : ''}</span>
    </label>`).join('');
  return `<section class="acct-panel" data-account-restriction="${escapeHtml(account.id)}">
    <h3 data-i18n="restriction-panel-heading">Who may use this account</h3>
    <form method="post" action="/accounts/${encodeURIComponent(account.id)}/restriction" class="acct-panel-form">
      <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
      <div class="access-mode">
        <label class="switch-row"><input type="radio" name="enabled" value="0"${restriction.enabled ? '' : ' checked'}> <span data-i18n="restriction-mode-shared">Shared with everyone</span></label>
        <label class="switch-row"><input type="radio" name="enabled" value="1"${restriction.enabled ? ' checked' : ''}> <span data-i18n="restriction-mode-private">Only the machines ticked below</span></label>
      </div>
      <div class="machine-chips">${chips || '<span class="muted tiny" data-i18n="restriction-no-machines">No machine has reported a name yet.</span>'}</div>
      <p class="muted tiny" data-i18n="restriction-note">A private account is hidden from members, cannot be chosen or failed over to by any other machine, and the gateway refuses it for them. A credential issued without a machine name cannot be listed: merge it into a machine first.</p>
      <div><button type="submit" class="secondary" data-i18n="restriction-save">Save access</button></div>
    </form>
  </section>`;
}

/**
 * The reserve of a Claude account: the threshold below which the gateway stops
 * using it, and the devices that may carry on regardless.
 *
 * The devices are ticked from chips, like the machines of a private account —
 * a machine by its handle, and a credential issued before handles existed by
 * itself, since there is nothing else to name it by. Only machines holding a
 * Claude credential are offered: nothing else could ever reach this account.
 */
/**
 * A Gemini account's guard rails (gemini-guard.js): the four limits an
 * administrator can change, and what the guard is holding right now.
 */
function geminiGuardControl(account, csrf) {
  if (account.provider !== 'gemini') return '';
  const guard = normalizeGeminiGuard(account.gemini_guard);
  const live = account.gemini_guard_live ?? null;
  const field = (name, key, label, min, max) => `<label><span data-i18n="${key}">${label}</span>
        <input type="number" name="${name}" min="${min}" max="${max}" step="1" required value="${escapeHtml(guard[name])}">
      </label>`;
  return `<section class="acct-panel" data-gemini-guard="${escapeHtml(account.id)}">
    <h3 data-i18n="gemini-guard-heading">Gemini guard rails</h3>
    <p class="muted tiny" data-i18n="gemini-guard-help">Turns beyond these limits are refused by the gateway and never reach Google. They keep machine-shaped traffic (probes, sweeps, parallel bursts) off the account, the kind that got the first account suspended.</p>
    <form method="post" action="/accounts/${encodeURIComponent(account.id)}/gemini-guard" class="acct-panel-form stack">
      <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
      ${field('concurrency', 'gemini-guard-concurrency', 'Turns at once', 1, 8)}
      ${field('per_minute', 'gemini-guard-per-minute', 'Turns per minute', 1, 120)}
      ${field('per_day', 'gemini-guard-per-day', 'Turns per day (UTC)', 1, 20000)}
      ${field('reserve_percent', 'gemini-guard-reserve', 'Stop a model when its quota left is below (%)', 0, 90)}
      <div><button type="submit" class="secondary" data-i18n="gemini-guard-save">Save guard rails</button></div>
    </form>
    ${live ? `<div class="muted tiny gemini-guard-live"><span data-i18n="gemini-guard-now">Now</span>: <span data-i18n="gemini-guard-active">in flight</span> ${escapeHtml(live.active)} · <span data-i18n="gemini-guard-last-minute">last minute</span> ${escapeHtml(live.last_minute)} · <span data-i18n="gemini-guard-today">today</span> ${escapeHtml(live.today)}/${escapeHtml(guard.per_day)}${(live.cooldowns ?? []).map((entry) => ` · <span data-i18n="gemini-guard-held">held</span> ${escapeHtml(entry.model)} ${untilHtml(entry.until, 'resets')}`).join('')}</div>` : ''}
  </section>`;
}

function claudeReserveControl(account, machines, accounts, csrf) {
  if (account.provider !== 'claude') return '';
  const reserve = normalizeClaudeReserve(account.claude_reserve);
  const onClaude = (device) => !device.revoked_at
    && accountForId(accounts, device.selected_account_id ?? device.account_id)?.provider === 'claude';
  const known = new Map();
  for (const machine of machines) {
    if (machine.machine_id) {
      if (!(machine.devices ?? []).some(onClaude) && !reserve.exempt_machine_ids.includes(machine.machine_id)) continue;
      known.set(`machine:${machine.machine_id}`, {
        name: (machine.names ?? []).join(', ') || machine.machine_id,
        member: (machine.member_labels ?? []).join(', '),
      });
      continue;
    }
    for (const device of machine.devices ?? []) {
      if (!onClaude(device) && !reserve.exempt_device_ids.includes(device.id)) continue;
      known.set(`device:${device.id}`, { name: device.name || device.id, member: device.member_label ?? '' });
    }
  }
  const ticked = new Set([
    ...reserve.exempt_machine_ids.map((id) => `machine:${id}`),
    ...reserve.exempt_device_ids.map((id) => `device:${id}`),
  ]);
  // One still exempted whose rows are gone: shown, so it can be unticked.
  for (const key of ticked) if (!known.has(key)) known.set(key, { name: key.slice(key.indexOf(':') + 1), member: '' });
  const chips = [...known].map(([key, { name, member }]) => `<label class="machine-chip" title="${escapeHtml([name, member, key.slice(key.indexOf(':') + 1)].filter(Boolean).join('\n'))}">
      <input type="checkbox" name="${escapeHtml(key)}" value="1"${ticked.has(key) ? ' checked' : ''}>
      <span class="machine-chip-text"><strong>${escapeHtml(name)}</strong>${member ? `<small>${escapeHtml(member)}</small>` : ''}</span>
    </label>`).join('');
  return `<section class="acct-panel" data-claude-reserve="${escapeHtml(account.id)}">
    <h3 data-i18n="claude-reserve-heading">Reserve for the owner</h3>
    <form method="post" action="/accounts/${encodeURIComponent(account.id)}/claude-reserve" class="acct-panel-form">
      <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
      <div class="reserve-rule">
        <label class="switch-row"><input type="checkbox" name="enabled" value="1"${reserve.enabled ? ' checked' : ''}> <span data-i18n="claude-reserve-enable">Stop using this account through the gateway once its weekly quota left is below</span></label>
        <label class="reserve-threshold"><input type="number" name="threshold_percent" min="${CLAUDE_RESERVE_MIN_THRESHOLD_PERCENT}" max="${CLAUDE_RESERVE_MAX_THRESHOLD_PERCENT}" step="1" value="${escapeHtml(String(reserve.threshold_percent))}" aria-label="Reserve threshold for ${escapeHtml(account.alias)}"> %</label>
      </div>
      <p class="muted tiny" data-i18n="claude-reserve-help">Below the line, devices on this account move along its failover chain, no other account fails over to it, and a device with no backup is told the account is held in reserve. It serves again when the weekly window resets. Clients logged in to the account directly never pass the gateway and are not affected.</p>
      <div class="reserve-exempt-heading" data-i18n="claude-reserve-exempt-heading">Devices that may keep using it below the line</div>
      <div class="machine-chips">${chips || '<span class="muted tiny" data-i18n="claude-reserve-no-devices">No device holds a Claude credential yet.</span>'}</div>
      <div><button type="submit" class="secondary" data-i18n="claude-reserve-save">Save reserve</button></div>
    </form>
  </section>`;
}

/**
 * The same rule, stated where people read the quota. Without it an account
 * the gateway has stopped using looks like one that broke.
 */
function claudeReserveNote(account) {
  if (account.provider !== 'claude') return '';
  const reserve = normalizeClaudeReserve(account.claude_reserve);
  if (!reserve.enabled) return '';
  const state = account.claude_reserve_state ?? null;
  const exempt = reserve.exempt_machine_ids.length + reserve.exempt_device_ids.length;
  const status = state?.in_force
    ? `<strong class="reserve-in-force"><span data-i18n="claude-reserve-in-force">in force: the gateway is not using this account</span>${state.resets_at ? ` · ${untilHtml(state.resets_at, 'until')}` : ''}</strong>`
    : '<span data-i18n="claude-reserve-standby">not reached</span>';
  return `<div class="quota-guard muted tiny" data-claude-reserve-note><span data-i18n="claude-reserve-active">Reserve</span> ${escapeHtml(String(reserve.threshold_percent))}% · ${status}${exempt ? ` · ${exempt} <span data-i18n="claude-reserve-exempt-count">exempt</span>` : ''}</div>`;
}

/** Private or shared, as a pill for the card's summary line. */
function accountAccessPill(account) {
  const restriction = normalizeAccountRestriction(account.restriction);
  return restriction.enabled
    ? `<span class="pill low"><span data-i18n="restriction-summary-private">Private</span> · ${restriction.machine_ids.length} <span data-i18n="restriction-summary-machines">machines</span></span>`
    : '<span class="pill" data-i18n="restriction-summary-shared">Shared with everyone</span>';
}

/**
 * The account list's own styles. Rendered with the dashboard only: every page
 * inlines the shared stylesheet, and the long metrics page has a size budget.
 */
const ACCOUNT_CARD_STYLES = `<style>
.acct-list{display:grid;gap:14px;margin-top:14px}
.acct{border:1px solid var(--line);border-radius:16px;background:#fff;padding:16px 18px;min-width:0}
.acct.is-private{border-color:#ecd3a8;box-shadow:inset 4px 0 0 #e2a54b}
.acct-head{display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px 16px;align-items:flex-start}
.acct-name{display:flex;flex-wrap:wrap;align-items:center;gap:6px 8px;font-size:16px}
.acct-sub{margin-top:2px}
.acct-tags{display:flex;flex-wrap:wrap;gap:6px;align-items:center;justify-content:flex-end}
.acct-body{display:grid;grid-template-columns:minmax(180px,1fr) minmax(240px,1.4fr) minmax(200px,1fr);gap:16px;margin-top:14px;align-items:start}
.acct-col h4{margin:0 0 6px;font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--muted)}
.acct-col .account-history{min-width:0}
.acct-actions{display:flex;flex-direction:column;gap:8px;align-items:stretch}
.acct-actions .button,.acct-panel .button,.acct-panel button{font-size:13px;min-height:0;padding:8px 14px;text-align:center}
.acct-actions .failover-summary{margin-top:0}
.acct-settings{margin-top:14px;border-top:1px dashed var(--line);padding-top:10px}
.acct-settings>summary{cursor:pointer;font-weight:700;font-size:13px;list-style:none;display:flex;gap:8px;align-items:center;color:var(--ink)}
.acct-settings>summary::before{content:"\\25B8";transition:transform .15s}
.acct-settings[open]>summary::before{transform:rotate(90deg)}
.acct-panels{display:grid;grid-template-columns:minmax(0,2fr) minmax(260px,1fr);gap:12px;margin-top:12px;align-items:start}
.acct-panels-main,.acct-panels-side{display:grid;gap:12px;min-width:0;align-content:start}
.reserve-rule{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center}
.reserve-threshold{display:inline-flex;align-items:center;gap:6px;margin:0;font-weight:600}
.reserve-threshold input{width:72px;margin:0}
.reserve-exempt-heading{font-weight:600;font-size:13px}
.reserve-in-force{color:var(--amber)}
.acct-panel{border:1px solid var(--line);border-radius:12px;padding:14px;background:#fbfcfa;min-width:0}
.acct-panel h3{margin:0 0 10px;font-size:14px}
.acct-panel.danger-zone{border-color:#f0d0cb;background:#fdf7f6;display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center;justify-content:space-between}
.acct-panel.danger-zone h3{margin:0}
.acct-panel.danger-zone p{flex-basis:100%;margin:0}
.acct-panel-form{display:grid;gap:10px}
.acct-panel .inline{flex-wrap:wrap}
.switch-row{display:flex;gap:8px;align-items:flex-start;font-weight:600;margin:0}
.access-mode{display:flex;flex-wrap:wrap;gap:8px 18px}
.switch-row input,.machine-chip input{width:16px;height:16px;min-height:0;margin:2px 0 0;flex:none;accent-color:var(--green)}
.machine-chips{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:8px;max-height:260px;overflow-y:auto}
.machine-chip{display:flex;gap:8px;align-items:flex-start;margin:0;padding:8px 10px;border:1px solid var(--line);border-radius:10px;background:#fff;font-weight:400;cursor:pointer;min-width:0}
.machine-chip:has(input:checked){border-color:var(--green);background:#eef7f1}
.machine-chip-text{display:grid;min-width:0}
.machine-chip-text strong,.machine-chip-text small{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.machine-chip-text small{color:var(--muted);font-size:11px}
@media (max-width:900px){.acct-body,.acct-panels{grid-template-columns:1fr}.acct-tags{justify-content:flex-start}}
</style>`;

/**
 * Where a failed-over device came from and when it goes back, on the device.
 * Without it a device on an account nobody chose looks like a mistake.
 */
function deviceFailoverNote(device, accounts) {
  const marker = device.account_failover;
  if (!marker || device.revoked_at) return '';
  const home = accountForId(accounts, marker.home_account_id);
  return `<div class="muted tiny" data-device-failover><span data-i18n="failover-device-moved">Moved by quota failover from</span> ${escapeHtml(home?.alias ?? marker.home_account_id ?? '—')}${marker.return_after ? ` · ${untilHtml(marker.return_after, 'returns')}` : ''} · <a href="/admin#failover-devices" data-i18n="failover-device-manage">manage</a></div>`;
}

/** The credit balance, whole credits with separators; the decimals are noise. */
function creditBalanceText(balance) {
  return Math.floor(balance).toLocaleString('en-US');
}

function accountUsageView(account, { showAccount = false } = {}) {
  // Bedrock has no quota window to report — it is billed per token, not against
  // a rolling allowance. Saying so is the accurate answer; falling through
  // would render "Quota unavailable", which claims a reading failed when there
  // was never a reading to take.
  if (account.provider === 'bedrock') {
    return `<div class="quota-account">
      ${showAccount ? `<div class="quota-account-name"><strong>${escapeHtml(account.alias)}</strong></div>` : ''}
      <div class="quota-message"><span data-i18n="usage-per-token">Billed per token; no quota window</span></div>
    </div>`;
  }
  // An API key has no allowance to report either; what it has is a bill.
  if (isCodexApiKeyAccount(account)) return apiSpendView(account, { showAccount });
  if (account.provider === 'gemini') return geminiUsageView(account, { showAccount });
  const usage = account.usage;
  const message = usageMessage(usage);
  // `observed_at` outranks `fetched_at` because it is only ever set when a
  // proxied response carried newer window figures than the poll did; the line
  // dates the numbers on screen, not the last time the poller ran.
  const updatedAt = usage?.observed_at ?? usage?.fetched_at ?? usage?.attempted_at;
  const fableWeekly = usage?.windows?.find((entry) => entry.kind === 'fable_weekly');
  // Only a stock worth acting on earns a line. Zero is the ordinary state of a
  // Codex account, and printing "Reset credits 0" on every card would spend the
  // one right-hand slot saying nothing — the same slot the Fable line holds on
  // the Claude side, which is why the two never need to share it: fable_weekly
  // is Claude-only and reset credits are Codex-only.
  const resetCredits = Number.isInteger(usage?.reset_credits) && usage.reset_credits > 0
    ? usage.reset_credits
    : null;
  // Claude's counterpart: limit resets granted with the Fable launch. Like the
  // credits line, only shown when there is something to use.
  const fableResets = Number.isInteger(usage?.fable_resets?.available) && usage.fable_resets.available > 0
    ? usage.fable_resets
    : null;
  const creditBalance = Number.isFinite(usage?.credits?.balance) && usage.credits.balance >= 1
    ? usage.credits.balance
    : null;
  const quotaMeta = [
    updatedAt
      ? `<span><span data-i18n="usage-updated">Updated</span> ${timeHtml(updatedAt)}</span>`
      : '',
    fableWeekly
      ? `<span class="quota-fable"><span data-i18n="usage-fable-remaining">Fable quota remaining</span> ${escapeHtml(fableWeekly.remaining_percent)}%</span>`
      : '',
    resetCredits
      ? `<span class="quota-reset-credits"><span data-i18n="usage-reset-credits">Reset credits left</span> ${escapeHtml(String(resetCredits))}</span>`
      : '',
    fableResets
      ? `<span class="quota-reset-credits"><span data-i18n="usage-fable-resets">Fable resets left</span> ${escapeHtml(String(fableResets.available))}${fableResets.earliest_expiry ? ` <span class="muted">(${timeHtml(fableResets.earliest_expiry, { date: true })})</span>` : ''}</span>`
      : '',
    // Like reset credits, only a balance worth acting on earns a line.
    creditBalance
      ? `<span class="quota-credits"><span data-i18n="usage-credits">Credits</span> ${escapeHtml(creditBalanceText(creditBalance))}</span>`
      : '',
  ].filter(Boolean).join('');
  return `<div class="quota-account">
    ${showAccount ? `<div class="quota-account-name"><strong>${escapeHtml(account.alias)}</strong>${usage?.plan_type ? `<span class="badge stored">${escapeHtml(usage.plan_type)}</span>` : ''}</div>` : ''}
    <div class="quota-grid">
      ${quotaWindowView(usage, 'five_hour', '5-hour window', 'usage-five-hour')}
      ${quotaWindowView(usage, 'weekly', 'Weekly window', 'usage-weekly')}
    </div>
    ${message}
    ${quotaMeta ? `<div class="quota-meta">${quotaMeta}</div>` : ''}
    ${codexPlanNote(account)}
    ${codexModelGuardNote(account)}
    ${claudeReserveNote(account)}
    ${normalizeCodexCreditGuard(account.codex_credit_guard).enabled ? '<div class="quota-guard muted tiny" data-i18n="codex-credit-guard-active">No credits are spent through the gateway once the included quota is used up</div>' : ''}
  </div>`;
}

/**
 * The card of an OpenAI API-key account: what it has cost over the last day,
 * week and month, and, folded away, the month by model and by device.
 *
 * Estimated from the tokens the gateway recorded at list price — a project key
 * cannot read the organization's billing — so the card says so.
 */
function apiSpendView(account, { showAccount = false } = {}) {
  const spend = account.api_spend;
  const tile = (key, label, i18n) => `<div class="quota-window">
      <span data-i18n="${i18n}">${label}</span>
      <strong>${spend ? escapeHtml(usd(spend.totals[key])) : '—'}</strong>
    </div>`;
  // A list rather than a table: the card is a narrow column on a desktop, and
  // a four-column table there wraps a model name one letter per line.
  const list = (entries, i18n, heading) => `<div class="api-spend-list-head" data-i18n="${i18n}">${heading}</div>
      <ul class="api-spend-list">${entries.map((entry) => `<li>
        <span class="api-spend-name">${escapeHtml(entry.label ?? '—')}</span>
        <strong>${escapeHtml(usd(entry.costUsd))}</strong>
        <small>${entry.note ? `${escapeHtml(entry.note)} · ` : ''}${escapeHtml(String(entry.requests))} <span data-i18n="api-spend-requests">requests</span> · ${escapeHtml(tokenCount(entry.tokens))} <span data-i18n="api-spend-tokens">tokens</span></small>
      </li>`).join('')}</ul>`;
  const details = spend && spend.requests > 0 ? `<details class="api-spend-details">
      <summary data-i18n="api-spend-breakdown">Last 30 days by model and device</summary>
      ${list(spend.models, 'api-spend-by-model', 'By model')}
      ${list(spend.devices, 'api-spend-by-device', 'By device')}
      <p class="muted tiny"><span data-i18n="api-spend-basis">Recorded tokens × OpenAI list price as of</span> ${escapeHtml(OPENAI_PRICES_AS_OF)}<span data-i18n="api-spend-basis-tail">; cache reads and writes included, writes at the 30-minute rate; prompts over 272K tokens at the long-context rate.</span></p>
      ${spend.without_usage > 0 ? `<p class="muted tiny"><span data-i18n="api-spend-no-usage">Requests with no recorded usage, not counted:</span> ${escapeHtml(String(spend.without_usage))}</p>` : ''}
      ${spend.unpriced_models.length ? `<p class="muted tiny"><span data-i18n="api-spend-unpriced">No price known, counted as $0:</span> <code>${escapeHtml(spend.unpriced_models.join(', '))}</code></p>` : ''}
    </details>` : '';
  return `<div class="quota-account api-spend">
    ${showAccount ? `<div class="quota-account-name"><strong>${escapeHtml(account.alias)}</strong></div>` : ''}
    <div class="api-spend-heading" data-i18n="api-spend-heading">API spend (estimated)</div>
    <div class="quota-grid api-spend-grid">
      ${tile('day', '24 hours', 'api-spend-day')}
      ${tile('week', '7 days', 'api-spend-week')}
      ${tile('month', '30 days', 'api-spend-month')}
    </div>
    ${spend ? '' : '<div class="quota-message" data-i18n="api-spend-pending">Waiting for the first spend reading.</div>'}
    ${details}
    ${spend ? `<div class="quota-meta"><span><span data-i18n="usage-updated">Updated</span> ${timeHtml(spend.computed_at)}</span></div>` : ''}
    ${codexModelGuardNote(account)}
  </div>`;
}

/**
 * A credential's own state, kept in a vocabulary of its own.
 *
 * Not `healthy`/`expired`: those are account words, and reusing them made a
 * revoked credential on a working account read as an account in trouble. A
 * revocation is a thing somebody did on purpose.
 */
function credentialBadge(state) {
  return `<span class="badge credential-${state}" data-i18n="credential-${state}">${state === 'revoked' ? 'Revoked' : 'Active'}</span>`;
}

/**
 * The account a credential belongs to, with the account's OWN status.
 *
 * The two facts live in two columns from here on. A healthy account holding a
 * revoked credential is the normal end state of a retired laptop, and the list
 * has to be able to say that without looking like an outage.
 */
function accountCell(account, { selected = false } = {}) {
  const selectedAttribute = selected ? ' data-selected-account-cell' : '';
  if (!account) {
    return `<td data-account-status="unknown"${selectedAttribute}><strong class="muted" data-selected-account-alias data-i18n="unknown-account">Unknown account</strong></td>`;
  }
  return `<td data-account-status="${escapeHtml(account.status)}"${selectedAttribute}><strong data-selected-account-alias>${escapeHtml(account.alias)}</strong><div class="tiny" data-selected-account-status>${statusBadge(account.status)}</div></td>`;
}

function accountForId(accounts, id) {
  return accounts.find((account) => account.id === id) ?? null;
}

/**
 * Resolve the additive account-selection fields without silently repairing them.
 *
 * A pre-P3 row is legacy only when BOTH fields are absent. Once either field is
 * present, an invalid shape or unknown account is surfaced to the operator rather
 * than guessing that the old account is still selected. The proxy owns runtime
 * fallback; the dashboard must make a malformed configuration visible.
 */
function accountSelectionForDevice(device, accounts) {
  const originalAccountId = typeof device.account_id === 'string' ? device.account_id : null;
  const hasAllowed = Object.hasOwn(device, 'allowed_account_ids');
  const hasSelected = Object.hasOwn(device, 'selected_account_id');
  const originalAccount = accountForId(accounts, originalAccountId);
  if (!hasAllowed && !hasSelected) {
    return {
      allowedAccountIds: originalAccountId ? [originalAccountId] : [],
      invalid: !originalAccount || !originalAccountId,
      legacy: true,
      originalAccount,
      originalAccountId,
      selectedAccount: originalAccount,
      selectedAccountId: originalAccountId,
    };
  }

  const allowedAccountIds = Array.isArray(device.allowed_account_ids)
    ? device.allowed_account_ids
    : null;
  const selectedAccountId = typeof device.selected_account_id === 'string'
    ? device.selected_account_id
    : null;
  // Mirrors the store's rule (see #deviceAccountPolicy): an allowlist may hold
  // either provider, but not both. Judging validity by "is Claude" would paint
  // every Codex device as misconfigured and then offer, as the remedy, the one
  // action the store refuses.
  const gatewayProvider = new Map(
    accounts
      .filter((account) => GATEWAY_PROVIDERS.includes(account.provider))
      .map((account) => [account.id, account.provider]),
  );
  const allowedProviders = new Set(
    Array.isArray(allowedAccountIds)
      ? allowedAccountIds.map((id) => gatewayProvider.get(id))
      : [],
  );
  const allowedValid = Array.isArray(allowedAccountIds)
    && allowedAccountIds.length > 0
    && allowedAccountIds.every((id) => typeof id === 'string' && id.length > 0)
    && new Set(allowedAccountIds).size === allowedAccountIds.length
    && allowedAccountIds.every((id) => gatewayProvider.has(id))
    && allowedProviders.size === 1
    && originalAccountId !== null
    && allowedAccountIds.includes(originalAccountId);
  const selectedValid = selectedAccountId !== null
    && allowedValid
    && allowedAccountIds.includes(selectedAccountId)
    && gatewayProvider.has(selectedAccountId);
  const originalValid = originalAccountId !== null && gatewayProvider.has(originalAccountId);
  const invalid = !allowedValid || !selectedValid || !originalValid;
  return {
    allowedAccountIds: Array.isArray(allowedAccountIds) ? allowedAccountIds : [],
    invalid,
    legacy: false,
    originalAccount,
    originalAccountId,
    selectedAccount: selectedValid ? accountForId(accounts, selectedAccountId) : null,
    selectedAccountId: selectedValid ? selectedAccountId : null,
  };
}

function accountDisplayLabel(account, fallback = 'Unknown account') {
  if (!account) return fallback;
  return `${account.alias} · ${String(account.status).replaceAll('_', ' ')}`;
}

function accountLabelView(account, fallback = 'Unknown account') {
  if (!account) return escapeHtml(fallback);
  return `<span data-account-label data-account-alias="${escapeHtml(account.alias)}" data-account-status="${escapeHtml(account.status)}">${escapeHtml(accountDisplayLabel(account))}</span>`;
}

function accountSelectionOptions(accounts, selectedAccountId, provider = 'claude') {
  return accounts
    // Only same-provider accounts: the store refuses a cross-provider switch,
    // so offering one would present an action guaranteed to fail.
    .filter((account) => account.provider === provider)
    // Keep the account selector distinct from the legacy machine-merge option
    // vocabulary, whose existing dashboard tests intentionally count the
    // double-quoted machine values. Both quote styles are valid HTML; the value
    // remains escaped before it enters the attribute.
    .map((account) => `<option value='${escapeHtml(account.id)}' data-account-option data-account-alias="${escapeHtml(account.alias)}" data-account-status="${escapeHtml(account.status)}"${account.id === selectedAccountId ? ' selected' : ''}>${escapeHtml(accountDisplayLabel(account))}</option>`)
    .join('');
}

function accountSelectionDetails(selection, accounts) {
  const original = accountLabelView(selection.originalAccount, selection.originalAccountId ?? '—');
  const allowed = selection.allowedAccountIds.length
    ? selection.allowedAccountIds.map((id) => accountLabelView(accountForId(accounts, id), id)).join(', ')
    : '—';
  return `<div class="account-selection-details tiny">
    <div><span data-i18n="original-account">Original account</span>: ${original}</div>
    <div><span data-i18n="allowed-accounts">Allowed accounts</span>: <span data-allowed-account-list>${allowed}</span></div>
  </div>`;
}

function accountCanReceiveDevice(account) {
  if (!account || !GATEWAY_PROVIDERS.includes(account.provider)) return false;
  if (account.status === 'disabled') return false;
  if (account.expires_at && Date.parse(account.expires_at) <= Date.now()) return false;
  if (account.provider === 'claude') return true;
  // Status is the only signal a Gemini row gives the page: it turns healthy when
  // the sign-in is stored, and an unauthorized row stays login_required.
  if (account.provider === 'gemini') return ['stored', 'healthy'].includes(account.status);
  // A Bedrock key never expires and is present from the moment the row exists,
  // so the only question is whether the row carries the pin the proxy enforces.
  if (account.provider === 'bedrock') {
    return Boolean(account.bedrock?.region && account.bedrock?.model_id)
      && ['stored', 'healthy'].includes(account.status);
  }
  return isCodexGatewayAccount(account)
    && ['stored', 'healthy'].includes(account.status);
}

/**
 * One place that turns a provider id into something a person reads, so a new
 * provider cannot show up as "Codex" in the row that forgot about it.
 */
function providerLabel(provider) {
  if (provider === 'claude') return 'Claude Code';
  if (provider === 'codex') return 'Codex';
  if (provider === 'bedrock') return 'AWS Bedrock';
  if (provider === 'gemini') return 'Gemini';
  return 'Unknown';
}

function accountSwitchControl(device, selection, accounts, csrf) {
  if (device.revoked_at) return '';
  if (selection.invalid) {
    return '<div class="notice error tiny" data-i18n="account-selection-invalid">Account selection configuration is invalid; no account was guessed.</div>';
  }
  const deviceProvider = accountForId(accounts, selection.selectedAccountId ?? selection.originalAccountId)
    ?.provider ?? 'claude';
  const providerAccounts = accounts.filter((account) => account.provider === deviceProvider);
  const destinations = providerAccounts.filter((account) => (
    account.provider === deviceProvider
    && accountCanReceiveDevice(account)
    // A private account this machine is not on would only fail; not offered.
    && accountUsableByDevice(account, device)
  ));
  if (providerAccounts.length === 0) {
    return `<div class="muted tiny">No ${escapeHtml(providerLabel(deviceProvider))} accounts are registered.</div>`;
  }
  const alternatives = destinations.filter((account) => account.id !== selection.selectedAccountId);
  if (alternatives.length === 0) {
    return `<div class="muted tiny">No other usable ${escapeHtml(providerLabel(deviceProvider))} account is available.</div>`;
  }
  // Keep an unavailable current account visible as the selected option while
  // offering only usable destinations. Removing it makes a recovery switch
  // look like an unexplained preselection of the healthy account.
  const current = accountForId(providerAccounts, selection.selectedAccountId);
  const candidates = [current, ...destinations]
    .filter(Boolean)
    .filter((account, index, list) => list.findIndex((entry) => entry.id === account.id) === index);
  const options = accountSelectionOptions(candidates, selection.selectedAccountId, deviceProvider);
  return `<form method="post" action="/devices/${encodeURIComponent(device.id)}/account" class="stack account-switch-form" data-account-switch data-device-id="${escapeHtml(device.id)}">
    <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
    <label><span data-i18n="selected-account">Selected account</span>
      <select name="selected_account_id" required>${options}</select>
    </label>
    <button type="submit" data-i18n="switch-account">Switch account</button>
    <span class="tiny account-switch-status" data-account-switch-status role="status" aria-live="polite"></span>
  </form>`;
}

/**
 * Which groups this machine is in.
 *
 * A list to pick from rather than a box to type in: a name is created once in
 * the registry, and every machine after that chooses it. Typing it again is the
 * chance to create `team-a ` beside `team-a` and wonder why the filter misses
 * half the fleet.
 *
 * A plain multi-select so it works with no JavaScript, and because with a dozen
 * groups across twenty rows, checkboxes would be several hundred controls.
 */
function deviceGroupControl(device, groupNames, csrf) {
  if (device.revoked_at) return '';
  if (!groupNames.length) return '';
  const current = new Set(device.groups ?? []);
  // The membership is stated in words above the control. A multi-select shows
  // it only as a highlight, which is low contrast, differs between browsers,
  // and is the one thing you actually want to read at a glance.
  const chips = current.size
    ? [...current].map((name) => `<span class="group-chip">${escapeHtml(name)}</span>`).join('')
    : '<span class="muted tiny">No groups</span>';
  return `<form method="post" action="/devices/${encodeURIComponent(device.id)}/groups" class="device-group-form">
    <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
    <div class="group-chips">${chips}</div>
    <details>
      <summary class="tiny">Change groups</summary>
      <select name="groups" multiple size="${Math.min(groupNames.length, 4)}" aria-label="Groups for ${escapeHtml(device.name)}">
        ${groupNames.map((name) => (
    `<option value="${escapeHtml(name)}"${current.has(name) ? ' selected' : ''}>${escapeHtml(name)}</option>`
  )).join('')}
      </select>
      <p class="muted tiny">Hold Ctrl (Cmd on a Mac) to pick more than one. Saving replaces the list above.</p>
      <button type="submit" class="secondary tiny">Save groups</button>
    </details>
  </form>`;
}

/**
 * One console-issued credential. Named for the console, not for Claude: the
 * same row now carries Codex gateway credentials too, and the provider is read
 * off the account rather than assumed.
 */
function consoleCredentialRow(device, accounts, csrf, groupNames = []) {
  const state = device.revoked_at ? 'revoked' : 'active';
  const selection = accountSelectionForDevice(device, accounts);
  const selectedAccount = selection.invalid ? null : selection.selectedAccount;
  // Falls back to the original account so a row with a broken policy still says
  // which client it belongs to instead of guessing "Claude Code".
  const provider = accountForId(accounts, selection.selectedAccountId ?? selection.originalAccountId)
    ?.provider ?? null;
  return `<tr data-credential-state="${state}" data-device-row="${escapeHtml(device.id)}" data-selected-account-id="${escapeHtml(selection.selectedAccountId ?? '')}">
    <td data-device-id="${escapeHtml(device.id)}"><strong>${escapeHtml(device.name)}</strong><div class="muted tiny">${escapeHtml(device.member_label || '—')}</div></td>
    <td>${escapeHtml(providerLabel(provider))}</td>
    ${accountCell(selectedAccount, { selected: true })}
    <td>${credentialBadge(state)}</td>
    <td>${timeHtml(device.last_seen_at)}</td>
    <td><div class="stack">
      ${accountSelectionDetails(selection, accounts)}
      ${deviceFailoverNote(device, accounts)}
      ${deviceGroupControl(device, groupNames, csrf)}
      ${accountSwitchControl(device, selection, accounts, csrf)}
      ${device.revoked_at ? '' : `<form method="post" action="/devices/${encodeURIComponent(device.id)}/member-visible" class="member-visible-form" id="device-${escapeHtml(device.id)}" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
        <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
        <input type="hidden" name="visible" value="${device.member_visible === true ? '0' : '1'}">
        <span class="tiny ${device.member_visible === true ? '' : 'muted'}" data-i18n="${device.member_visible === true ? 'member-visible-on' : 'member-visible-off'}">${device.member_visible === true ? 'Shown on the member page' : 'Hidden from the member page'}</span>
        <button type="submit" class="secondary" style="width:auto;min-height:0;padding:6px 12px;font-size:12px" data-i18n="${device.member_visible === true ? 'member-visible-hide' : 'member-visible-show'}">${device.member_visible === true ? 'Hide' : 'Show to members'}</button>
      </form>`}
      ${device.revoked_at
      ? `<span class="muted tiny">${timeHtml(device.revoked_at)}</span>`
      : `<form method="post" action="/devices/${encodeURIComponent(device.id)}/revoke">
        <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
        <button class="danger" type="submit" data-i18n="revoke">Revoke</button>
      </form>`}
    </div></td>
  </tr>`;
}

/**
 * A Codex machine's row, read out of the dispenser's registry.
 *
 * Nothing here is actionable from this console: a Codex machine pulls its
 * credential from the dispenser and never contacts this process, so the
 * dispenser is where it is revoked and where its last contact is recorded. The
 * console shows what it can see and does not pretend to more.
 */
function codexCredentialRow(client, account) {
  const state = client.revoked ? 'revoked' : 'active';
  return `<tr data-credential-state="${state}">
    <td><strong>${escapeHtml(client.name || '—')}</strong><div class="muted tiny"><span data-i18n="enrolled-at">Enrolled</span> ${timeHtml(client.added_at)}</div></td>
    <td>Codex</td>
    ${accountCell(account)}
    <td>${credentialBadge(state)}</td>
    <td><span class="muted tiny" data-i18n="not-reported-here">Not reported to this console</span></td>
    <td>${client.revoked
      ? `<span class="muted tiny">${timeHtml(client.revoked_at)}</span>${client.revoked_reason
        ? `<div class="muted tiny">${escapeHtml(client.revoked_reason)}</div>`
        : ''}`
      : '<span class="muted tiny" data-i18n="dispenser-managed">Managed by the dispenser</span>'}</td>
  </tr>`;
}

/**
 * The credential list read as a machine inventory: one row per machine, its
 * credentials nested underneath.
 *
 * A device row is one credential issuance, not a machine, and the two Claude and
 * Codex paths record issuances in two different places. What ties them together
 * is the handle the machine reports, so that is the key, and the two sources are
 * merged on it here — the store cannot do it, because the Codex side lives in
 * another process's file.
 *
 * What is deliberately NOT done: rows without a handle are never folded together
 * on a matching name or member label. Both are typed by a person, neither is
 * verified, and guessing would put two people's laptops in one row and call it
 * an inventory. Each such row is its own `legacy` entry instead — visibly
 * unattributed, and for the console's own rows, one click from being filed
 * properly.
 */
function machineInventory({ machines, codexClients }) {
  const entries = new Map();
  const entryFor = (key, machineId) => {
    let entry = entries.get(key);
    if (!entry) {
      entry = {
        key,
        machine_id: machineId ?? null,
        legacy: !machineId,
        devices: [],
        codex: [],
        active: 0,
        revoked: 0,
        names: [],
        member_labels: [],
      };
      entries.set(key, entry);
    }
    return entry;
  };
  const remember = (entry, field, value) => {
    if (value && !entry[field].includes(value)) entry[field].push(value);
  };

  for (const machine of machines) {
    const key = machine.machine_id
      ? `machine:${machine.machine_id}`
      : `issuance:${machine.devices[0]?.id ?? entries.size}`;
    const entry = entryFor(key, machine.machine_id);
    entry.devices.push(...machine.devices);
    entry.active += machine.active_devices;
    entry.revoked += machine.revoked_devices;
    for (const device of machine.devices) {
      remember(entry, 'names', device.name);
      remember(entry, 'member_labels', device.member_label);
    }
  }

  codexClients.forEach((client, index) => {
    const key = client.machine_id
      ? `machine:${client.machine_id}`
      : `codex:${client.account_id}:${index}`;
    const entry = entryFor(key, client.machine_id);
    entry.codex.push(client);
    if (client.revoked) entry.revoked += 1;
    else entry.active += 1;
    remember(entry, 'names', client.name);
  });

  return [...entries.values()].map((entry) => ({
    ...entry,
    // Only the console's own rows can be filed under a machine: `clients.json`
    // belongs to the dispenser and this process reads it, never writes it.
    mergeable: entry.legacy && entry.devices.length === 1 && entry.codex.length === 0,
  }));
}

/**
 * `section` names the provider partition this card is being rendered inside, so
 * a machine that holds both a Claude and a Codex credential shows only the ones
 * belonging to the tab being looked at. Rendering all of them under a provider
 * heading would put the mixed list back inside the card and undo the split one
 * level down; null keeps every row, for callers with no section.
 */
function machineEntryView(entry, {
  accounts, csrf, machineOptions, groupNames = [], section = null, deviceProvider = null,
}) {
  const accountFor = (id) => accounts.find((account) => account.id === id) ?? null;
  const inSection = (device) => !section || !deviceProvider || deviceProvider(device) === section;
  const codexInSection = !section || section === 'codex';
  // Everything a person might type to find this machine, flattened and lowercased
  // for the overview's client-side keyword filter: machine handle, every device /
  // codex client name, every member label, and every account alias it holds.
  const searchText = [
    entry.machine_id,
    ...(entry.names ?? []),
    ...(entry.member_labels ?? []),
    ...entry.devices.map((device) => accountFor(device.account_id)?.alias),
    ...entry.codex.map((client) => accountFor(client.account_id)?.alias),
  ].filter(Boolean).join(' ').toLowerCase();
  const rows = [
    ...entry.devices.filter(inSection).map((device) => ({
      revoked: Boolean(device.revoked_at),
      html: consoleCredentialRow(device, accounts, csrf, groupNames),
    })),
    ...(codexInSection ? entry.codex : []).map((client) => ({
      revoked: client.revoked,
      html: codexCredentialRow(client, accountFor(client.account_id)),
    })),
  ];
  const activeRows = rows.filter((row) => !row.revoked).map((row) => row.html).join('');
  const revokedRows = rows.filter((row) => row.revoked).map((row) => row.html).join('');
  const revokedCount = rows.filter((row) => row.revoked).length;
  const head = `<thead><tr>
    <th data-i18n="credential">Credential</th>
    <th data-i18n="credential-type">Type</th>
    <th data-i18n="account">Account</th>
    <th data-i18n="credential-status">Credential status</th>
    <th data-i18n="last-seen">Last seen</th>
    <th data-i18n="action">Action</th>
  </tr></thead>`;
  // A new machine name gives the credential a handle of its own, which is what
  // a private account's machine list needs.
  const mergeControl = entry.mergeable
    ? `<form method="post" action="/devices/${encodeURIComponent(entry.devices[0].id)}/machine" class="merge-form">
          <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
          ${machineOptions ? `<label><span data-i18n="merge-into-machine">File this credential under a machine</span>
            <select name="machine_id"><option value="" data-i18n="merge-new-machine">New machine (name it below)</option>${machineOptions}</select>
          </label>` : ''}
          <label><span data-i18n="merge-machine-name">New machine name</span>
            <input name="machine_name" pattern="[A-Za-z0-9][A-Za-z0-9._-]{0,63}" maxlength="64" placeholder="my-macbook">
          </label>
          <div><button type="submit" class="secondary" data-i18n="merge-credential">Merge</button></div>
        </form>`
    : '';
  // Two different histories produce a handle-less Codex row and the registry does
  // not record which one this is, so the note names both rather than asserting
  // the flattering one. Saying "it reports a handle at its next enrollment" was
  // false for every row the console minted itself: the generated installer ships
  // pull.js, never enroll.js, so such a machine never reaches /enroll at all and
  // would have waited forever for a resolution that cannot arrive.
  const codexLegacyNote = entry.legacy && !entry.mergeable
    ? '<p class="muted tiny" data-i18n="codex-legacy-note">This Codex credential carries no machine handle: it was either enrolled before handles existed, in which case the agent on that machine reports one at its next enrollment, or minted by this console on a machine\'s behalf, in which case it never will — the generated installer runs pull.js, not enroll.js. The console reads the dispenser\'s registry and cannot write a handle into it either way.</p>'
    : '';

  return `<article class="machine" data-machine-key="${escapeHtml(entry.key)}" data-machine-legacy="${entry.legacy}" data-search="${escapeHtml(searchText)}">
    <div class="machine-head">
      <div>
        <div class="machine-title">${entry.machine_id
          ? `<code>${escapeHtml(entry.machine_id)}</code>`
          : '<span data-i18n="unattributed-credential">Unattributed credential</span>'}</div>
        <div class="muted tiny">${escapeHtml(entry.names.join(', ') || '—')}</div>
        ${entry.member_labels.length ? `<div class="muted tiny">${escapeHtml(entry.member_labels.join(', '))}</div>` : ''}
      </div>
      <div class="machine-tags">
        ${entry.legacy ? '<span class="badge legacy" data-i18n="legacy-no-handle">No machine handle</span>' : ''}
        <span class="badge credential-active">${entry.active} <span data-i18n="count-active">active</span></span>
        ${entry.revoked ? `<span class="badge credential-revoked">${entry.revoked} <span data-i18n="count-revoked">revoked</span></span>` : ''}
      </div>
    </div>
    <div class="table-wrap"><table>${head}<tbody>${activeRows
      || '<tr><td colspan="6" class="empty" data-i18n="no-active-credentials">No active credential.</td></tr>'}</tbody></table></div>
    ${revokedCount ? `<details data-revoked-credentials="${revokedCount}" data-persist-details="revoked-${escapeHtml(entry.key)}">
      <summary><span data-i18n="revoked-credentials">Revoked credentials</span> (${revokedCount})</summary>
      <div class="table-wrap"><table>${head}<tbody>${revokedRows}</tbody></table></div>
    </details>` : ''}
    ${mergeControl}
    ${codexLegacyNote}
  </article>`;
}

const METRICS_HOUR_OPTIONS = Object.freeze([
  { value: 24, label: 'Last 24 hours', i18n: 'metrics-hours-24' },
  { value: 168, label: 'Last 7 days', i18n: 'metrics-hours-168' },
  { value: 720, label: 'Last 30 days', i18n: 'metrics-hours-720' },
]);
const MAX_METRIC_MARKERS = 16;
const UNATTRIBUTED_MACHINE_VALUE = '__unattributed__';

function finiteMetricNumber(value, { min = 0, max = Number.MAX_SAFE_INTEGER, fallback = 0 } = {}) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.min(max, Math.max(min, numeric));
}

function metricCount(value) {
  return Math.round(finiteMetricNumber(value, { max: 9_000_000_000_000_000 }));
}

function metricTokenNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric < 0) return null;
  return Math.min(9_000_000_000_000_000, Math.round(numeric));
}

function metricTokenKnownCount(source, totalField) {
  const suffix = totalField.slice('total'.length);
  const lowerCamel = `${suffix.slice(0, 1).toLowerCase()}${suffix.slice(1)}`;
  for (const key of [`${totalField}KnownCount`, `${lowerCamel}KnownCount`]) {
    if (Object.hasOwn(source ?? {}, key)) return metricCount(source[key]);
  }
  return 0;
}

function metricTokenText(value) {
  return value === null ? '—' : metricDisplayNumber(value);
}

/** The same value abbreviated for a headline, keeping `—` for unknown. */
function metricTokenHeadline(value) {
  return value === null ? '—' : metricCompactNumber(value);
}

const TOKEN_METRIC_FIELDS = Object.freeze([
  'totalInputTokens',
  'totalCacheCreationInputTokens',
  'totalCacheReadInputTokens',
  'totalOutputTokens',
]);

const TOKEN_ROW_FIELDS = Object.freeze([
  ...TOKEN_METRIC_FIELDS,
  'totalInputTokensKnownCount',
  'totalCacheCreationInputTokensKnownCount',
  'totalCacheReadInputTokensKnownCount',
  'totalOutputTokensKnownCount',
  'usageUnavailableCount',
  'usagePartialCount',
  'usageCompleteCount',
  'tokenApplicable',
  'tokenTotalsOverflow',
]);

function emptyMetricRow(hourBucketMs) {
  return {
    hourBucketMs,
    requestCount: 0,
    successCount: 0,
    errorCount: 0,
    totalRequestBytes: 0,
    totalResponseBytes: 0,
    avgTtfbMs: null,
    avgDurationMs: null,
    totalInputTokens: null,
    totalCacheCreationInputTokens: null,
    totalCacheReadInputTokens: null,
    totalOutputTokens: null,
    totalInputTokensKnownCount: 0,
    totalCacheCreationInputTokensKnownCount: 0,
    totalCacheReadInputTokensKnownCount: 0,
    totalOutputTokensKnownCount: 0,
    usageUnavailableCount: 0,
    usagePartialCount: 0,
    usageCompleteCount: 0,
    tokenApplicable: false,
    tokenTotalsOverflow: false,
  };
}

function metricDuration(value) {
  if (value === null || value === undefined || value === '') return null;
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric < 0) return null;
  return Math.min(9_000_000_000_000_000, numeric);
}

function metricDisplayNumber(value, { decimals = 0 } = {}) {
  const numeric = finiteMetricNumber(value, { max: 9_000_000_000_000_000 });
  if (decimals === 0) return Math.round(numeric).toLocaleString('en-US');
  return numeric.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

/**
 * A KPI headline that fits its card.
 *
 * The grouped integer does not: at 1440px each of six KPI cards has ~145px of
 * inner width, and a 7-digit figure needs ~158px. Five of the six token cards
 * were being clipped to `1,887,…`, which cannot be told apart from 1.8 million
 * or 1.8 billion — the page's headline number carried no information at all.
 * The charts on this same page already abbreviate; this matches them, and the
 * exact figure stays in the title attribute and the line beneath.
 */
function metricCompactNumber(value) {
  const numeric = finiteMetricNumber(value, { max: 9_000_000_000_000_000 });
  const abs = Math.abs(numeric);
  const scale = abs >= 1e12 ? [1e12, 'T']
    : abs >= 1e9 ? [1e9, 'B']
      : abs >= 1e6 ? [1e6, 'M']
        : abs >= 10_000 ? [1e3, 'K']
          : null;
  // Below 10,000 the exact number is both short enough and more useful.
  if (!scale) return Math.round(numeric).toLocaleString('en-US');
  const scaled = numeric / scale[0];
  return `${scaled.toLocaleString('en-US', {
    minimumFractionDigits: scaled < 100 ? 1 : 0,
    maximumFractionDigits: scaled < 100 ? 1 : 0,
  })}${scale[1]}`;
}

function metricHourLabel(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return '—';
  const date = new Date(numeric);
  if (!Number.isFinite(date.getTime())) return '—';
  return `${date.toISOString().slice(0, 16).replace('T', ' ')}Z`;
}

/**
 * The hour cell of a raw hourly table, in UTC. The table carries
 * data-utc-hours and the client rewrites its first column in the reader's
 * zone: a <time> per row would push a 30-day page past its size budget.
 */
function metricHourCell(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || !Number.isFinite(new Date(numeric).getTime())) return '<td>—</td>';
  return `<td>${utcText(numeric, { zone: false })}</td>`;
}

function normalizeMetricRows(hourly, { tokenRows = false } = {}) {
  if (!Array.isArray(hourly)) return [];
  return hourly.map((row) => ({
    ...emptyMetricRow(Number(row?.hourBucketMs)),
    requestCount: metricCount(row?.requestCount),
    successCount: metricCount(row?.successCount),
    errorCount: metricCount(row?.errorCount),
    totalRequestBytes: metricCount(row?.totalRequestBytes),
    totalResponseBytes: metricCount(row?.totalResponseBytes),
    avgTtfbMs: metricDuration(row?.avgTtfbMs),
    avgDurationMs: metricDuration(row?.avgDurationMs),
    totalInputTokens: metricTokenNumber(row?.totalInputTokens),
    totalCacheCreationInputTokens: metricTokenNumber(row?.totalCacheCreationInputTokens),
    totalCacheReadInputTokens: metricTokenNumber(row?.totalCacheReadInputTokens),
    totalOutputTokens: metricTokenNumber(row?.totalOutputTokens),
    totalInputTokensKnownCount: metricTokenKnownCount(row, 'totalInputTokens'),
    totalCacheCreationInputTokensKnownCount: metricTokenKnownCount(row, 'totalCacheCreationInputTokens'),
    totalCacheReadInputTokensKnownCount: metricTokenKnownCount(row, 'totalCacheReadInputTokens'),
    totalOutputTokensKnownCount: metricTokenKnownCount(row, 'totalOutputTokens'),
    usageUnavailableCount: metricCount(row?.usageUnavailableCount),
    usagePartialCount: metricCount(row?.usagePartialCount),
    usageCompleteCount: metricCount(row?.usageCompleteCount),
    tokenApplicable: tokenRows,
    tokenTotalsOverflow: row?.tokenTotalsOverflow === true,
  }));
}

function normalizeMetricTokenTotals(totals) {
  const source = totals ?? {};
  return {
    totalInputTokens: metricTokenNumber(source.totalInputTokens),
    totalCacheCreationInputTokens: metricTokenNumber(source.totalCacheCreationInputTokens),
    totalCacheReadInputTokens: metricTokenNumber(source.totalCacheReadInputTokens),
    totalOutputTokens: metricTokenNumber(source.totalOutputTokens),
    totalInputTokensKnownCount: metricTokenKnownCount(source, 'totalInputTokens'),
    totalCacheCreationInputTokensKnownCount: metricTokenKnownCount(source, 'totalCacheCreationInputTokens'),
    totalCacheReadInputTokensKnownCount: metricTokenKnownCount(source, 'totalCacheReadInputTokens'),
    totalOutputTokensKnownCount: metricTokenKnownCount(source, 'totalOutputTokens'),
    usageUnavailableCount: metricCount(source.usageUnavailableCount),
    usagePartialCount: metricCount(source.usagePartialCount),
    usageCompleteCount: metricCount(source.usageCompleteCount),
    tokenTotalsOverflow: source.tokenTotalsOverflow === true,
  };
}

function mergeMetricRows(requestRows, tokenRows) {
  const rows = new Map();
  for (const row of requestRows) rows.set(row.hourBucketMs, { ...row });
  for (const row of tokenRows) {
    const current = rows.get(row.hourBucketMs) ?? emptyMetricRow(row.hourBucketMs);
    for (const field of TOKEN_ROW_FIELDS) current[field] = row[field];
    rows.set(row.hourBucketMs, current);
  }
  return [...rows.values()].sort((left, right) => left.hourBucketMs - right.hourBucketMs);
}

function metricOption(value, label, selected, { i18n = null } = {}) {
  const normalizedValue = String(value ?? '');
  const text = String(label ?? normalizedValue);
  const selectedAttribute = normalizedValue === selected ? ' selected' : '';
  const translationAttribute = i18n ? ` data-i18n="${escapeHtml(i18n)}"` : '';
  return `<option value="${escapeHtml(normalizedValue)}"${selectedAttribute}${translationAttribute}>${escapeHtml(text)}</option>`;
}

function metricOptions(values, selected, allLabel, allI18n) {
  const options = Array.isArray(values) ? values : [];
  const seen = new Set();
  const rendered = [metricOption('', allLabel, selected, { i18n: allI18n })];
  for (const option of options) {
    const value = String(option?.value ?? '');
    if (!value || seen.has(value)) continue;
    seen.add(value);
    rendered.push(metricOption(value, option?.label, selected));
  }
  if (selected && !seen.has(selected)) {
    rendered.push(metricOption(selected, selected, selected));
  }
  return rendered.join('');
}

function metricMachineOptions(values, selected, unattributedMachine) {
  const options = Array.isArray(values) ? values : [];
  const seen = new Set();
  const selectedMachine = selected || '';
  const effectiveSelected = unattributedMachine ? UNATTRIBUTED_MACHINE_VALUE : selectedMachine;
  const rendered = [metricOption('', 'All machines', effectiveSelected, { i18n: 'metrics-all-machines' })];
  for (const option of options) {
    const value = String(option?.value ?? '');
    if (!value || value === UNATTRIBUTED_MACHINE_VALUE || seen.has(value)) continue;
    seen.add(value);
    rendered.push(metricOption(value, option?.label, effectiveSelected));
  }
  if (selectedMachine && !seen.has(selectedMachine)) {
    rendered.push(metricOption(selectedMachine, selectedMachine, effectiveSelected));
  }
  rendered.push(metricOption(
    UNATTRIBUTED_MACHINE_VALUE,
    'Unattributed (no machine handle)',
    effectiveSelected,
    { i18n: 'metrics-unattributed-machine' },
  ));
  return rendered.join('');
}

function metricSvgNumber(value) {
  const numeric = finiteMetricNumber(value, { max: 9_000_000_000_000_000 });
  return Number(numeric.toFixed(2));
}

function metricPolyline(rows, getter, maxValue, plot) {
  if (!rows.length) return '';
  const denominator = Math.max(rows.length - 1, 1);
  let open = false;
  // The plot is 644 units wide, so a 720-hour range asks for more vertices than there are columns
  // to draw them in. Emitting one vertex per pixel column keeps the shape and the gaps while
  // bounding the path: eight devices over thirty days otherwise push this page past its size cap.
  let lastColumn = null;
  return rows.map((row, index) => {
    const rawValue = getter(row);
    if (rawValue === null || rawValue === undefined || rawValue === '') {
      open = false;
      lastColumn = null;
      return '';
    }
    const value = finiteMetricNumber(rawValue, { max: maxValue });
    const x = plot.left + (plot.width * index) / denominator;
    const y = plot.top + plot.height - (plot.height * value) / Math.max(maxValue, 1);
    const column = Math.round(x);
    if (open && column === lastColumn) return '';
    const command = open ? 'L' : 'M';
    open = true;
    lastColumn = column;
    return `${command} ${metricSvgNumber(x)} ${metricSvgNumber(y)}`;
  }).filter(Boolean).join(' ');
}

function metricPoints(rows, getter, maxValue, plot, className, {
  label = className,
  labelI18n = '',
  formatValue = metricDisplayNumber,
} = {}) {
  if (!rows.length) return '';
  const denominator = Math.max(rows.length - 1, 1);
  // Sample known values, not raw row positions. Otherwise a sparse singleton
  // between two sampled positions has only an SVG moveto and becomes invisible.
  const knownIndexes = rows
    .map((row, index) => {
      const value = getter(row);
      return value === null || value === undefined || value === '' ? null : index;
    })
    .filter((index) => index !== null);
  const indexes = knownIndexes.length <= MAX_METRIC_MARKERS
    ? knownIndexes
    : [...new Set(Array.from({ length: MAX_METRIC_MARKERS }, (_, marker) => (
      knownIndexes[Math.round((marker * (knownIndexes.length - 1)) / (MAX_METRIC_MARKERS - 1))]
    )))];
  return indexes.map((index) => {
    const row = rows[index];
    const rawValue = getter(row);
    if (rawValue === null || rawValue === undefined || rawValue === '') return '';
    const value = finiteMetricNumber(rawValue, { max: maxValue });
    const x = plot.left + (plot.width * index) / denominator;
    const y = plot.top + plot.height - (plot.height * value) / Math.max(maxValue, 1);
    const pointTail = `${metricHourLabel(row.hourBucketMs)} · ${formatValue(value)}`;
    const pointLabel = `${label} · ${pointTail}`;
    return `<circle class="metrics-point ${escapeHtml(className)}" cx="${metricSvgNumber(x)}" cy="${metricSvgNumber(y)}" r="3" aria-hidden="true"><title data-metric-point-title data-metric-series-key="${escapeHtml(labelI18n)}" data-metric-point-tail="${escapeHtml(pointTail)}">${escapeHtml(pointLabel)}</title></circle>`;
  }).filter(Boolean).join('');
}

function metricSvgChart({
  id,
  title,
  titleI18n,
  description,
  descriptionI18n,
  emptyI18n,
  emptyText,
  rows,
  series,
  maxValue = null,
  formatValue = metricDisplayNumber,
}) {
  const titleId = `${id}-title`;
  const descriptionId = `${id}-description`;
  const width = 720;
  const height = 260;
  const plot = { left: 54, top: 24, width: 644, height: 184 };
  const safeRows = Array.isArray(rows) ? rows : [];
  const values = safeRows.flatMap((row) => series
    .map((entry) => entry.getter(row))
    .filter((value) => value !== null && value !== undefined && value !== '')
    .map((value) => finiteMetricNumber(value, { max: 9_000_000_000_000_000 })));
  const scale = Math.max(1, finiteMetricNumber(maxValue ?? Math.max(...values, 0), {
    max: 9_000_000_000_000_000,
  }));
  const titleAttribute = titleI18n ? ` data-i18n="${escapeHtml(titleI18n)}"` : '';
  const descriptionAttribute = descriptionI18n ? ` data-i18n="${escapeHtml(descriptionI18n)}"` : '';
  const labelledBy = `${titleId} ${descriptionId}`;
  const commonStart = `<svg role="img" aria-labelledby="${escapeHtml(labelledBy)}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
    <title id="${escapeHtml(titleId)}"${titleAttribute}>${escapeHtml(title)}</title>
    <desc id="${escapeHtml(descriptionId)}"${descriptionAttribute}>${escapeHtml(description)}</desc>`;
  if (!safeRows.length || !values.length) {
    return `${commonStart}
    <text class="metrics-axis" x="${width / 2}" y="${height / 2}" text-anchor="middle" data-i18n="${escapeHtml(emptyI18n)}">${escapeHtml(emptyText)}</text>
  </svg>`;
  }

  const tickValues = [0, scale / 2, scale];
  const grid = tickValues.map((value) => {
    const y = plot.top + plot.height - (plot.height * value) / scale;
    return `<line class="metrics-grid-line" x1="${plot.left}" x2="${plot.left + plot.width}" y1="${metricSvgNumber(y)}" y2="${metricSvgNumber(y)}"></line>
      <text class="metrics-axis" x="${plot.left - 8}" y="${metricSvgNumber(y + 4)}" text-anchor="end">${escapeHtml(formatValue(value))}</text>`;
  }).join('');
  const firstLabel = metricHourLabel(safeRows[0].hourBucketMs);
  const lastLabel = metricHourLabel(safeRows[safeRows.length - 1].hourBucketMs);
  const xLabels = safeRows.length === 1
    ? `<text class="metrics-axis" x="${plot.left}" y="${height - 12}" text-anchor="middle">${escapeHtml(firstLabel)}</text>`
    : `<text class="metrics-axis" x="${plot.left}" y="${height - 12}" text-anchor="start">${escapeHtml(firstLabel)}</text>
      <text class="metrics-axis" x="${plot.left + plot.width}" y="${height - 12}" text-anchor="end">${escapeHtml(lastLabel)}</text>`;
  const paths = series.map((entry) => `<path class="metrics-line ${escapeHtml(entry.className)}"${entry.dashArray ? ` stroke-dasharray="${escapeHtml(entry.dashArray)}"` : ''} d="${escapeHtml(metricPolyline(safeRows, entry.getter, scale, plot))}"></path>`).join('');
  const points = series.map((entry) => metricPoints(
    safeRows,
    entry.getter,
    scale,
    plot,
    entry.className,
    { label: entry.label, labelI18n: entry.i18n, formatValue },
  )).join('');
  return `${commonStart}
    ${grid}
    <line class="metrics-grid-line" x1="${plot.left}" x2="${plot.left}" y1="${plot.top}" y2="${plot.top + plot.height}"></line>
    <line class="metrics-grid-line" x1="${plot.left}" x2="${plot.left + plot.width}" y1="${plot.top + plot.height}" y2="${plot.top + plot.height}"></line>
    ${paths}
    ${points}
    ${xLabels}
  </svg>`;
}

function metricLegend(series) {
  return `<div class="metrics-legend">
    ${series.map((entry) => `<span class="metrics-legend-item"><span class="metrics-swatch ${escapeHtml(entry.className)}" aria-hidden="true"></span><span data-i18n="${escapeHtml(entry.i18n)}">${escapeHtml(entry.label)}</span></span>`).join('')}
  </div>`;
}

function tokenSummaryCard({ label, i18n, value, knownCount }) {
  return `<article class="card summary">
    <span class="muted" data-i18n="${escapeHtml(i18n)}">${escapeHtml(label)}</span>
    <strong>${escapeHtml(metricTokenText(value))}</strong>
    <span class="metrics-token-known"><span data-i18n="metrics-token-known-count">Known values</span>: ${escapeHtml(metricDisplayNumber(knownCount))}</span>
  </article>`;
}

function tokenCoverageNotice(totals) {
  const hasAnyTotal = TOKEN_METRIC_FIELDS.some((field) => totals[field] !== null);
  const hasUnknownTotal = TOKEN_METRIC_FIELDS.some((field) => totals[field] === null);
  const complete = totals.usageCompleteCount;
  const partial = totals.usagePartialCount;
  const unavailable = totals.usageUnavailableCount;
  const hasKnownValue = TOKEN_METRIC_FIELDS.some((field) => (
    totals[`${field}KnownCount`] > 0
  ));
  let i18n = 'metrics-token-coverage-unavailable';
  let text = 'Token usage is unavailable for this selection; — means unknown, not zero.';
  let className = 'notice';
  if (totals.tokenTotalsOverflow) {
    if (partial > 0 || unavailable > 0) {
      i18n = 'metrics-token-coverage-overflow-lower-bound';
      text = 'At least one total is too large to display exactly, and partial or unavailable usage makes the visible sums lower bounds.';
    } else {
      i18n = 'metrics-token-coverage-overflow';
      text = 'At least one token total is too large to display exactly; raw per-request counts remain stored.';
    }
    className = 'notice error';
  } else if (hasAnyTotal && (partial > 0 || unavailable > 0)) {
    i18n = 'metrics-token-coverage-lower-bound';
    text = 'Token totals are a lower bound; partial or unavailable usage is not treated as zero.';
    className = 'notice error';
  } else if (complete > 0 && hasUnknownTotal) {
    i18n = 'metrics-token-coverage-complete-with-unknown';
    text = 'Usage records are complete, but — categories were not reported by the provider.';
  } else if (hasAnyTotal && !hasUnknownTotal && (complete > 0 || hasKnownValue)) {
    i18n = 'metrics-token-coverage-complete';
    text = 'Token totals are exact for complete usage records.';
    className = 'notice success';
  }
  return `<div class="${className} metrics-token-coverage" role="note">
    <p><span data-i18n="${i18n}">${text}</span></p>
    <p class="tiny">
      <span data-i18n="metrics-token-complete-count">Complete</span>: ${escapeHtml(metricDisplayNumber(complete))}
      · <span data-i18n="metrics-token-partial-count">Partial</span>: ${escapeHtml(metricDisplayNumber(partial))}
      · <span data-i18n="metrics-token-unavailable-count">Unavailable</span>: ${escapeHtml(metricDisplayNumber(unavailable))}
    </p>
  </div>`;
}

function metricUsageCoverage(row) {
  const allKnown = TOKEN_METRIC_FIELDS.every((field) => row[field] !== null);
  if (!row.tokenApplicable) {
    return '<span data-i18n="metrics-usage-not-applicable">Not applicable</span>';
  }
  if (row.tokenTotalsOverflow) {
    return '<span data-i18n="metrics-usage-overflow">Too large to total exactly</span>';
  }
  if (row.usageCompleteCount > 0 && row.usagePartialCount === 0
    && row.usageUnavailableCount === 0) {
    return allKnown
      ? '<span data-i18n="metrics-usage-complete">Complete</span>'
      : '<span data-i18n="metrics-usage-complete-with-unknown">Complete / some categories unknown</span>';
  }
  if (TOKEN_METRIC_FIELDS.some((field) => row[field] !== null)
    || row.usagePartialCount > 0) {
    return '<span data-i18n="metrics-usage-partial">Partial / lower bound</span>';
  }
  return '<span data-i18n="metrics-usage-unavailable">Unavailable</span>';
}

function metricsTable(rows, { wrapped = true } = {}) {
  const sourceRows = Array.isArray(rows) ? rows : [];
  const tableRows = sourceRows.slice(-200);
  const truncated = sourceRows.length > tableRows.length;
  const body = tableRows.length
    ? tableRows.map((row) => `<tr>
        ${metricHourCell(row.hourBucketMs)}
        <td>${escapeHtml(metricDisplayNumber(row.requestCount))}</td>
        <td>${escapeHtml(metricDisplayNumber(row.successCount))}</td>
        <td>${escapeHtml(metricDisplayNumber(row.errorCount))}</td>
        <td>${escapeHtml(metricDisplayNumber(row.totalRequestBytes))}</td>
        <td>${escapeHtml(metricDisplayNumber(row.totalResponseBytes))}</td>
        <td>${row.avgTtfbMs === null ? '—' : escapeHtml(metricDisplayNumber(row.avgTtfbMs, { decimals: 1 }))}</td>
        <td>${row.avgDurationMs === null ? '—' : escapeHtml(metricDisplayNumber(row.avgDurationMs, { decimals: 1 }))}</td>
        <td>${escapeHtml(metricTokenText(row.totalInputTokens))}</td>
        <td>${escapeHtml(metricTokenText(row.totalCacheCreationInputTokens))}</td>
        <td>${escapeHtml(metricTokenText(row.totalCacheReadInputTokens))}</td>
        <td>${escapeHtml(metricTokenText(row.totalOutputTokens))}</td>
        <td>${metricUsageCoverage(row)}</td>
      </tr>`).join('')
    : '<tr><td colspan="13" class="empty" data-i18n="metrics-no-data">No matching request data for this period.</td></tr>';
  const contents = `${truncated ? '<p class="notice metrics-comparison-note" role="note" data-i18n="metrics-hourly-table-truncated">The hourly table shows the latest 200 rows; older rows are omitted.</p>' : ''}
    <div class="metrics-table-wrap">
      <table class="metrics-table" data-utc-hours>
        <caption class="muted tiny" data-i18n="metrics-hourly-table-caption">Hourly request and token details</caption>
        <thead><tr>
        <th scope="col" data-i18n="metrics-hour">Hour (UTC)</th>
        <th scope="col" data-i18n="metrics-request-count">Requests</th>
        <th scope="col" data-i18n="metrics-success-count">Successes</th>
        <th scope="col" data-i18n="metrics-error-count">Errors</th>
        <th scope="col" data-i18n="metrics-request-bytes">Request bytes</th>
        <th scope="col" data-i18n="metrics-response-bytes">Response bytes</th>
        <th scope="col" data-i18n="metrics-avg-ttfb">Avg TTFB (ms)</th>
        <th scope="col" data-i18n="metrics-avg-duration">Avg duration (ms)</th>
        <th scope="col" data-i18n="metrics-total-input-tokens">Input tokens</th>
        <th scope="col" data-i18n="metrics-total-cache-creation-input-tokens">Cache creation input tokens</th>
        <th scope="col" data-i18n="metrics-total-cache-read-input-tokens">Cache read input tokens</th>
        <th scope="col" data-i18n="metrics-total-output-tokens">Output tokens</th>
        <th scope="col" data-i18n="metrics-usage-coverage">Usage coverage</th>
        </tr></thead>
        <tbody>${body}</tbody>
      </table>
    </div>`;
  return wrapped
    ? `<details class="metrics-hourly-details"${truncated ? '' : ' open'}>
      <summary data-i18n="metrics-hourly-table-toggle">Show hourly details</summary>
      ${contents}
    </details>`
    : contents;
}

const DEVICE_COMPARISON_INPUT_FIELDS = Object.freeze([
  ['inputTokens', 'inputTokensKnownCount'],
  ['cacheCreationInputTokens', 'cacheCreationInputTokensKnownCount'],
  ['cacheReadInputTokens', 'cacheReadInputTokensKnownCount'],
]);
const DEVICE_COMPARISON_OUTPUT_FIELDS = Object.freeze([['outputTokens', 'outputTokensKnownCount']]);
const DEVICE_COMPARISON_DASHES = Object.freeze([
  null,
  '8 5',
  '2 4',
  '12 4 2 4',
  '3 3',
  '16 4 2 4',
  '5 3 1 3',
  '10 3 2 3',
]);

function normalizeDeviceComparison(input = {}) {
  const devices = [];
  const seen = new Set();
  for (const device of Array.isArray(input.devices) ? input.devices : []) {
    const value = String(device?.value ?? device?.deviceId ?? device?.id ?? '');
    if (!value || seen.has(value) || devices.length >= 8) continue;
    seen.add(value);
    devices.push({ value, label: String(device?.label ?? device?.name ?? value) });
  }
  const rows = Array.isArray(input.rows) ? input.rows : [];
  const buckets = new Map();
  for (const row of rows) {
    const hourBucketMs = Number(row?.hourBucketMs ?? row?.hour_bucket_ms);
    if (!Number.isFinite(hourBucketMs)) continue;
    const deviceId = String(row?.deviceId ?? row?.device_id ?? row?.device ?? '');
    if (!deviceId || !seen.has(deviceId)) continue;
    const bucket = buckets.get(hourBucketMs) ?? { hourBucketMs };
    bucket[`input:${deviceId}`] = deviceComparisonInputSum(row);
    bucket[`output:${deviceId}`] = deviceComparisonOutput(row);
    buckets.set(hourBucketMs, bucket);
  }
  return {
    devices,
    rows: [...buckets.values()].sort((left, right) => left.hourBucketMs - right.hourBucketMs),
    sourceRows: rows,
    devicesTruncated: input.devicesTruncated === true || (Array.isArray(input.devices) && input.devices.length > 8),
    hoursTruncated: input.hoursTruncated === true,
    unavailableDeviceCount: metricCount(input.unavailableDeviceCount),
    legacyTruncated: input.truncated === true
      && input.devicesTruncated !== true
      && input.hoursTruncated !== true,
  };
}

// Keeps the server-rendered fallback chart on the same lower-bound footing as the payload in
// lib/metrics-chart-data.js: every known category counts, and a point is a gap only when nothing
// about the hour is known. Demanding that no request in the hour be unknown discarded whole hours
// of real tokens, and did so hardest for the devices with the most requests per hour.
function deviceComparisonSum(row, fields) {
  let sum = 0;
  let known = false;
  for (const [field, knownField] of fields) {
    if (!deviceComparisonFieldKnown(row, field, knownField)) continue;
    known = true;
    sum += metricTokenNumber(row?.[field]);
    if (!Number.isSafeInteger(sum)) return null;
  }
  return known ? sum : null;
}

function deviceComparisonFieldKnown(row, field, knownField) {
  const value = metricTokenNumber(row?.[field]);
  if (value === null) return false;
  if (!Object.hasOwn(row ?? {}, knownField)) return true;
  return metricCount(row?.[knownField]) > 0;
}

function deviceComparisonInputSum(row) {
  return deviceComparisonSum(row, DEVICE_COMPARISON_INPUT_FIELDS);
}

function deviceComparisonOutput(row) {
  return deviceComparisonSum(row, DEVICE_COMPARISON_OUTPUT_FIELDS);
}

function deviceComparisonAnyKnown(row) {
  return [...DEVICE_COMPARISON_INPUT_FIELDS, ...DEVICE_COMPARISON_OUTPUT_FIELDS]
    .some(([field, knownField]) => deviceComparisonFieldKnown(row, field, knownField));
}

function deviceComparisonUnknownCount(row) {
  for (const key of ['unknownCount', 'unknownTokenCount', 'unknownCategories']) {
    if (row && row[key] !== null && row[key] !== undefined && row[key] !== '') {
      return metricCount(row[key]);
    }
  }
  const fields = [...DEVICE_COMPARISON_INPUT_FIELDS, ...DEVICE_COMPARISON_OUTPUT_FIELDS];
  const unknown = fields.reduce((count, [field, knownField]) => (
    deviceComparisonFieldKnown(row, field, knownField) ? count : count + 1
  ), 0);
  return row?.tokenTotalsOverflow === true ? unknown + 1 : unknown;
}

function deviceComparisonCoverage(rows) {
  const sourceRows = rows.filter(Boolean);
  let complete = 0;
  let partial = 0;
  let unavailable = 0;
  let knownPoints = 0;
  let unknownPoints = 0;
  for (const row of sourceRows) {
    const state = String(row?.coverage ?? row?.usageState ?? row?.responseState ?? '').toLowerCase();
    const unknown = deviceComparisonUnknownCount(row);
    const rowPartial = metricCount(row?.usagePartialCount);
    const rowUnavailable = metricCount(row?.usageUnavailableCount);
    unknownPoints += unknown > 0 ? 1 : 0;
    if (deviceComparisonAnyKnown(row)) knownPoints += 1;
    if (rowUnavailable > 0 || state === 'unavailable' || state === 'missing') unavailable += 1;
    else if (rowPartial > 0 || state === 'partial' || state === 'lower_bound') partial += 1;
    else if (state === 'complete' || state === 'completed') complete += 1;
    else if (deviceComparisonInputSum(row) === null && deviceComparisonOutput(row) === null) unavailable += 1;
    else if (unknown > 0) partial += 1;
    else complete += 1;
  }
  const state = partial > 0 || unavailable > 0
    ? (knownPoints > 0 ? 'partial' : 'unavailable')
    : (complete > 0 ? 'complete' : 'unavailable');
  return { state, complete, partial, unavailable, knownPoints, unknownPoints };
}

function deviceComparisonCoverageView(coverage) {
  const key = coverage.state === 'complete'
    ? 'metrics-device-comparison-complete'
    : coverage.state === 'partial'
      ? 'metrics-device-comparison-partial'
      : 'metrics-device-comparison-unavailable';
  const text = coverage.state === 'complete'
    ? 'Complete'
    : coverage.state === 'partial'
      ? 'Partial / lower bound'
      : 'Unavailable';
  return `<span data-i18n="${key}">${text}</span>`;
}

function deviceComparisonView(input) {
  const comparison = normalizeDeviceComparison(input);
  if (!comparison.devices.length) {
    return `<section class="metrics-device-section metrics-device-section-empty">
      <div class="metrics-section-heading">
        <div><h2 data-i18n="metrics-device-comparison-heading">Device intelligence</h2>
        <p class="muted tiny" data-i18n="metrics-device-comparison-description">Compare known token volume and hourly trends across the busiest devices. Unknown values stay as gaps, never zero.</p></div>
      </div>
      <article class="metrics-chart-panel metrics-chart-panel-wide metrics-chart-empty">
        <p class="metrics-empty" data-i18n="metrics-device-comparison-no-data">No cross-device token comparison data is available.</p>
      </article>
    </section>`;
  }
  const comparisonTableSource = [...comparison.sourceRows]
    .sort((left, right) => Number(right.hourBucketMs ?? right.hour_bucket_ms) - Number(left.hourBucketMs ?? left.hour_bucket_ms))
    .slice(0, 200);
  const comparisonTableBounded = comparison.sourceRows.length > comparisonTableSource.length;
  const sourceRowsByDevice = new Map(comparison.devices.map((device) => [device.value, []]));
  for (const row of comparison.sourceRows) {
    const deviceId = String(row?.deviceId ?? row?.device_id ?? row?.device ?? '');
    if (sourceRowsByDevice.has(deviceId)) sourceRowsByDevice.get(deviceId).push(row);
  }
  const deviceSeries = (side) => comparison.devices.map((device, index) => ({
    className: `device-${index}`,
    dashArray: DEVICE_COMPARISON_DASHES[index],
    i18n: 'metrics-device-comparison-known-sum',
    label: device.label,
    getter: (row) => row[`${side}:${device.value}`],
  }));
  const inputChart = metricSvgChart({
    id: 'metrics-device-input-comparison-chart',
    title: 'Hourly input-side known tokens by device',
    titleI18n: 'metrics-device-input-comparison-heading',
    description: 'Each line is a lower bound: the input, cache creation and cache read tokens that are known; an hour with none stays a gap.',
    descriptionI18n: 'metrics-device-input-comparison-description',
    emptyI18n: 'metrics-device-comparison-no-data',
    emptyText: 'No cross-device token comparison data is available.',
    rows: comparison.rows,
    series: deviceSeries('input'),
    formatValue: (value) => metricDisplayNumber(value),
  });
  const outputChart = metricSvgChart({
    id: 'metrics-device-output-comparison-chart',
    title: 'Hourly output tokens by device',
    titleI18n: 'metrics-device-output-comparison-heading',
    description: 'Each line is output_tokens; unknown output values create a gap and are not treated as zero.',
    descriptionI18n: 'metrics-device-output-comparison-description',
    emptyI18n: 'metrics-device-comparison-no-data',
    emptyText: 'No cross-device token comparison data is available.',
    rows: comparison.rows,
    series: deviceSeries('output'),
    formatValue: (value) => metricDisplayNumber(value),
  });
  const legend = comparison.devices.map((device, index) => {
    const coverage = deviceComparisonCoverage(sourceRowsByDevice.get(device.value) ?? []);
    return `<div class="metrics-legend-item" data-device-comparison="${escapeHtml(device.value)}">
      <span class="metrics-swatch device-${index}" aria-hidden="true"></span>
      <span><span data-i18n="metrics-device-comparison-device">Device</span>: ${escapeHtml(device.label)}</span>
      <span class="tiny"><span data-i18n="metrics-device-comparison-known-points">Known points</span>: ${escapeHtml(String(coverage.knownPoints))}; <span data-i18n="metrics-device-comparison-unknown-points">Unknown points</span>: ${escapeHtml(String(coverage.unknownPoints))}; ${deviceComparisonCoverageView(coverage)}</span>
    </div>`;
  }).join('');
  const tableRows = comparison.devices.flatMap((device) => (
    comparisonTableSource.filter((row) => String(row?.deviceId ?? row?.device_id ?? row?.device ?? '') === device.value).map((row) => `<tr>
      ${metricHourCell(row.hourBucketMs ?? row.hour_bucket_ms)}
      <td>${escapeHtml(device.label)}</td>
      <td>${escapeHtml(metricTokenText(row.inputTokens ?? row.totalInputTokens))}</td>
      <td>${escapeHtml(metricTokenText(row.cacheCreationInputTokens ?? row.totalCacheCreationInputTokens))}</td>
      <td>${escapeHtml(metricTokenText(row.cacheReadInputTokens ?? row.totalCacheReadInputTokens))}</td>
      <td>${escapeHtml(metricTokenText(row.outputTokens ?? row.totalOutputTokens))}</td>
      <td>${deviceComparisonCoverageView(deviceComparisonCoverage([row]))}</td>
    </tr>`)
  )).join('');
  const truncatedNotice = [
    comparison.devicesTruncated
      ? '<p class="notice metrics-comparison-note" role="note" data-i18n="metrics-device-comparison-devices-truncated">Showing at most eight devices; additional devices are omitted.</p>'
      : '',
    comparison.hoursTruncated
      ? '<p class="notice metrics-comparison-note" role="note" data-i18n="metrics-device-comparison-hours-truncated">The hourly comparison is bounded; some hours are omitted.</p>'
      : '',
    comparisonTableBounded
      ? '<p class="notice metrics-comparison-note" role="note" data-i18n="metrics-device-comparison-table-truncated">The raw table shows the latest 200 rows; older rows are omitted.</p>'
      : '',
    comparison.unavailableDeviceCount > 0
      ? `<p class="notice metrics-comparison-note" role="note"><span data-i18n="metrics-device-comparison-unavailable-devices">Some devices were unavailable for comparison.</span> <strong>${escapeHtml(String(comparison.unavailableDeviceCount))}</strong></p>`
      : '',
    comparison.legacyTruncated
      ? '<p class="notice metrics-comparison-note" role="note" data-i18n="metrics-device-comparison-truncated">Comparison data is bounded; some devices or hours may be omitted.</p>'
      : '',
  ].join('');
  const chips = comparison.devices.map((device) => (
    `<span class="metrics-device-chip" title="${escapeHtml(device.label)}">${escapeHtml(device.label)}</span>`
  )).join('');
  return `<section class="metrics-device-section">
    <div class="metrics-section-heading">
      <div>
        <h2 data-i18n="metrics-device-comparison-heading">Device intelligence</h2>
        <p class="muted tiny" data-i18n="metrics-device-comparison-description">Compare known token volume and hourly trends across the busiest devices. Unknown values stay as gaps, never zero.</p>
        <p class="muted tiny" data-i18n="metrics-device-comparison-scope">This comparison follows the member, account, model, and time filters; it intentionally ignores the single-device machine selector.</p>
      </div>
      <div class="metrics-device-chips" aria-label="Compared devices">${chips}</div>
    </div>
    <article class="metrics-chart-panel metrics-chart-panel-compact">
      <h3 data-i18n="metrics-device-ranking-heading">Known tokens by device</h3>
      <p class="metrics-chart-copy" data-i18n="metrics-device-ranking-description">Input-side known tokens and output tokens for this period.</p>
      <div class="metrics-chart-host metrics-chart-host-compact" data-metrics-chart="device-ranking" hidden></div>
      <div class="metrics-chart-fallback">
        <div class="metrics-legend">${legend || '<span class="metrics-empty" data-i18n="metrics-device-comparison-no-data">No cross-device token comparison data is available.</span>'}</div>
      </div>
    </article>
    <article class="metrics-chart-panel metrics-chart-panel-compact">
      <div class="metrics-chart-heading">
        <div>
          <h3 data-i18n="metrics-device-trend-heading">Hourly device trend</h3>
          <p class="metrics-chart-copy" data-i18n="metrics-device-trend-description">Toggle between input-side known tokens and output tokens.</p>
        </div>
        <div class="metrics-segmented" aria-label="Device token metric">
          <button type="button" class="active" data-device-metric="input" aria-pressed="true" data-i18n="metrics-device-toggle-input">Input side</button>
          <button type="button" data-device-metric="output" aria-pressed="false" data-i18n="metrics-device-toggle-output">Output</button>
        </div>
      </div>
      <div class="metrics-chart-host metrics-chart-host-compact" data-metrics-chart="device-trend" hidden></div>
      <details class="metrics-chart-fallback" data-persist-details="device-static-fallback">
        <summary data-i18n="metrics-static-fallback-toggle">Show static chart fallback</summary>
        <h3 data-i18n="metrics-device-input-comparison-heading">Hourly input-side known tokens by device</h3>
        ${inputChart}
        <h3 data-i18n="metrics-device-output-comparison-heading">Hourly output tokens by device</h3>
        ${outputChart}
      </details>
    </article>
    <div class="metrics-device-notes">${truncatedNotice}</div>
    <details class="metrics-comparison-raw metrics-table-card" data-persist-details="device-raw-table">
      <summary data-i18n="metrics-device-comparison-table-toggle">Show raw comparison table</summary>
      <p class="metrics-scroll-hint" data-i18n="metrics-scroll-table-hint">Swipe horizontally to inspect every column.</p>
      <div class="metrics-comparison-table-wrap"><table class="metrics-table metrics-comparison-table" data-utc-hours>
        <caption class="muted tiny" data-i18n="metrics-device-comparison-table-caption">Raw four-category values and coverage fallback</caption>
        <thead><tr><th scope="col" data-i18n="metrics-hour">Hour (UTC)</th><th scope="col" data-i18n="metrics-device-comparison-device">Device</th><th scope="col" data-i18n="metrics-total-input-tokens">Input tokens</th><th scope="col" data-i18n="metrics-total-cache-creation-input-tokens">Cache creation input tokens</th><th scope="col" data-i18n="metrics-total-cache-read-input-tokens">Cache read input tokens</th><th scope="col" data-i18n="metrics-total-output-tokens">Output tokens</th><th scope="col" data-i18n="metrics-device-comparison-coverage">Coverage</th></tr></thead>
        <tbody>${tableRows || '<tr><td colspan="7" class="empty" data-i18n="metrics-device-comparison-no-data">No cross-device token comparison data is available.</td></tr>'}</tbody>
      </table></div>
    </details>
  </section>`;
}

function metricKnownTokenTotal(totals) {
  if (totals?.tokenTotalsOverflow === true) return null;
  const values = [
    totals?.totalInputTokens,
    totals?.totalCacheCreationInputTokens,
    totals?.totalCacheReadInputTokens,
    totals?.totalOutputTokens,
  ].map(metricTokenNumber).filter((value) => value !== null);
  if (!values.length) return null;
  let sum = 0;
  for (const value of values) {
    sum += value;
    if (!Number.isSafeInteger(sum)) return null;
  }
  return sum;
}

function metricsBreakdownFallback(rows, emptyKey, emptyText) {
  const normalized = (Array.isArray(rows) ? rows : []).map((row) => ({
    label: String(row?.label ?? row?.groupValue ?? '—'),
    value: metricKnownTokenTotal(row),
  })).filter((row) => row.value !== null)
    .sort((left, right) => right.value - left.value || left.label.localeCompare(right.label))
    .slice(0, 8);
  if (!normalized.length) {
    return `<p class="metrics-empty" data-i18n="${escapeHtml(emptyKey)}">${escapeHtml(emptyText)}</p>`;
  }
  return `<ol class="metrics-chart-fallback-list">${normalized.map((row) => `<li>
    <span title="${escapeHtml(row.label)}">${escapeHtml(row.label)}</span>
    <strong>${escapeHtml(metricDisplayNumber(row.value))}</strong>
  </li>`).join('')}</ol>`;
}

function metricsChartPanel({
  kind,
  title,
  titleI18n,
  description,
  descriptionI18n,
  fallback,
  wide = false,
  compact = false,
}) {
  return `<article class="metrics-chart-panel${wide ? ' metrics-chart-panel-wide' : ''}">
    <h2 data-i18n="${escapeHtml(titleI18n)}">${escapeHtml(title)}</h2>
    <p class="metrics-chart-copy" data-i18n="${escapeHtml(descriptionI18n)}">${escapeHtml(description)}</p>
    <div class="metrics-chart-host${compact ? ' metrics-chart-host-compact' : ''}" data-metrics-chart="${escapeHtml(kind)}" hidden></div>
    <div class="metrics-chart-fallback">${fallback}</div>
  </article>`;
}

export function metricsView({
  range = {},
  filters = {},
  options = {},
  totals = {},
  hourly = [],
  tokenTotals = {},
  tokenHourly = [],
  deviceTokenComparison = {},
  accountTokenBreakdown = [],
  modelTokenBreakdown = [],
  openMode = false,
  metricsAvailable = true,
  droppedMetrics = 0,
  error = null,
  metricsAsset = null,
}) {
  const selectedHours = Number(filters.hours);
  const hours = METRICS_HOUR_OPTIONS.some((option) => option.value === selectedHours)
    ? selectedHours
    : METRICS_HOUR_OPTIONS[0].value;
  const fromText = String(filters.fromText ?? '');
  const toText = String(filters.toText ?? '');
  const hasAbsoluteWindow = Boolean(filters.hasAbsoluteWindow);
  const invalidWindow = Boolean(filters.invalidWindow);
  const clampedWindow = Boolean(filters.clampedWindow);
  const spanHours = Number(filters.spanHours) || hours;
  const selectedMachine = String(filters.machineId ?? '');
  const selectedMember = String(filters.memberLabel ?? '');
  const selectedAccount = String(filters.accountId ?? '');
  const selectedModel = String(filters.model ?? '');
  const unattributedMachine = Boolean(filters.unattributedMachine);
  const requestRows = normalizeMetricRows(hourly);
  const tokenRows = normalizeMetricRows(tokenHourly, { tokenRows: true });
  const rows = mergeMetricRows(requestRows, tokenRows);
  const normalizedTokenTotals = normalizeMetricTokenTotals(tokenTotals);
  const allTotal = metricCount(totals.all);
  const consumptionTotal = metricCount(totals.consumption);
  const requestSeries = [
    { className: 'total', i18n: 'metrics-series-total', label: 'All requests', getter: (row) => row.requestCount },
    { className: 'success', i18n: 'metrics-series-success', label: 'Successful requests', getter: (row) => row.successCount },
    { className: 'error', i18n: 'metrics-series-error', label: 'Error requests', getter: (row) => row.errorCount },
  ];
  const latencySeries = [
    { className: 'ttfb', i18n: 'metrics-series-ttfb', label: 'Average TTFB (ms)', getter: (row) => row.avgTtfbMs },
    { className: 'duration', i18n: 'metrics-series-duration', label: 'Average duration (ms)', getter: (row) => row.avgDurationMs },
  ];
  const tokenSeries = [
    { className: 'input', i18n: 'metrics-series-input-tokens', label: 'Input tokens', getter: (row) => row.totalInputTokens },
    { className: 'cache-create', i18n: 'metrics-series-cache-creation-input-tokens', label: 'Cache creation input tokens', getter: (row) => row.totalCacheCreationInputTokens },
    { className: 'cache-read', i18n: 'metrics-series-cache-read-input-tokens', label: 'Cache read input tokens', getter: (row) => row.totalCacheReadInputTokens },
    { className: 'output', i18n: 'metrics-series-output-tokens', label: 'Output tokens', getter: (row) => row.totalOutputTokens },
  ];
  const requestChart = metricSvgChart({
    id: 'metrics-requests-chart',
    title: 'Hourly request volume',
    titleI18n: 'metrics-request-volume',
    description: 'Hourly all-request, successful-request, and error counts.',
    descriptionI18n: 'metrics-request-volume-description',
    emptyI18n: 'metrics-no-data',
    emptyText: 'No matching request data for this period.',
    rows,
    series: requestSeries,
    formatValue: (value) => metricDisplayNumber(value),
  });
  const latencyChart = metricSvgChart({
    id: 'metrics-latency-chart',
    title: 'Hourly request latency',
    titleI18n: 'metrics-latency',
    description: 'Hourly average time to first byte and total request duration in milliseconds.',
    descriptionI18n: 'metrics-latency-description',
    emptyI18n: 'metrics-no-data',
    emptyText: 'No matching request data for this period.',
    rows,
    series: latencySeries,
    formatValue: (value) => metricDisplayNumber(value, { decimals: 1 }),
  });
  const tokenChart = metricSvgChart({
    id: 'metrics-tokens-chart',
    title: 'Hourly token usage',
    titleI18n: 'metrics-token-trend',
    description: 'Hourly input, cache creation, cache read, and output token totals; unknown values are omitted rather than treated as zero.',
    descriptionI18n: 'metrics-token-trend-description',
    emptyI18n: 'metrics-token-no-data',
    emptyText: 'Token usage is unavailable; unknown values are not zero.',
    rows: tokenRows,
    series: tokenSeries,
    formatValue: (value) => metricDisplayNumber(value),
  });
  const deviceComparison = deviceComparisonView(deviceTokenComparison);
  const availabilityNotice = !metricsAvailable
    ? '<div class="notice error" role="status"><span data-i18n="metrics-unavailable">Request metrics are temporarily unavailable.</span></div>'
    : '';
  const dropped = metricCount(droppedMetrics);
  const droppedNotice = dropped > 0
    ? `<div class="notice error" role="status"><span data-i18n="metrics-incomplete">Some request metadata could not be stored; charts may be incomplete.</span> <strong>${escapeHtml(metricDisplayNumber(dropped))}</strong></div>`
    : '';
  const errorNotice = error
    ? `<div class="notice error" role="alert"><span data-i18n="metrics-error">The metrics page could not load its data.</span><br><span class="tiny">${escapeHtml(error)}</span></div>`
    : '';
  // A rejected window silently falling back to the preset would answer a question
  // the operator did not ask, with numbers that look like an answer to the one
  // they did.
  const windowNotice = invalidWindow
    ? '<div class="notice error" role="alert" data-i18n="metrics-window-invalid">That time window could not be read, or it ends before it starts. Showing the period preset instead.</div>'
    : (clampedWindow
      ? `<div class="notice" role="status"><span data-i18n="metrics-window-clamped">The window was wider than the 30 days the hourly charts can draw, so it starts later than requested.</span> <strong>${escapeHtml(String(spanHours))}h</strong></div>`
      : '');
  const hourOptions = METRICS_HOUR_OPTIONS.map((option) => metricOption(
    option.value,
    option.label,
    String(hours),
    { i18n: option.i18n },
  )).join('');
  const knownTokenTotal = metricKnownTokenTotal(normalizedTokenTotals);
  const coverageCount = normalizedTokenTotals.usageCompleteCount
    + normalizedTokenTotals.usagePartialCount
    + normalizedTokenTotals.usageUnavailableCount;
  const coveragePercent = coverageCount > 0
    ? Math.round((normalizedTokenTotals.usageCompleteCount / coverageCount) * 1000) / 10
    : null;
  const coveragePartial = normalizedTokenTotals.usagePartialCount > 0
    || normalizedTokenTotals.usageUnavailableCount > 0
    || normalizedTokenTotals.tokenTotalsOverflow;
  const chartParams = new URLSearchParams();
  // Only the one that actually produced the rows travels to the chart endpoint,
  // so the series can never disagree with the table above it.
  if (hasAbsoluteWindow) {
    if (fromText) chartParams.set('from', fromText);
    if (toText) chartParams.set('to', toText);
  } else {
    chartParams.set('hours', String(hours));
  }
  const effectiveMachine = unattributedMachine ? UNATTRIBUTED_MACHINE_VALUE : selectedMachine;
  if (effectiveMachine) chartParams.set('machine_id', effectiveMachine);
  if (selectedMember) chartParams.set('member_label', selectedMember);
  if (selectedAccount) chartParams.set('account_id', selectedAccount);
  if (selectedModel) chartParams.set('model', selectedModel);
  const metricsEndpoint = `/metrics/chart-data?${chartParams.toString()}`;
  const rangeLabel = hasAbsoluteWindow
    ? `${fromText || '…'} → ${toText || 'now'}`
    : (METRICS_HOUR_OPTIONS.find((option) => option.value === hours)?.label ?? `${hours} hours`);
  const accountFallback = metricsBreakdownFallback(
    accountTokenBreakdown,
    'metrics-breakdown-no-data',
    'No account token totals are available.',
  );
  const modelFallback = metricsBreakdownFallback(
    modelTokenBreakdown,
    'metrics-breakdown-no-data',
    'No model token totals are available.',
  );
  const accountBreakdownAvailable = accountTokenBreakdown.some((row) => metricKnownTokenTotal(row) !== null);
  const modelBreakdownAvailable = modelTokenBreakdown.some((row) => metricKnownTokenTotal(row) !== null);
  const breakdownPanels = [
    accountBreakdownAvailable ? metricsChartPanel({
      kind: 'accounts',
      title: 'Usage by account',
      titleI18n: 'metrics-account-breakdown-heading',
      description: 'Top accounts ranked by known token total.',
      descriptionI18n: 'metrics-account-breakdown-description',
      fallback: accountFallback,
      compact: true,
    }) : '',
    modelBreakdownAvailable ? metricsChartPanel({
      kind: 'models',
      title: 'Usage by model',
      titleI18n: 'metrics-model-breakdown-heading',
      description: 'Top models ranked by known token total.',
      descriptionI18n: 'metrics-model-breakdown-description',
      fallback: modelFallback,
      compact: true,
    }) : '',
  ].join('');
  return layout('Token usage', `
    <section class="stack metrics-dashboard" data-metrics-dashboard data-metrics-endpoint="${escapeHtml(metricsEndpoint)}">
      ${availabilityNotice}
      ${droppedNotice}
      ${errorNotice}
      ${windowNotice}
      <header class="metrics-page-hero">
        <div>
          <div class="metrics-eyebrow"><span class="metrics-status-dot${coveragePartial ? ' partial' : ''}" aria-hidden="true"></span><span data-i18n="metrics-label">Usage intelligence</span></div>
          <h1 data-i18n="metrics-heading">Token usage</h1>
          <p class="muted" data-i18n="metrics-intro">Explore hourly Claude gateway token consumption, request health, and device trends with exact unknown-value handling.</p>
        </div>
        <div class="actions">
          <a class="button secondary" href="/" data-i18n="back-dashboard">Back to dashboard</a>
          <a class="button secondary" href="/conversations" data-i18n="metrics-conversations-link">View conversations</a>
        </div>
      </header>
      <div class="metrics-status-strip" role="status">
        <span><strong>${escapeHtml(rangeLabel)}</strong> · ${hasAbsoluteWindow ? 'UTC' : '<span data-time-zone-name>UTC</span>'}</span>
        <span><span data-i18n="metrics-total-requests">All requests</span>: <strong>${escapeHtml(metricDisplayNumber(allTotal))}</strong></span>
        <span><span data-i18n="metrics-consumption-requests">Consumption requests</span>: <strong>${escapeHtml(metricDisplayNumber(consumptionTotal))}</strong></span>
        <span><span data-i18n="metrics-status-coverage">Complete coverage</span>: <strong>${coveragePercent === null ? '—' : `${escapeHtml(metricDisplayNumber(coveragePercent, { decimals: 1 }))}%`}</strong></span>
        <span data-i18n="metrics-unknown-zero">— means unknown, never zero</span>
      </div>
      <details class="metrics-filter-details" data-persist-details="filters" open>
        <summary data-i18n="metrics-filter-toggle">Filters</summary>
        <form method="get" action="/metrics" class="card metrics-filters" data-reset-scroll>
          <h2 class="metrics-filter-heading" data-i18n="metrics-filter-heading">Filter usage</h2>
          <label><span data-i18n="metrics-filter-hours">Period</span>
            <select name="hours">${hourOptions}</select>
            <p class="muted tiny" data-i18n="metrics-filter-window-hint">Ignored while an explicit window is set below.</p>
          </label>
          <label><span data-i18n="metrics-filter-from">From (UTC)</span>
            <input type="datetime-local" name="from" value="${escapeHtml(fromText)}" data-autoapply>
          </label>
          <label><span data-i18n="metrics-filter-to">To (UTC)</span>
            <input type="datetime-local" name="to" value="${escapeHtml(toText)}" data-autoapply>
          </label>
          <label><span data-i18n="metrics-filter-machine">Machine</span>
            <select name="machine_id">${metricMachineOptions(options.machines, selectedMachine, unattributedMachine)}</select>
          </label>
          <label><span data-i18n="metrics-filter-member">Member label</span>
            <select name="member_label">${metricOptions(options.members, selectedMember, 'All members', 'metrics-all-members')}</select>
          </label>
          <label><span data-i18n="metrics-filter-account">Account</span>
            <select name="account_id" data-autoapply>${metricOptions(options.accounts, selectedAccount, 'All accounts', 'metrics-all-accounts')}</select>
          </label>
          <label><span data-i18n="metrics-filter-model">Model</span>
            <select name="model" data-autoapply>${metricOptions(options.models, selectedModel, 'All models', 'metrics-all-models')}</select>
          </label>
          <div class="filter-actions">
            <button type="submit" data-i18n="metrics-apply-filters">Apply</button>
            <a class="button secondary" href="/metrics" data-i18n="metrics-reset-filters">Reset</a>
          </div>
        </form>
      </details>
      <div class="metrics-kpi-grid">
        <article class="metrics-kpi metrics-kpi-primary">
          <span data-i18n="metrics-known-total">Known token total</span>
          <strong title="${escapeHtml(metricTokenText(knownTokenTotal))}">${escapeHtml(metricTokenHeadline(knownTokenTotal))}</strong>
          <small data-i18n="${coveragePartial ? 'metrics-known-total-lower-bound' : 'metrics-known-total-exact'}">${coveragePartial ? 'Lower bound for the selected period' : 'Exact across complete reported categories'}</small>
        </article>
        <article class="metrics-kpi metrics-kpi-input"><span data-i18n="metrics-token-input">Input tokens</span>
          <strong title="${escapeHtml(metricTokenText(normalizedTokenTotals.totalInputTokens))}">${escapeHtml(metricTokenHeadline(normalizedTokenTotals.totalInputTokens))}</strong>
          <small><span data-i18n="metrics-token-known-count">Known values</span>: ${escapeHtml(metricDisplayNumber(normalizedTokenTotals.totalInputTokensKnownCount))}</small>
        </article>
        <article class="metrics-kpi metrics-kpi-output"><span data-i18n="metrics-token-output">Output tokens</span>
          <strong title="${escapeHtml(metricTokenText(normalizedTokenTotals.totalOutputTokens))}">${escapeHtml(metricTokenHeadline(normalizedTokenTotals.totalOutputTokens))}</strong>
          <small><span data-i18n="metrics-token-known-count">Known values</span>: ${escapeHtml(metricDisplayNumber(normalizedTokenTotals.totalOutputTokensKnownCount))}</small>
        </article>
        <article class="metrics-kpi metrics-kpi-cache-read"><span data-i18n="metrics-token-cache-read">Cache read input tokens</span>
          <strong title="${escapeHtml(metricTokenText(normalizedTokenTotals.totalCacheReadInputTokens))}">${escapeHtml(metricTokenHeadline(normalizedTokenTotals.totalCacheReadInputTokens))}</strong>
          <small><span data-i18n="metrics-token-known-count">Known values</span>: ${escapeHtml(metricDisplayNumber(normalizedTokenTotals.totalCacheReadInputTokensKnownCount))}</small>
        </article>
        <article class="metrics-kpi metrics-kpi-cache-create"><span data-i18n="metrics-token-cache-creation">Cache creation input tokens</span>
          <strong title="${escapeHtml(metricTokenText(normalizedTokenTotals.totalCacheCreationInputTokens))}">${escapeHtml(metricTokenHeadline(normalizedTokenTotals.totalCacheCreationInputTokens))}</strong>
          <small><span data-i18n="metrics-token-known-count">Known values</span>: ${escapeHtml(metricDisplayNumber(normalizedTokenTotals.totalCacheCreationInputTokensKnownCount))}</small>
        </article>
        <article class="metrics-kpi"><span data-i18n="metrics-consumption-requests">Consumption requests</span>
          <strong title="${escapeHtml(metricDisplayNumber(consumptionTotal))}">${escapeHtml(metricCompactNumber(consumptionTotal))}</strong>
          <small><span data-i18n="metrics-request-outcomes">Successful / errors</span>: ${escapeHtml(metricDisplayNumber(metricCount(totals.success)))} / ${escapeHtml(metricDisplayNumber(metricCount(totals.errors)))}</small>
        </article>
      </div>
      ${tokenCoverageNotice(normalizedTokenTotals)}
      <div class="metrics-analytics-grid">
        ${metricsChartPanel({
          kind: 'tokens',
          title: 'Hourly token composition',
          titleI18n: 'metrics-token-trend',
          description: 'Stacked known token categories on a real time axis; gaps stay unknown.',
          descriptionI18n: 'metrics-token-trend-description',
          fallback: `${tokenChart}${metricLegend(tokenSeries)}`,
          wide: true,
        })}
        ${metricsChartPanel({
          kind: 'requests',
          title: 'Request health',
          titleI18n: 'metrics-request-volume',
          description: 'Hourly total, successful, and error requests.',
          descriptionI18n: 'metrics-request-volume-description',
          fallback: `${requestChart}${metricLegend(requestSeries)}`,
          compact: true,
        })}
        ${metricsChartPanel({
          kind: 'latency',
          title: 'Latency',
          titleI18n: 'metrics-latency',
          description: 'Average time to first byte and total duration.',
          descriptionI18n: 'metrics-latency-description',
          fallback: `${latencyChart}${metricLegend(latencySeries)}`,
          compact: true,
        })}
        ${breakdownPanels}
        ${deviceComparison}
      </div>
      <details class="metrics-table-card metrics-hourly-details" data-persist-details="hourly-table">
        <summary data-i18n="metrics-hourly-table-toggle">Show hourly details</summary>
        <p class="metrics-scroll-hint" data-i18n="metrics-scroll-table-hint">Swipe horizontally to inspect every column.</p>
        ${metricsTable(rows, { wrapped: false })}
      </details>
      <details class="metrics-privacy-details" data-persist-details="methodology">
        <summary data-i18n="metrics-methodology-toggle">Scope, privacy, and attribution</summary>
        <p class="muted tiny" data-i18n="metrics-claude-only">Token accounting covers Claude gateway traffic only. Codex clients connect directly to their provider and are not included.</p>
        <p class="muted tiny" data-i18n="metrics-intro-long">This page renders request metadata only. Request and response bodies are not shown here; eligible captured API turns appear under Conversations.</p>
        <p class="muted tiny" data-i18n="metrics-attribution-disclaimer">Member labels are self-entered and unverified. Use them only to observe usage trends; never use them for accountability or billing.</p>
      </details>
    </section>
  `, { openMode, activeTab: 'metrics', metricsAsset });
}

const API_FRAGMENT_RESPONSE_STATES = Object.freeze([
  'complete',
  'incomplete',
  'truncated',
  'unavailable',
]);
const CONVERSATION_RESPONSE_STATES = Object.freeze([
  'pending',
  'complete',
  'failed',
  'unavailable',
]);
const ALL_CONVERSATION_RESPONSE_STATES = new Set([
  ...API_FRAGMENT_RESPONSE_STATES,
  ...CONVERSATION_RESPONSE_STATES,
]);
const CONVERSATION_PERIOD_OPTIONS = Object.freeze([
  { value: 'all', label: 'All time', i18n: 'conversation-period-all' },
  { value: '24', label: 'Last 24 hours', i18n: 'conversation-period-24' },
  { value: '168', label: 'Last 7 days', i18n: 'conversation-period-168' },
  { value: '720', label: 'Last 30 days', i18n: 'conversation-period-720' },
]);
const CONVERSATION_LIMIT_OPTIONS = Object.freeze([25, 50]);
const MAX_CONVERSATION_FACETS = 100;
const MAX_CONVERSATION_SNIPPET_CHARS = 600;
const MAX_CONVERSATION_TIMELINE_TEXT_CHARS = 16 * 1024;

function conversationText(value) {
  return typeof value === 'string' ? value : '';
}

function conversationState(item) {
  const candidate = item?.responseState
    ?? item?.responseStatus
    ?? item?.response?.state
    ?? item?.response?.status;
  return ALL_CONVERSATION_RESPONSE_STATES.has(candidate) ? candidate : 'unavailable';
}

function conversationTimeHtml(value) {
  try {
    if (value === null || value === undefined || value === '') return '—';
    const numeric = Number(value);
    return timeHtml(Number.isFinite(numeric) && numeric >= 0 ? numeric : value, { seconds: true });
  } catch {
    return '—';
  }
}

function conversationCount(value) {
  const numeric = Number(value);
  if (!Number.isSafeInteger(numeric) || numeric < 0) return 0;
  return numeric;
}

function conversationStatusView(state) {
  const label = state.replaceAll('_', ' ');
  return `<span class="badge conversation-state ${escapeHtml(state)}" data-i18n="conversation-response-${escapeHtml(state)}">${escapeHtml(label)}</span>`;
}

const CONVERSATION_FAILURE_LABELS = Object.freeze({
  rate_limit: 'Rate limited',
  overloaded: 'Provider overloaded',
  authentication_failed: 'Authentication failed',
  oauth_org_not_allowed: 'Organization not allowed',
  billing_error: 'Billing error',
  invalid_request: 'Invalid request',
  model_not_found: 'Model not found',
  server_error: 'Provider server error',
  max_output_tokens: 'Maximum output reached',
  session_end: 'Session ended before final response',
  unavailable: 'Response unavailable',
  unknown: 'Unknown failure',
});

function conversationFailureView(value) {
  const code = Object.hasOwn(CONVERSATION_FAILURE_LABELS, value) ? value : 'unknown';
  return `<span class="tiny" data-i18n="conversation-failure-${code.replaceAll('_', '-')}">${CONVERSATION_FAILURE_LABELS[code]}</span>`;
}

function conversationPrivacyView(openMode, { reliable = false } = {}) {
  const heading = reliable
    ? '<h2 data-i18n="conversation-round-privacy-heading">Reliable conversation privacy</h2>'
    : '<h2 data-i18n="conversation-privacy-heading">Captured API fragment privacy</h2>';
  const notice = reliable
    ? '<p data-i18n="conversation-round-privacy-notice">Hook-enabled Claude Code profiles permanently store the exact Claude user-submitted prompt and final visible assistant response in this console. Every console member can read it. Hooks do not deny or terminate Claude, but a failed synchronous command hook may cause bounded delay. The device asserts this data; the gateway does not authenticate the human identity. Codex traffic is not covered.</p>'
    : '<p data-i18n="conversation-privacy-notice">This diagnostic archive permanently stores bounded Claude API request/response fragments. They may be client wrappers, reminders, or tool-loop intermediates and are not verified human conversations. Every console member can read them. Codex traffic is not covered.</p>';
  return `<div class="notice error conversation-disclosure" role="note">
    ${heading}
    ${notice}
    ${openMode ? '<p data-i18n="conversation-open-warning"><strong>Open mode:</strong> anyone on the tailnet who can reach this console can read every captured API turn; there is no identity and no reading audit. A member label is not an actor identity.</p>' : ''}
  </div>`;
}

function conversationSubnav(active) {
  return `<nav class="conversation-subnav" aria-label="Conversation views">
    <a href="/conversations" data-i18n="conversation-subnav-sessions"${active === 'sessions' ? ' aria-current="page"' : ''}>Conversations</a>
    <a href="/conversation-turns" data-i18n="conversation-subnav-turns"${active === 'turns' ? ' aria-current="page"' : ''}>API fragment diagnostics</a>
  </nav>`;
}

function conversationFormField(name, value) {
  return `<input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(value ?? '')}">`;
}

function conversationFormFields({
  q,
  period,
  fromText = '',
  toText = '',
  memberLabel,
  deviceId,
  accountId,
  model,
  responseState,
  limit,
  beforeId = null,
  beforeActivityMs = null,
}) {
  return [
    conversationFormField('q', q),
    conversationFormField('period', period),
    conversationFormField('from', fromText),
    conversationFormField('to', toText),
    conversationFormField('member_label', memberLabel),
    conversationFormField('device_id', deviceId),
    conversationFormField('account_id', accountId),
    conversationFormField('model', model),
    conversationFormField('response_state', responseState),
    conversationFormField('limit', limit),
    beforeId === null || beforeId === undefined ? '' : conversationFormField('before_id', beforeId),
    beforeActivityMs === null || beforeActivityMs === undefined
      ? ''
      : conversationFormField('before_activity_ms', beforeActivityMs),
  ].join('');
}

function conversationSnippetText(value) {
  const text = conversationText(value);
  if (text.length <= MAX_CONVERSATION_SNIPPET_CHARS) return text;
  return `${Array.from(text).slice(0, MAX_CONVERSATION_SNIPPET_CHARS).join('')}…`;
}

function conversationTimelineText(value) {
  const text = conversationText(value);
  const points = Array.from(text);
  if (points.length <= MAX_CONVERSATION_TIMELINE_TEXT_CHARS) {
    return { text, omitted: false };
  }
  return {
    text: points.slice(0, MAX_CONVERSATION_TIMELINE_TEXT_CHARS).join(''),
    omitted: true,
  };
}

function promptSourceI18n(source) {
  if (source === 'claude_hook') {
    return ['conversation-prompt-source-hook', 'Source: Claude Code UserPromptSubmit hook'];
  }
  if (source === 'wrapper_removed') {
    return ['conversation-prompt-source-wrapper', 'Source: recognized client wrapper removed'];
  }
  if (source === 'fallback_raw') {
    return ['conversation-prompt-source-fallback', 'Source: raw captured text (wrapper not recognized)'];
  }
  if (source === 'empty') {
    return ['conversation-prompt-source-empty', 'Source: unavailable'];
  }
  return ['conversation-prompt-source-captured', 'Source: captured API user text'];
}

function promptDisplayMetaView(display) {
  const [sourceI18n, sourceLabel] = promptSourceI18n(display?.source);
  return `<div class="conversation-prompt-meta" data-prompt-source="${escapeHtml(display?.source ?? 'empty')}" data-prompt-suffix-omitted="${display?.suffixOmitted === true ? 'true' : 'false'}" role="note">
    <span data-i18n="${sourceI18n}">${sourceLabel}</span>
    ${display?.suffixOmitted === true
      ? '<span data-i18n="conversation-prompt-suffix-omitted">A bounded suffix is omitted from this display; the omitted text is not shown.</span>'
      : ''}
  </div>`;
}

function promptDisplayInput(item, value) {
  return {
    text: value,
    promptBytes: item?.promptBytes,
    promptSource: item?.promptSource ?? item?.source ?? item?.promptDisplay?.source,
    promptSuffixOmitted: item?.promptSuffixOmitted === true
      || item?.promptDisplay?.suffixOmitted === true,
  };
}

function conversationFacetOptions(values, selected, allLabel, allI18n) {
  const options = Array.isArray(values) ? values : [];
  const seen = new Set();
  const selectedValue = String(selected ?? '');
  const rendered = [`<option value=""${selectedValue ? '' : ' selected'} data-i18n="${escapeHtml(allI18n)}">${escapeHtml(allLabel)}</option>`];
  for (const entry of options.slice(0, MAX_CONVERSATION_FACETS)) {
    const value = String(entry?.value ?? '');
    if (!value || seen.has(value)) continue;
    seen.add(value);
    const label = String(entry?.label ?? value);
    const count = Number.isSafeInteger(entry?.count) ? ` (${entry.count})` : '';
    const countAttribute = Number.isSafeInteger(entry?.count) ? ` data-facet-count="${entry.count}"` : '';
    rendered.push(`<option value="${escapeHtml(value)}"${value === selectedValue ? ' selected' : ''}${countAttribute}>${escapeHtml(`${label}${count}`)}</option>`);
  }
  if (selectedValue && !seen.has(selectedValue)) {
    rendered.push(`<option value="${escapeHtml(selectedValue)}" selected>${escapeHtml(selectedValue)}</option>`);
  }
  return rendered.join('');
}

function conversationFacetDatalist(values, selected) {
  const options = Array.isArray(values) ? values : [];
  const seen = new Set();
  const selectedValue = String(selected ?? '');
  const rendered = [];
  for (const entry of options.slice(0, MAX_CONVERSATION_FACETS)) {
    const value = String(entry?.value ?? '');
    if (!value || seen.has(value)) continue;
    seen.add(value);
    const label = String(entry?.label ?? value);
    const count = Number.isSafeInteger(entry?.count) ? ` (${entry.count})` : '';
    const countAttribute = Number.isSafeInteger(entry?.count) ? ` data-facet-count="${entry.count}"` : '';
    rendered.push(`<option value="${escapeHtml(value)}" label="${escapeHtml(`${label}${count}`)}"${countAttribute}></option>`);
  }
  if (selectedValue && !seen.has(selectedValue)) {
    rendered.push(`<option value="${escapeHtml(selectedValue)}" label="${escapeHtml(selectedValue)}"></option>`);
  }
  return rendered.join('');
}

function conversationActiveChips({ q, period, memberLabel, deviceId, accountId, model, responseState }) {
  const entries = [
    q ? ['conversation-filter-query', 'Query', q] : null,
    period && period !== 'all' ? ['conversation-filter-period', 'Period', period] : null,
    memberLabel ? ['conversation-filter-member', 'Member', memberLabel] : null,
    deviceId ? ['conversation-filter-device', 'Device', deviceId] : null,
    accountId ? ['conversation-filter-account', 'Account', accountId] : null,
    model ? ['conversation-filter-model', 'Model', model] : null,
    responseState ? ['conversation-filter-state', 'State', responseState] : null,
  ].filter(Boolean);
  if (!entries.length) return '';
  return `<div class="conversation-chip-list" aria-label="Active filters">
    ${entries.map(([i18n, label, value]) => `<span class="conversation-filter-chip"><span data-i18n="${i18n}">${label}</span>: ${escapeHtml(value)}</span>`).join('')}
  </div>`;
}

function conversationSnippetView(labelI18n, label, value, emptyI18n) {
  const text = conversationSnippetText(value);
  return `<div class="conversation-result-snippet">
    <strong data-i18n="${escapeHtml(labelI18n)}">${escapeHtml(label)}</strong>
    ${text ? `<p>${escapeHtml(text)}</p>` : `<div class="empty tiny" data-i18n="${escapeHtml(emptyI18n)}">Not captured</div>`}
  </div>`;
}

function conversationPromptSnippetView(item, { reliable = false } = {}) {
  // Schema v4 returns the bounded complete prompt alongside any FTS snippet so
  // legacy wrapper suffixes can be removed before display. Older callers only
  // have promptSnippet and keep the previous bounded fallback.
  const raw = item?.promptText ?? item?.promptSnippet;
  const display = derivePromptDisplay(promptDisplayInput(item, raw), {
    maxChars: MAX_CONVERSATION_SNIPPET_CHARS,
  });
  return `<div class="conversation-result-snippet">
    <strong data-i18n="${reliable ? 'conversation-user-message' : 'conversation-prompt'}">${reliable ? 'User-submitted message' : 'Captured API user text'}</strong>
    ${display.text
      ? `<p>${escapeHtml(display.text)}</p>`
      : '<div class="empty tiny" data-i18n="conversation-empty-prompt">Not captured</div>'}
    <p class="conversation-prompt-disclaimer" data-i18n="${reliable ? 'conversation-hook-prompt-disclaimer' : 'conversation-prompt-disclaimer'}">${reliable
      ? 'Captured directly from Claude Code UserPromptSubmit. It is exact client-submitted text, but the device does not authenticate the human identity.'
      : 'Captured from the final API user message; it may include client wrappers and is not guaranteed to be the user\'s original words.'}</p>
    ${promptDisplayMetaView(display)}
  </div>`;
}

function conversationItemView(item) {
  const id = item?.id === null || item?.id === undefined ? '' : String(item.id);
  const state = conversationState(item);
  const responseSnippet = item?.responseSnippet ?? item?.responseText;
  const dropped = item?.conversationCaptureState === 'dropped'
    || item?.captureState === 'dropped'
    || item?.queueState === 'dropped';
  const detailLink = id
    ? `<a class="button secondary" href="/conversation-turns/${escapeHtml(encodeURIComponent(id))}" data-i18n="conversation-open">Open API fragment</a>`
    : '';
  const device = item?.deviceName ?? item?.deviceId ?? '—';
  return `<article class="conversation-result-row" data-conversation-id="${escapeHtml(id)}">
    <div class="conversation-result-head">
      <div>
        <h2>${id ? `#${escapeHtml(id)}` : '<span data-i18n="conversation-unknown-id">API fragment</span>'}</h2>
        <div class="conversation-result-meta">
          <span><span data-i18n="conversation-captured-at">Captured</span>: ${conversationTimeHtml(item?.startedAtMs)}</span>
          <span><span data-i18n="conversation-member-label">Member label</span>: ${escapeHtml(item?.memberLabel ?? '—')}</span>
          <span><span data-i18n="conversation-device">Device</span>: ${escapeHtml(device)}</span>
          <span><span data-i18n="conversation-account">Account</span>: ${escapeHtml(item?.accountAlias ?? '—')}</span>
          ${item?.model ? `<span><span data-i18n="conversation-model">Model</span>: ${escapeHtml(item.model)}</span>` : ''}
        </div>
      </div>
      <div class="conversation-result-actions">${conversationStatusView(state)}${detailLink}</div>
    </div>
    ${dropped ? '<div class="notice error tiny conversation-queue-dropped" role="status" data-i18n="conversation-queue-dropped">API-turn capture was dropped by the bounded queue.</div>' : ''}
    <div class="conversation-result-snippets">
      ${conversationPromptSnippetView(item)}
      ${conversationSnippetView('conversation-response', 'Response', responseSnippet, 'conversation-empty-response')}
    </div>
  </article>`;
}

function conversationEnvelope({
  result,
  searchResult,
  search,
  items,
  nextBeforeId,
  nextBeforeActivityMs,
  error,
}) {
  const source = result ?? searchResult ?? search ?? {};
  return {
    items: Array.isArray(items) ? items : (Array.isArray(source.items) ? source.items : []),
    nextBeforeId: nextBeforeId ?? source.nextBeforeId ?? null,
    nextBeforeActivityMs: nextBeforeActivityMs ?? source.nextBeforeActivityMs ?? null,
    error: error ?? source.error ?? null,
    dropped: source.droppedConversations ?? source.queueDropped ?? null,
    facets: source.facets && typeof source.facets === 'object' && !Array.isArray(source.facets)
      ? source.facets
      : {},
    totalMatches: Number.isSafeInteger(source.totalMatches) ? source.totalMatches : null,
  };
}

function conversationSearchErrorView(error) {
  const code = typeof error === 'string' ? error : error?.code;
  if (code === 'conversation_filter_invalid') {
    return '<div class="notice error" role="alert" data-i18n="conversation-filter-invalid">One or more API-turn filters are invalid or too long. Clear the filters and try again.</div>';
  }
  if (code === 'search_query_too_short') {
    return '<div class="notice error" role="alert" data-i18n="conversation-search-query-too-short">Search query is too short for this API-turn archive. For large archives, enter at least three consecutive Chinese characters or more searchable text; remove standalone punctuation and split the query into simpler terms.</div>';
  }
  if (code === 'search_query_requires_indexed_terms') {
    return '<div class="notice error" role="alert" data-i18n="conversation-search-requires-indexed-terms">API-turn search needs indexed terms. For large archives, enter at least three consecutive Chinese characters, remove special punctuation, or split the query into simpler terms.</div>';
  }
  return '<div class="notice error" role="alert" data-i18n="conversation-search-error">API-turn search could not be completed.</div>';
}

export function conversationsView({
  fragment = false,
  result = null,
  searchResult = null,
  search = null,
  items = null,
  nextBeforeId = null,
  q = '',
  beforeId = '',
  period = 'all',
  fromText = '',
  toText = '',
  memberLabel = '',
  deviceId = '',
  accountId = '',
  model = '',
  responseState = '',
  limit = 25,
  openMode = false,
  error = null,
  droppedConversations = null,
  queueDropped = null,
  dropped = null,
  conversationDropped = null,
  conversationQueueDropped = null,
} = {}) {
  const envelope = conversationEnvelope({ result, searchResult, search, items, nextBeforeId, error });
  const query = typeof q === 'string' ? q : String(q ?? '');
  const normalizedLimit = Number(limit) === 1
    ? 1
    : CONVERSATION_LIMIT_OPTIONS.includes(Number(limit)) ? Number(limit) : 25;
  const normalizedPeriod = CONVERSATION_PERIOD_OPTIONS.some((option) => option.value === String(period))
    ? String(period)
    : 'all';
  const normalizedMember = String(memberLabel ?? '');
  const normalizedDevice = String(deviceId ?? '');
  const normalizedAccount = String(accountId ?? '');
  const normalizedModel = String(model ?? '');
  const normalizedState = API_FRAGMENT_RESPONSE_STATES.includes(String(responseState))
    ? String(responseState)
    : '';
  const facets = envelope.facets ?? {};
  const droppedCount = conversationCount(
    envelope.dropped
      ?? conversationQueueDropped
      ?? queueDropped
      ?? conversationDropped
      ?? droppedConversations
      ?? dropped,
  );
  const itemsView = envelope.items.map(conversationItemView).join('');
  const errorNotice = envelope.error === null || envelope.error === undefined
    ? ''
    : conversationSearchErrorView(envelope.error);
  const droppedNotice = droppedCount > 0
    ? `<div class="notice error conversation-queue-dropped" role="alert"><span data-i18n="conversation-queue-dropped">API-turn capture was dropped by the bounded queue.</span> <strong>${escapeHtml(String(droppedCount))}</strong></div>`
    : '';
  const facetNotice = facets.truncated === true
    ? '<div class="notice" role="note" data-i18n="conversation-facets-truncated">Some filter values are omitted from the list; a selected value remains available.</div>'
    : '';
  const totalMatches = envelope.totalMatches === null || envelope.totalMatches === undefined
    ? envelope.items.length
    : envelope.totalMatches;
  const periodOptions = CONVERSATION_PERIOD_OPTIONS.map((option) => (
    `<option value="${escapeHtml(option.value)}"${normalizedPeriod === option.value ? ' selected' : ''} data-i18n="${escapeHtml(option.i18n)}">${escapeHtml(option.label)}</option>`
  )).join('');
  const stateOptions = [
    '<option value="" data-i18n="conversation-all-states">All response states</option>',
    ...API_FRAGMENT_RESPONSE_STATES.map((state) => `<option value="${escapeHtml(state)}"${normalizedState === state ? ' selected' : ''} data-i18n="conversation-response-${escapeHtml(state)}">${escapeHtml(state)}</option>`),
  ].join('');
  const nextForm = envelope.nextBeforeId === null || envelope.nextBeforeId === undefined
    ? ''
    : `<form method="post" action="/conversation-turns" class="conversation-pagination-form" data-reset-scroll>
        ${conversationFormFields({ q: query, period: normalizedPeriod, fromText, toText, memberLabel: normalizedMember, deviceId: normalizedDevice, accountId: normalizedAccount, model: normalizedModel, responseState: normalizedState, limit: normalizedLimit, beforeId: envelope.nextBeforeId })}
        <button type="submit" data-i18n="conversation-next-page">Next page</button>
      </form>`;
  const resultsSection = `
        <section class="conversation-results" aria-labelledby="conversation-results-heading">
          <div class="conversation-results-head">
            <div>
              <span class="badge stored" data-i18n="conversations-label">API fragment diagnostics</span>
              <h1 id="conversation-results-heading" data-i18n="conversations-heading">API fragment diagnostics</h1>
              <p class="muted" data-i18n="conversations-intro">Search immutable per-request Claude API fragments. They may contain wrappers, reminders, or tool-loop intermediates and are not user rounds.</p>
              ${conversationActiveChips({ q: query, period: normalizedPeriod, memberLabel: normalizedMember, deviceId: normalizedDevice, accountId: normalizedAccount, model: normalizedModel, responseState: normalizedState })}
            </div>
            <div class="conversation-result-summary" aria-live="polite"><strong>${escapeHtml(String(totalMatches))}</strong> <span data-i18n="conversation-total-matches">matches</span> · <label class="conversation-rows"><span class="muted tiny" data-i18n="conversation-filter-limit-label">Rows per page</span><select name="limit" form="conversation-filter-form" data-autoapply>${CONVERSATION_LIMIT_OPTIONS.map((value) => `<option value="${value}"${normalizedLimit === value ? ' selected' : ''}>${value}</option>`).join('')}</select></label> · <a class="button secondary" href="/" data-i18n="back-dashboard">Back to dashboard</a></div>
          </div>
          ${errorNotice}
          ${droppedNotice}
          ${facetNotice}
          <div class="conversation-list" aria-live="polite">
            ${itemsView || '<p class="empty" data-i18n="conversation-no-results">No captured API turns match this search.</p>'}
          </div>
          ${nextForm ? `<div class="conversation-pagination"><span class="muted tiny" data-i18n="conversation-pagination-hint">Results are ordered newest first.</span>${nextForm}</div>` : ''}
        </section>
`;
  // A fragment request re-renders only the results, so a filter change costs
  // a few KB instead of the whole document over a high-latency link.
  if (fragment) return resultsSection;
  return layout('API fragment diagnostics', `
    <section class="stack">
      ${conversationPrivacyView(openMode)}
      ${conversationSubnav('turns')}
      <div class="conversation-layout">
        <details class="conversation-filter-details" data-persist-details="turn-filters" open>
          <summary data-i18n="conversation-filters-heading">Filters</summary>
          <form id="conversation-filter-form" method="post" action="/conversation-turns" class="card conversation-rail conversation-filters" aria-label="API-turn filters" data-reset-scroll>
          <h2 class="visually-hidden" data-i18n="conversation-filters-heading">Filters</h2>
          <label><span data-i18n="conversation-search">Search captured API turns</span>
            <input name="q" value="${escapeHtml(query)}" maxlength="256" autocomplete="off" placeholder="Text in prompt or reply" data-placeholder-en="Text in prompt or reply" data-placeholder-zh="已捕获 API 用户文本或回复">
          </label>
          <label><span data-i18n="conversation-filter-period-label">Period</span>
            <select name="period" data-autoapply>${periodOptions}</select></label>
          <label><span>From (UTC)</span><input type="datetime-local" name="from" value="${escapeHtml(fromText)}" data-autoapply></label>
          <label><span>To (UTC)</span><input type="datetime-local" name="to" value="${escapeHtml(toText)}" data-autoapply>
          </label>
          <label><span data-i18n="conversation-filter-member-label">Member</span>
            <input name="member_label" value="${escapeHtml(normalizedMember)}" list="conversation-member-facets" maxlength="160" autocomplete="off" placeholder="All members" data-placeholder-en="All members" data-placeholder-zh="全部成员">
            <datalist id="conversation-member-facets">${conversationFacetDatalist(facets.members, normalizedMember)}</datalist>
            <p class="muted tiny conversation-filter-hint" data-i18n="conversation-filter-hint">Type to search member suggestions; leave the field blank for everyone.</p>
          </label>
          <label><span data-i18n="conversation-filter-device-label">Device</span>
            <select name="device_id" data-autoapply>${conversationFacetOptions(facets.devices, normalizedDevice, 'All devices', 'conversation-all-devices')}</select>
          </label>
          <label><span data-i18n="conversation-filter-account-label">Account</span>
            <select name="account_id" data-autoapply>${conversationFacetOptions(facets.accounts, normalizedAccount, 'All accounts', 'conversation-all-accounts')}</select>
          </label>
          <label><span data-i18n="conversation-filter-model-label">Model</span>
            <select name="model" data-autoapply>${conversationFacetOptions(facets.models, normalizedModel, 'All models', 'conversation-all-models')}</select>
          </label>
          <label><span data-i18n="conversation-filter-state-label">Response state</span>
            <select name="response_state" data-autoapply>${stateOptions}</select>
          </label>
          <div class="filter-actions">
            <button type="submit" data-i18n="conversation-search-submit">Search</button>
            <a class="button secondary" href="/conversation-turns" data-i18n="conversation-search-clear">Clear</a>
          </div>
          </form>
        </details>
        ${resultsSection}
      </div>
    </section>
  `, { openMode, activeTab: 'conversations' });
}

function conversationSessionSearchErrorView(error) {
  const code = typeof error === 'string' ? error : error?.code;
  if (code === 'conversation_filter_invalid') {
    return '<div class="notice error" role="alert" data-i18n="conversation-session-filter-invalid">One or more conversation filters are invalid or too long. Clear the filters and try again.</div>';
  }
  if (code === 'search_query_too_short') {
    return '<div class="notice error" role="alert" data-i18n="conversation-session-search-query-too-short">Search query is too short for this conversation archive. For large archives, enter at least three consecutive Chinese characters or more searchable text; remove standalone punctuation and split the query into simpler terms.</div>';
  }
  if (code === 'search_query_requires_indexed_terms') {
    return '<div class="notice error" role="alert" data-i18n="conversation-session-search-requires-indexed-terms">Conversation search needs indexed terms. For large archives, enter at least three consecutive Chinese characters, remove special punctuation, or split the query into simpler terms.</div>';
  }
  return '<div class="notice error" role="alert" data-i18n="conversation-session-search-error">Conversation search could not be completed.</div>';
}

// Both conversation collections are parsed by the same code in server.js, so a
// filter set here can be handed to the turns route under the same parameter
// names — with one exception. The two sides accept different response states:
// a round is pending/failed, a captured turn is incomplete/truncated, and an
// unknown value is answered with conversation_filter_invalid rather than being
// ignored. Carrying a rounds-only state would therefore swap the turns page for
// an error, so only the states both sides understand travel.
const SHARED_CONVERSATION_RESPONSE_STATES = new Set(
  CONVERSATION_RESPONSE_STATES.filter((state) => API_FRAGMENT_RESPONSE_STATES.includes(state)),
);

/**
 * Builds the `/conversation-turns` href for a filter set already applied to the
 * rounds page. The link this replaces was bare, so an operator who had narrowed
 * the rounds list to one account and followed it landed on the unfiltered turns
 * page and had to rebuild the filter by hand — or concluded the data was not
 * there at all.
 */
function conversationTurnsHref({
  q = '',
  period = 'all',
  fromText = '',
  toText = '',
  memberLabel = '',
  deviceId = '',
  accountId = '',
  model = '',
  responseState = '',
} = {}) {
  const params = new URLSearchParams();
  const carry = (name, value) => {
    const text = value === null || value === undefined ? '' : String(value);
    if (text) params.set(name, text);
  };
  carry('q', q);
  if (String(period ?? '') !== 'all') carry('period', period);
  carry('from', fromText);
  carry('to', toText);
  carry('member_label', memberLabel);
  carry('device_id', deviceId);
  carry('account_id', accountId);
  carry('model', model);
  if (SHARED_CONVERSATION_RESPONSE_STATES.has(String(responseState ?? ''))) {
    carry('response_state', responseState);
  }
  const query = params.toString();
  return query ? `/conversation-turns?${query}` : '/conversation-turns';
}

/**
 * Points at the turns archive from the rounds page. The copy used to call those
 * rows legacy diagnostics, which stopped being true once Codex traffic started
 * landing there: Codex ships no Claude Code hook, so it writes no rounds at all
 * and every Codex conversation — current and ongoing — exists only as turns.
 * An operator who read "legacy" reasonably concluded the feature was broken.
 *
 * `prominent` covers the case that produced that report: no rounds under an
 * active filter. There the pointer is the answer to the question being asked
 * rather than a footnote, so it renders even when the turn count is unknown.
 */
function capturedTurnsNotice({ count = null, href = '/conversation-turns', prominent = false } = {}) {
  const normalized = conversationCount(count);
  if (!normalized && !prominent) return '';
  const countView = normalized ? ` <strong>${escapeHtml(String(normalized))}</strong>` : '';
  return `<div class="notice conversation-legacy-notice${prominent ? ' conversation-turns-pointer' : ''}" role="note">
    <div><strong data-i18n="conversation-captured-turns-heading">Turns captured from API traffic</strong>
    <p><span data-i18n="conversation-captured-turns-notice">These rows are captured from the proxied API traffic and include current conversations. Codex sends no Claude Code hooks, so a Codex conversation appears only here.</span>${countView}</p>
    ${prominent ? '<p data-i18n="conversation-captured-turns-filtered">The filters on this page carry over, so the same search runs there.</p>' : ''}</div>
    <a class="button${prominent ? '' : ' secondary'}" href="${escapeHtml(href)}" data-i18n="conversation-captured-turns-link">Open captured turns</a>
  </div>`;
}

function conversationSessionItemView(item) {
  const id = item?.id === null || item?.id === undefined ? '' : String(item.id);
  const state = conversationState({ responseState: item?.latestResponseState });
  const device = item?.deviceName ?? item?.deviceId ?? '—';
  const promptItem = {
    promptText: item?.latestPromptText ?? '',
    promptSource: 'claude_hook',
    promptSuffixOmitted: false,
  };
  const stateCounts = [
    ['complete', item?.completeCount],
    ['pending', item?.pendingCount],
    ['failed', item?.failedCount],
    ['unavailable', item?.unavailableCount],
  ].map(([name, value]) => [name, conversationCount(value)])
    .filter(([, value]) => value > 0)
    .map(([name, value]) => `<span><span data-i18n="conversation-response-${name}">${name}</span>: ${escapeHtml(String(value))}</span>`)
    .join('');
  const detailLink = id
    ? `<a class="button secondary" href="/conversations/session/${escapeHtml(encodeURIComponent(id))}" data-i18n="conversation-session-open">Open conversation</a>`
    : '';
  return `<article class="conversation-result-row conversation-session-row" data-conversation-session-id="${escapeHtml(id)}">
    <div class="conversation-result-head">
      <div>
        <h2><span data-i18n="conversation-session-heading">Conversation</span>${id ? ` #${escapeHtml(id)}` : ''}</h2>
        <div class="conversation-result-meta">
          <span><span data-i18n="conversation-session-turn-count">Turns</span>: ${escapeHtml(String(conversationCount(item?.turnCount)))}</span>
          <span><span data-i18n="conversation-session-first-at">First prompt</span>: ${conversationTimeHtml(item?.firstPromptAtMs)}</span>
          <span><span data-i18n="conversation-session-last-at">Latest activity</span>: ${conversationTimeHtml(item?.lastActivityAtMs)}</span>
          <span><span data-i18n="conversation-member-label">Member label</span>: ${escapeHtml(item?.memberLabel ?? '—')}</span>
          <span><span data-i18n="conversation-device">Device</span>: ${escapeHtml(device)}</span>
          <span><span data-i18n="conversation-account">Account</span>: ${escapeHtml(item?.accountAlias ?? '—')}</span>
          ${item?.model ? `<span><span data-i18n="conversation-model">Model</span>: ${escapeHtml(item.model)}</span>` : ''}
        </div>
      </div>
      <div class="conversation-result-actions">${conversationStatusView(state)}${detailLink}</div>
    </div>
    <div class="conversation-round-state-counts tiny" aria-label="Round state counts">
      ${stateCounts}
    </div>
    <p class="muted tiny" data-i18n="conversation-session-latest-preview">Round preview</p>
    <div class="conversation-result-snippets">
      ${conversationPromptSnippetView(promptItem, { reliable: true })}
      ${conversationSnippetView('conversation-final-response', 'Final response', item?.latestResponseText, 'conversation-empty-response')}
    </div>
  </article>`;
}

export function conversationSessionsView({
  fragment = false,
  result = null,
  searchResult = null,
  search = null,
  items = null,
  nextBeforeId = null,
  nextBeforeActivityMs = null,
  q = '',
  period = 'all',
  fromText = '',
  toText = '',
  memberLabel = '',
  deviceId = '',
  accountId = '',
  model = '',
  responseState = '',
  limit = 25,
  openMode = false,
  error = null,
  queueDropped = null,
  legacyFragmentCount = null,
} = {}) {
  const envelope = conversationEnvelope({
    result,
    searchResult,
    search,
    items,
    nextBeforeId,
    nextBeforeActivityMs,
    error,
  });
  const source = result ?? searchResult ?? search ?? {};
  const query = typeof q === 'string' ? q : String(q ?? '');
  const normalizedLimit = Number(limit) === 1
    ? 1
    : CONVERSATION_LIMIT_OPTIONS.includes(Number(limit)) ? Number(limit) : 25;
  const normalizedPeriod = CONVERSATION_PERIOD_OPTIONS.some((option) => option.value === String(period))
    ? String(period)
    : 'all';
  const normalizedMember = String(memberLabel ?? '');
  const normalizedDevice = String(deviceId ?? '');
  const normalizedAccount = String(accountId ?? '');
  const normalizedModel = String(model ?? '');
  const normalizedState = CONVERSATION_RESPONSE_STATES.includes(String(responseState))
    ? String(responseState)
    : '';
  const facets = envelope.facets ?? {};
  const droppedCount = conversationCount(envelope.dropped ?? queueDropped);
  const legacyCount = conversationCount(
    legacyFragmentCount ?? source?.legacyFragmentCount,
  );
  const totalMatches = envelope.totalMatches === null || envelope.totalMatches === undefined
    ? envelope.items.length
    : envelope.totalMatches;
  const errorNotice = envelope.error === null || envelope.error === undefined
    ? ''
    : conversationSessionSearchErrorView(envelope.error);
  const droppedNotice = droppedCount > 0
    ? `<div class="notice error conversation-queue-dropped" role="alert"><span data-i18n="conversation-round-dropped">A reliable round could not be stored.</span> <strong>${escapeHtml(String(droppedCount))}</strong></div>`
    : '';
  const facetNotice = facets.truncated === true
    ? '<div class="notice" role="note" data-i18n="conversation-facets-truncated">Some filter values are omitted from the list; a selected value remains available.</div>'
    : '';
  const periodOptions = CONVERSATION_PERIOD_OPTIONS.map((option) => (
    `<option value="${escapeHtml(option.value)}"${normalizedPeriod === option.value ? ' selected' : ''} data-i18n="${escapeHtml(option.i18n)}">${escapeHtml(option.label)}</option>`
  )).join('');
  const stateOptions = [
    '<option value="" data-i18n="conversation-all-states">All response states</option>',
    ...CONVERSATION_RESPONSE_STATES.map((state) => `<option value="${escapeHtml(state)}"${normalizedState === state ? ' selected' : ''} data-i18n="conversation-response-${escapeHtml(state)}">${escapeHtml(state)}</option>`),
  ].join('');
  const nextForm = envelope.nextBeforeId === null
    || envelope.nextBeforeId === undefined
    || envelope.nextBeforeActivityMs === null
    || envelope.nextBeforeActivityMs === undefined
    ? ''
    : `<form method="post" action="/conversations" class="conversation-pagination-form" data-reset-scroll>
        ${conversationFormFields({ q: query, period: normalizedPeriod, fromText, toText, memberLabel: normalizedMember, deviceId: normalizedDevice, accountId: normalizedAccount, model: normalizedModel, responseState: normalizedState, limit: normalizedLimit, beforeId: envelope.nextBeforeId, beforeActivityMs: envelope.nextBeforeActivityMs })}
        <button type="submit" data-i18n="conversation-next-page">Next page</button>
      </form>`;
  const itemsView = envelope.items.map(conversationSessionItemView).join('');
  const hasActiveFilters = Boolean(
    query
    || normalizedPeriod !== 'all'
    || fromText
    || toText
    || normalizedMember
    || normalizedDevice
    || normalizedAccount
    || normalizedModel
    || normalizedState,
  );
  const turnsHref = conversationTurnsHref({
    q: query,
    period: normalizedPeriod,
    fromText,
    toText,
    memberLabel: normalizedMember,
    deviceId: normalizedDevice,
    accountId: normalizedAccount,
    model: normalizedModel,
    responseState: normalizedState,
  });
  // Filtering to nothing is exactly where an operator gives up, and it is also
  // the only place a Codex account can land: rounds hold no Codex rows at all.
  // The pointer therefore moves into the results region — which is what a
  // fragment refresh re-renders, so it survives a filter change made in place.
  const turnsPointer = itemsView || !hasActiveFilters
    ? ''
    : capturedTurnsNotice({ count: legacyCount, href: turnsHref, prominent: true });
  const emptyRounds = `<div class="card conversation-round-empty">
    <h2 data-i18n="conversation-round-empty-heading">No reliable user rounds yet</h2>
    <p data-i18n="conversation-round-empty-copy">Reliable conversations begin when a Claude Code profile sends UserPromptSubmit and Stop hooks. Existing API fragments remain available only in diagnostics and are not guessed into conversations.</p>
    <div class="actions">
      <a class="button" href="/#conversation-capture-upgrade" data-i18n="conversation-round-install-hooks">Install conversation capture update</a>
    </div>
  </div>`;
  const resultsSection = `
        <section class="conversation-results" aria-labelledby="conversation-sessions-results-heading">
          <div class="conversation-results-head">
            <div>
              <span class="badge stored" data-i18n="conversation-sessions-label">Reliable hook-backed conversations</span>
              <h1 id="conversation-sessions-results-heading" data-i18n="conversation-sessions-heading">Conversations</h1>
              <p class="muted" data-i18n="conversation-sessions-intro">Each round pairs the exact prompt emitted by Claude Code UserPromptSubmit with the final visible response emitted by Stop. Tool-loop API requests do not become fake user turns. Session and prompt identifiers are stored only as device-bound HMACs.</p>
              ${conversationActiveChips({ q: query, period: normalizedPeriod, memberLabel: normalizedMember, deviceId: normalizedDevice, accountId: normalizedAccount, model: normalizedModel, responseState: normalizedState })}
            </div>
            <div class="conversation-result-summary" aria-live="polite"><strong>${escapeHtml(String(totalMatches))}</strong> <span data-i18n="conversation-session-total-matches">matching conversations</span> · <label class="conversation-rows"><span class="muted tiny" data-i18n="conversation-filter-limit-label">Rows per page</span><select name="limit" form="conversation-filter-form" data-autoapply>${CONVERSATION_LIMIT_OPTIONS.map((value) => `<option value="${value}"${normalizedLimit === value ? ' selected' : ''}>${value}</option>`).join('')}</select></label> · <a class="button secondary" href="/" data-i18n="back-dashboard">Back to dashboard</a></div>
          </div>
          ${errorNotice}
          ${droppedNotice}
          ${facetNotice}
          <div class="conversation-list" aria-live="polite">
            ${itemsView || (hasActiveFilters
              ? `<p class="empty" data-i18n="conversation-session-no-results">No reliable conversations match these filters.</p>${turnsPointer}`
              : emptyRounds)}
          </div>
          ${nextForm ? `<div class="conversation-pagination"><span class="muted tiny" data-i18n="conversation-session-pagination-hint">Conversations are ordered by latest hook activity, newest first.</span>${nextForm}</div>` : ''}
        </section>
`;
  // A fragment request re-renders only the results, so a filter change costs
  // a few KB instead of the whole document over a high-latency link.
  if (fragment) return resultsSection;
  return layout('Conversations', `
    <section class="stack">
      ${conversationPrivacyView(openMode, { reliable: true })}
      ${conversationSubnav('sessions')}
      ${turnsPointer ? '' : capturedTurnsNotice({ count: legacyCount, href: turnsHref })}
      <div class="conversation-layout">
        <details class="conversation-filter-details" data-persist-details="session-filters" open>
          <summary data-i18n="conversation-filters-heading">Filters</summary>
          <form id="conversation-filter-form" method="post" action="/conversations" class="card conversation-rail conversation-filters" aria-label="Conversation filters" data-reset-scroll>
          <h2 class="visually-hidden" data-i18n="conversation-filters-heading">Filters</h2>
          <label><span data-i18n="conversation-session-search">Search conversations</span>
            <input name="q" value="${escapeHtml(query)}" maxlength="256" autocomplete="off" placeholder="Text in prompt or reply" data-placeholder-en="Text in prompt or reply" data-placeholder-zh="原始提交文字或最终回复">
          </label>
          <label><span data-i18n="conversation-filter-period-label">Period</span><select name="period" data-autoapply>${periodOptions}</select></label>
          <label><span>From (UTC)</span><input type="datetime-local" name="from" value="${escapeHtml(fromText)}" data-autoapply></label>
          <label><span>To (UTC)</span><input type="datetime-local" name="to" value="${escapeHtml(toText)}" data-autoapply></label>
          <label><span data-i18n="conversation-filter-member-label">Member</span>
            <input name="member_label" value="${escapeHtml(normalizedMember)}" list="conversation-member-facets" maxlength="160" autocomplete="off" placeholder="All members" data-placeholder-en="All members" data-placeholder-zh="全部成员">
            <datalist id="conversation-member-facets">${conversationFacetDatalist(facets.members, normalizedMember)}</datalist>
            <p class="muted tiny conversation-filter-hint" data-i18n="conversation-session-filter-hint">Filters match reliable hook-backed user rounds. API fragments are searched separately in diagnostics.</p>
          </label>
          <label><span data-i18n="conversation-filter-device-label">Device</span><select name="device_id" data-autoapply>${conversationFacetOptions(facets.devices, normalizedDevice, 'All devices', 'conversation-all-devices')}</select></label>
          <label><span data-i18n="conversation-filter-account-label">Account</span><select name="account_id" data-autoapply>${conversationFacetOptions(facets.accounts, normalizedAccount, 'All accounts', 'conversation-all-accounts')}</select></label>
          <label><span data-i18n="conversation-filter-state-label">Response state</span><select name="response_state" data-autoapply>${stateOptions}</select></label>
          <div class="filter-actions">
            <button type="submit" data-i18n="conversation-search-submit">Search</button>
            <a class="button secondary" href="/conversations" data-i18n="conversation-search-clear">Clear</a>
          </div>
          </form>
        </details>
        ${resultsSection}
      </div>
    </section>
  `, { openMode, activeTab: 'conversations' });
}

function conversationSessionTurnView(turn, fallbackIndex) {
  const displayIndex = Number.isSafeInteger(turn?.turnIndex) && turn.turnIndex > 0
    ? turn.turnIndex
    : fallbackIndex + 1;
  const state = conversationState(turn);
  const promptDisplay = derivePromptDisplay(
    promptDisplayInput(turn, turn?.promptText ?? turn?.prompt),
    { maxChars: MAX_CONVERSATION_TIMELINE_TEXT_CHARS },
  );
  const responseDisplay = conversationTimelineText(turn?.responseText ?? turn?.response);
  const response = responseDisplay.text;
  const turnId = Number.isSafeInteger(turn?.id) && turn.id > 0 ? turn.id : null;
  const stateNotice = state === 'failed'
      ? `<p class="notice error conversation-session-state-note"><span data-i18n="conversation-round-failed">Claude Code reported that this round failed.</span> ${conversationFailureView(turn?.failureCode)}</p>`
      : state === 'unavailable'
        ? '<p class="notice conversation-session-state-note" data-i18n="conversation-round-unavailable">The prompt is preserved, but no final response hook was available before the session ended.</p>'
        : '';
  const timelineClipNotice = responseDisplay.omitted || turn?.responseDisplayTruncated === true
    ? '<p class="notice conversation-session-state-note" data-i18n="conversation-session-timeline-clipped">Long assistant text is shortened in this timeline. Open the individual turn to read the complete captured text.</p>'
    : '';
  const responseView = response
    ? `<pre>${escapeHtml(response)}</pre>`
    : `<p class="empty" data-i18n="${state === 'pending' ? 'conversation-round-response-pending' : 'conversation-round-empty-response'}">${state === 'pending' ? 'Waiting for the final response.' : 'No final assistant text was reported for this round.'}</p>`;
  return `<article class="conversation-timeline-turn" data-turn-index="${escapeHtml(String(displayIndex))}">
    <div class="conversation-timeline-turn-head">
      <div>
        <h2><span data-i18n="conversation-session-turn">Round</span> ${escapeHtml(String(displayIndex))}</h2>
        <div class="conversation-detail-meta">
          <span><span data-i18n="conversation-round-prompt-at">Prompt submitted</span>: ${conversationTimeHtml(turn?.promptAtMs)}</span>
          <span><span data-i18n="conversation-session-last-at">Latest activity</span>: ${conversationTimeHtml(turn?.lastActivityAtMs ?? turn?.completedAtMs ?? turn?.promptAtMs)}</span>
          <span><span data-i18n="conversation-member-label">Member label</span>: ${escapeHtml(turn?.memberLabel ?? '—')}</span>
          <span><span data-i18n="conversation-account">Account</span>: ${escapeHtml(turn?.accountAlias ?? '—')}</span>
          ${turn?.model ? `<span><span data-i18n="conversation-model">Model</span>: ${escapeHtml(turn.model)}</span>` : ''}
        </div>
      </div>
      <div class="conversation-result-actions">
        ${conversationStatusView(state)}
        ${turnId ? `<a class="button secondary" href="/conversation-rounds/${turnId}" data-i18n="conversation-session-open-turn">Open round</a>` : ''}
      </div>
    </div>
    <div class="conversation-turn-messages">
      <section class="conversation-message conversation-message-user">
        <h3 data-i18n="conversation-user-message">User-submitted message</h3>
        <p class="conversation-prompt-disclaimer muted tiny" data-i18n="conversation-hook-prompt-disclaimer">Captured directly from Claude Code UserPromptSubmit. It is exact client-submitted text, but the device does not authenticate the human identity.</p>
        ${promptDisplay.text ? `<pre>${escapeHtml(promptDisplay.text)}</pre>` : '<p class="empty" data-i18n="conversation-empty-prompt">Not captured</p>'}
        ${promptDisplayMetaView(promptDisplay)}
        ${turn?.promptTruncated === true ? '<p class="notice conversation-session-state-note" data-i18n="conversation-round-prompt-truncated">The submitted prompt exceeded the storage bound; only a complete UTF-8 prefix is retained.</p>' : ''}
      </section>
      <section class="conversation-message conversation-message-assistant">
        <h3 data-i18n="conversation-final-response">Final response</h3>
        ${responseView}
        ${stateNotice}
        ${turn?.responseTruncated === true ? '<p class="notice conversation-session-state-note" data-i18n="conversation-round-response-truncated">The final response exceeded the storage bound; only a complete UTF-8 prefix is retained.</p>' : ''}
        ${timelineClipNotice}
      </section>
    </div>
  </article>`;
}

export function conversationSessionDetailView({
  result = null,
  session = null,
  id = null,
  error = null,
  openMode = false,
} = {}) {
  const envelope = result ?? {};
  const record = session ?? (Object.hasOwn(envelope, 'session') ? envelope.session : null);
  const errorText = error ?? envelope.error ?? null;
  const errorNotice = errorText
    ? `<div class="notice error" role="alert"><span data-i18n="conversation-session-read-error">Conversation could not be loaded.</span></div>`
    : '';
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    return layout('Conversation unavailable', `
      <section class="stack conversation-session-detail-shell">
        ${conversationPrivacyView(openMode, { reliable: true })}
        ${conversationSubnav('sessions')}
        ${errorNotice || '<div class="notice error" role="alert" data-i18n="conversation-session-not-found">Conversation not found.</div>'}
        <a class="button secondary" href="/conversations" data-i18n="conversation-session-back">Back to conversations</a>
      </section>
    `, { openMode, activeTab: 'conversations' });
  }
  const suppliedTurns = Array.isArray(record.turns) ? record.turns : [];
  // MetricsStore returns at most 200 ordered turns. Keep a defensive input cap
  // for test doubles/alternate implementations, then sort before the render
  // cap so a reversed bounded result still becomes a forward timeline.
  const sourceTurns = suppliedTurns.slice(0, 1_000);
  const turns = sourceTurns.sort((left, right) => {
    const leftIndex = Number.isSafeInteger(left?.turnIndex) ? left.turnIndex : Number.MAX_SAFE_INTEGER;
    const rightIndex = Number.isSafeInteger(right?.turnIndex) ? right.turnIndex : Number.MAX_SAFE_INTEGER;
    if (leftIndex !== rightIndex) return leftIndex - rightIndex;
    const leftAt = Number.isFinite(Number(left?.promptAtMs)) ? Number(left.promptAtMs) : 0;
    const rightAt = Number.isFinite(Number(right?.promptAtMs)) ? Number(right.promptAtMs) : 0;
    return leftAt - rightAt;
  }).slice(0, 200);
  const turnCount = Number.isSafeInteger(record.turnCount) && record.turnCount >= 0
    ? record.turnCount
    : suppliedTurns.length;
  const truncated = record.truncated === true || suppliedTurns.length > 200 || turnCount > turns.length;
  const sessionId = record.id ?? id ?? '—';
  const timeline = turns.map(conversationSessionTurnView).join('');
  return layout('Conversation', `
    <section class="stack conversation-session-detail-shell">
      ${conversationPrivacyView(openMode, { reliable: true })}
      ${conversationSubnav('sessions')}
      <div class="metrics-heading">
        <div>
          <span class="badge stored" data-i18n="conversation-sessions-label">Reliable hook-backed conversation</span>
          <h1><span data-i18n="conversation-session-heading">Conversation</span> #${escapeHtml(String(sessionId))}</h1>
          <p class="muted" data-i18n="conversation-session-detail-intro">Rounds are ordered by prompt submission inside one Claude Code session. Each panel pairs UserPromptSubmit with the terminal Stop event for the same prompt. Raw session and prompt identifiers are never stored; the device-reported identity is not human authentication.</p>
        </div>
        <a class="button secondary" href="/conversations" data-i18n="conversation-session-back">Back to conversations</a>
      </div>
      <div class="conversation-session-summary">
        <article class="card summary"><span class="muted" data-i18n="conversation-session-turn-count">Turns</span><strong>${escapeHtml(String(turnCount))}</strong></article>
        <article class="card summary"><span class="muted" data-i18n="conversation-session-first-at">First prompt</span><strong>${conversationTimeHtml(record.firstPromptAtMs)}</strong></article>
        <article class="card summary"><span class="muted" data-i18n="conversation-session-last-at">Latest activity</span><strong>${conversationTimeHtml(record.lastActivityAtMs)}</strong></article>
      </div>
      ${truncated ? '<div class="notice" role="status" data-i18n="conversation-session-truncated">This conversation exceeds the bounded timeline budget. Only the oldest contiguous prefix, up to 200 turns and 8 MiB of stored text, is shown; open an individual turn for its full stored text.</div>' : ''}
      <div class="conversation-timeline">
        ${timeline || '<p class="empty" data-i18n="conversation-session-empty">No captured turns are available in this conversation.</p>'}
      </div>
    </section>
  `, { openMode, activeTab: 'conversations' });
}

export function conversationRoundDetailView({
  result = null,
  round = null,
  id = null,
  error = null,
  openMode = false,
} = {}) {
  const envelope = result ?? {};
  const record = round ?? envelope.round ?? null;
  const errorText = error ?? envelope.error ?? null;
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    return layout('Conversation round unavailable', `
      <section class="stack conversation-detail-shell">
        ${conversationPrivacyView(openMode, { reliable: true })}
        ${conversationSubnav('sessions')}
        ${errorText
          ? '<div class="notice error" role="alert" data-i18n="conversation-round-read-error">Conversation round could not be loaded.</div>'
          : '<div class="notice error" role="alert" data-i18n="conversation-round-not-found">Reliable conversation round not found.</div>'}
        <a class="button secondary" href="/conversations" data-i18n="conversation-session-back">Back to conversations</a>
      </section>
    `, { openMode, activeTab: 'conversations' });
  }
  const roundId = record.id ?? id ?? '—';
  const state = conversationState(record);
  const prompt = conversationText(record.promptText);
  const response = conversationText(record.responseText);
  const backHref = Number.isSafeInteger(record.conversationSessionId)
    ? `/conversations/session/${record.conversationSessionId}`
    : '/conversations';
  const stateNotice = state === 'failed'
      ? `<div class="notice error"><span data-i18n="conversation-round-failed">Claude Code reported that this round failed.</span> ${conversationFailureView(record.failureCode)}</div>`
      : state === 'unavailable'
        ? '<div class="notice" data-i18n="conversation-round-unavailable">The prompt is preserved, but no final response hook was available before the session ended.</div>'
        : '';
  return layout('Conversation round', `
    <section class="stack conversation-detail-shell" data-conversation-round-id="${escapeHtml(String(roundId))}">
      ${conversationPrivacyView(openMode, { reliable: true })}
      ${conversationSubnav('sessions')}
      ${errorText ? '<div class="notice error" data-i18n="conversation-round-read-error">Conversation round could not be loaded.</div>' : ''}
      <div class="topbar">
        <div>
          <span class="badge stored" data-i18n="conversation-round-label">Reliable user round</span>
          <h1><span data-i18n="conversation-session-turn">Round</span> ${escapeHtml(String(record.turnIndex ?? roundId))}</h1>
          <div class="conversation-detail-meta">
            <span><span data-i18n="conversation-round-prompt-at">Prompt submitted</span>: ${conversationTimeHtml(record.promptAtMs)}</span>
            <span><span data-i18n="conversation-session-last-at">Latest activity</span>: ${conversationTimeHtml(record.lastActivityAtMs ?? record.completedAtMs ?? record.promptAtMs)}</span>
            <span><span data-i18n="conversation-member-label">Member label</span>: ${escapeHtml(record.memberLabel ?? '—')}</span>
            <span><span data-i18n="conversation-device">Device</span>: ${escapeHtml(record.deviceName ?? record.deviceId ?? '—')}</span>
            <span><span data-i18n="conversation-account">Account</span>: ${escapeHtml(record.accountAlias ?? '—')}</span>
          </div>
        </div>
        ${conversationStatusView(state)}
      </div>
      <article class="card conversation-text conversation-message conversation-message-user">
        <h2 data-i18n="conversation-user-message">User-submitted message</h2>
        <p class="conversation-prompt-disclaimer muted tiny" data-i18n="conversation-hook-prompt-disclaimer">Captured directly from Claude Code UserPromptSubmit. It is exact client-submitted text, but the device does not authenticate the human identity.</p>
        ${prompt ? `<pre>${escapeHtml(prompt)}</pre>` : '<p class="empty" data-i18n="conversation-empty-prompt">Not captured</p>'}
        ${promptDisplayMetaView({ source: 'claude_hook', suffixOmitted: false })}
        ${record.promptTruncated === true ? '<p class="notice" data-i18n="conversation-round-prompt-truncated">The submitted prompt exceeded the storage bound; only a complete UTF-8 prefix is retained.</p>' : ''}
      </article>
      <article class="card conversation-text conversation-message conversation-message-assistant">
        <h2 data-i18n="conversation-final-response">Final response</h2>
        ${response ? `<pre>${escapeHtml(response)}</pre>` : `<p class="empty" data-i18n="${state === 'pending' ? 'conversation-round-response-pending' : 'conversation-round-empty-response'}">${state === 'pending' ? 'Waiting for the final response.' : 'No final assistant text was reported for this round.'}</p>`}
        ${record.responseTruncated === true ? '<p class="notice" data-i18n="conversation-round-response-truncated">The final response exceeded the storage bound; only a complete UTF-8 prefix is retained.</p>' : ''}
        ${stateNotice}
      </article>
      <a class="button secondary" href="${escapeHtml(backHref)}" data-i18n="conversation-session-back">Back to conversation</a>
    </section>
  `, { openMode, activeTab: 'conversations' });
}

export function conversationDetailView({
  conversation = null,
  result = null,
  turn = null,
  id = null,
  error = null,
  openMode = false,
} = {}) {
  const envelope = result ?? {};
  const supplied = turn
    ?? (Object.hasOwn(envelope, 'turn') ? envelope.turn : null)
    ?? (conversation && Object.hasOwn(conversation, 'turn') ? conversation.turn : conversation);
  const record = supplied;
  const errorText = error ?? envelope.error ?? conversation?.error ?? null;
  const errorNotice = errorText
    ? `<div class="notice error" role="alert"><span data-i18n="conversation-read-error">Captured API turn could not be loaded.</span><br><span class="tiny">${escapeHtml(String(errorText))}</span></div>`
    : '';
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    return layout('Captured turn unavailable', `
      <section class="stack conversation-detail-shell">
        ${conversationPrivacyView(openMode)}
        ${conversationSubnav('turns')}
        ${errorNotice || '<div class="notice error" role="alert" data-i18n="conversation-not-found">Captured API turn not found.</div>'}
        <a class="button secondary" href="/conversation-turns" data-i18n="conversation-back">Back to API turns</a>
      </section>
    `, { openMode, activeTab: 'conversations' });
  }
  const conversationId = record.id ?? id ?? '—';
  const state = conversationState(record);
  const promptDisplay = derivePromptDisplay(promptDisplayInput(record, record.promptText ?? record.prompt));
  const prompt = promptDisplay.text;
  const response = conversationText(record.responseText ?? record.response);
  return layout('API fragment', `
    <section class="stack conversation-detail-shell">
      ${conversationPrivacyView(openMode)}
      ${conversationSubnav('turns')}
      ${errorNotice}
      <div class="topbar">
        <div>
          <span class="badge stored" data-i18n="conversations-label">API fragment diagnostics</span>
          <h1><span data-i18n="conversation-detail-heading">API fragment</span> #${escapeHtml(String(conversationId))}</h1>
          <div class="conversation-detail-meta">
            <span><span data-i18n="conversation-captured-at">Captured</span>: ${conversationTimeHtml(record.startedAtMs)}</span>
            <span><span data-i18n="conversation-member-label">Member label</span>: ${escapeHtml(record.memberLabel ?? '—')}</span>
            <span><span data-i18n="conversation-account">Account</span>: ${escapeHtml(record.accountAlias ?? '—')}</span>
            <span><span data-i18n="conversation-model">Model</span>: ${escapeHtml(record.model ?? '—')}</span>
          </div>
        </div>
        ${conversationStatusView(state)}
      </div>
      <article class="card conversation-text">
        <h2 data-i18n="conversation-prompt">Captured API user text</h2>
        <p class="conversation-prompt-disclaimer muted tiny" data-i18n="conversation-prompt-disclaimer">Captured from the final API user message; it may include client wrappers and is not guaranteed to be the user's original words.</p>
        ${prompt ? `<pre>${escapeHtml(prompt)}</pre>` : '<p class="empty" data-i18n="conversation-empty-prompt">Not captured</p>'}
        ${promptDisplayMetaView(promptDisplay)}
      </article>
      <article class="card conversation-text">
        <h2 data-i18n="conversation-response">Response</h2>
        ${response ? `<pre>${escapeHtml(response)}</pre>` : '<p class="empty" data-i18n="conversation-empty-response">Not captured</p>'}
      </article>
      <a class="button secondary" href="/conversation-turns" data-i18n="conversation-back">Back to API turns</a>
    </section>
  `, { openMode, activeTab: 'conversations' });
}

/**
 * Member page: register a Claude or Codex subscription and authorize it.
 *
 * Deliberately narrower than the administrator forms: no Bedrock, no OpenAI
 * platform key. Both are billing credentials rather than a subscription a member
 * signs in to, and the route refuses them from a member as well. The list below
 * the forms is the member's own rows only, each with its authorization link,
 * because that page is otherwise reachable only from the administrator area.
 */
function memberAccountsView(ownAccounts, csrf, { geminiEnabled = false } = {}) {
  const statusText = (account) => (account.status === 'login_required'
    ? '<span class="pill low" data-i18n="member-account-pending">Waiting for authorization</span>'
    : statusBadge(account.status));
  const rows = ownAccounts.map((account) => {
    const id = encodeURIComponent(account.id);
    const page = `${account.provider === 'claude' || account.provider === 'gemini' ? account.provider : 'codex'}-authorization`;
    const pending = account.status === 'login_required';
    return `<li class="member-account">
      <strong>${escapeHtml(account.alias)}</strong>
      <span class="muted tiny">${escapeHtml(providerLabel(account.provider))}${account.email_label ? ` · ${escapeHtml(account.email_label)}` : ''}</span>
      ${statusText(account)}
      <a class="button ${pending ? '' : 'secondary'}" href="/accounts/${id}/${page}" data-i18n="${pending ? 'member-account-authorize' : 'member-account-reauthorize'}">${pending ? 'Authorize' : 'Authorize again'}</a>
    </li>`;
  }).join('');
  const form = (provider, heading, headingKey, help, helpKey, emailRequired, placeholder) => `<article class="card split">
      <h3 data-i18n="${headingKey}">${heading}</h3>
      <p class="muted tiny" data-i18n="${helpKey}">${help}</p>
      <form method="post" action="/accounts" class="stack" autocomplete="off" data-persist-draft="member-register-${provider}-account">
        <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
        <input type="hidden" name="provider" value="${provider}">
        <label><span data-i18n="account-alias">Account alias</span>
          <input name="alias" required pattern="[A-Za-z0-9][A-Za-z0-9._-]{1,63}" placeholder="${placeholder}" data-draft-field>
        </label>
        <label><span data-i18n="${emailRequired ? 'account-email' : 'account-email-optional'}">${emailRequired ? 'Account email label' : 'Account email label (optional, checked at authorization)'}</span>
          <input name="email_label" type="email" placeholder="owner@example.com" maxlength="160" ${emailRequired ? 'required ' : ''}data-draft-field>
        </label>
        <button type="submit" data-i18n="member-register-and-authorize">Add and authorize</button>
      </form>
    </article>`;
  return `<section class="member-accounts" id="member-accounts">
    <h2 data-i18n="member-accounts-heading">Add your own account</h2>
    <p class="muted" data-i18n="member-accounts-intro">Bought a Claude, ChatGPT or Gemini subscription? Add it here and sign in to it on the next page. It joins the shared accounts everyone can use. You can authorize only the accounts you add yourself.</p>
    <div class="grid">
      ${form('claude', 'Add a Claude account', 'member-add-claude', 'The email must be the one you sign in to Claude with; it is checked when you authorize.', 'member-add-claude-help', true, 'claude-max-alex')}
      ${form('codex', 'Add a Codex (ChatGPT) account', 'member-add-codex', 'You sign in to ChatGPT on the next page. The email is optional; if given, it is checked when you authorize.', 'member-add-codex-help', false, 'codex-pro-alex')}
      ${geminiEnabled ? form('gemini', 'Add a Gemini (Google AI Pro / Ultra) account', 'member-add-gemini', 'You sign in with Google on the next page. The email is optional; if given, it is checked when you authorize. Google may suspend a subscription used through a proxy.', 'member-add-gemini-help', false, 'gemini-ultra-alex') : ''}
    </div>
    ${rows ? `<h3 data-i18n="member-accounts-mine">Accounts you added</h3><ul class="member-account-list">${rows}</ul>` : ''}
  </section>`;
}

export function dashboardView({
  accounts,
  devices,
  // False for a member in password mode: the page is the self-service area only.
  adminArea = true,
  // What the last save did (see dashboardNotice in server.js), or null.
  notice = null,
  // Member page only: devices on shared accounts, each with where it may move.
  memberDevices = [],
  // Member page only: whether the add-account forms are offered, and the ids of
  // the accounts this member registered.
  memberCanAddAccounts = false,
  memberAccountIds = [],
  machines = [],
  codexClients = [],
  codexUnavailable = [],
  csrf,
  adminIdentity = null,
  openMode = false,
  claudeGatewayUrl = null,
  onboardingUrl = null,
  error = null,
  accountFilter = null,
  memberFilter = null,
  groupFilter = null,
  providerFilter = null,
  bedrockEnabled = false,
  // Off by default: two Google accounts were suspended within days of joining
  // (2026-12), so the Gemini cards and forms are hidden unless a console opts in.
  geminiEnabled = false,
  codexApiKeyEnabled = false,
  deviceGroups = [],
  completedDraft = null,
  credentialAlerts = null,
  now = Date.now(),
}) {
  const alerts = credentialAlerts ?? classifyCredentialAlerts(accounts, { now });
  const alertsById = new Map(alerts.accounts
    .filter((entry) => entry.accountId)
    .map((entry) => [entry.accountId, entry]));
  const activeDevices = devices.filter((device) => !device.revoked_at);
  const healthy = alerts.accounts.filter((account) => account.severity === 'ok').length;
  // Claude only: this list feeds the Claude Code card's picker and its quota
  // block. A Codex account here would render Codex quota under a Claude heading
  // and offer a Claude installer for it.
  const selfServiceAccounts = accounts.filter((account) => (
    account.provider === 'claude'
    && ['stored', 'healthy'].includes(account.status)
    && (!account.expires_at || Date.parse(account.expires_at) > Date.now())
  ));
  const privateMark = (account) => (isRestrictedAccount(account) ? ' · private' : '');
  const selfServiceOptions = selfServiceAccounts.map((account) => (
    `<option value="${escapeHtml(account.id)}">${escapeHtml(account.alias)}${account.email_label ? ` · ${escapeHtml(account.email_label)}` : ''}${privateMark(account)}</option>`
  )).join('');
  const claudeHookProfiles = accounts
    .filter((account) => account.provider === 'claude')
    .map((account) => String(account.alias ?? '')
      .replace(/[^A-Za-z0-9._-]/g, '-')
      .replace(/^[^A-Za-z0-9]+/, '')
      .slice(0, 64))
    .filter(Boolean);
  let conversationHookUpgrade = '';
  try {
    if (claudeGatewayUrl && claudeHookProfiles.length) {
      const endpoint = buildClaudeConversationHookEndpoint(claudeGatewayUrl);
      const updater = renderClaudeConversationHookUpdaterSource({ endpoint });
      const updaterId = 'claude-conversation-hooks-updater';
      const filename = CLAUDE_CONVERSATION_HOOK_UPDATER_FILENAME;
      const commands = claudeHookProfiles.map((profile) => (
        `<div class="run-command">${escapeHtml(`node "$HOME/Downloads/${filename}" ${profile}`)}</div>`
      )).join('');
      conversationHookUpgrade = `<article class="card" id="conversation-capture-upgrade">
        <h2 data-i18n="conversation-hook-upgrade-heading">Enable reliable conversations on existing Claude profiles</h2>
        <p data-i18n="conversation-hook-upgrade-copy">This token-free updater preserves existing settings and installs synchronous Claude Code command hooks. It reads each profile's existing mode-600 device token only at event delivery time; it does not log in, rotate, print, or replace any credential.</p>
        <div class="notice"><span data-i18n="conversation-hook-upgrade-privacy">After installation, Claude user-submitted prompts and final visible assistant responses are permanently stored in this console and visible to every console member. Hooks do not deny or terminate Claude, but a failed synchronous command hook may cause bounded delay.</span></div>
        <p class="muted tiny" data-i18n="conversation-hook-version-note">Reliable prompt pairing requires Claude Code 2.1.196 or newer; older clients do not provide the prompt ID needed for reliable rounds.</p>
        <div class="setup-actions">
          <button type="button" data-download-target="${updaterId}" data-download-name="${escapeHtml(filename)}" data-i18n="conversation-hook-download">Download hook updater</button>
          <button type="button" class="secondary" data-copy-target="${updaterId}" data-i18n="conversation-hook-copy">Copy updater source</button>
        </div>
        <details data-persist-details="conversation-hook-updater-source">
          <summary data-i18n="view-script">View script</summary>
          <pre id="${updaterId}">${escapeHtml(updater)}</pre>
        </details>
        <h3 data-i18n="conversation-hook-run-heading">Run once for each installed profile on this device</h3>
        ${commands}
        <p class="muted tiny" data-i18n="conversation-hook-restart-note">Restart Claude Code after the updater completes. Hook failures do not deny or terminate Claude, but a failed synchronous command hook may add bounded delay; delivery failures otherwise exit silently.</p>
      </article>`;
    }
  } catch {
    conversationHookUpgrade = '';
  }
  const codexAccounts = accounts.filter((account) => account.provider === 'codex');
  // Every gateway-capable Codex account is offered on the panel, not just the
  // first — a member picks one exactly as they do for Claude.
  const codexGatewayAccounts = codexAccounts.filter((account) => (
    isCodexGatewayAccount(account)
    && ['stored', 'healthy'].includes(account.status)
    && (!account.expires_at || Date.parse(account.expires_at) > Date.now())
  ));
  const codexGatewayOptions = codexGatewayAccounts.map((account) => (
    `<option value="${escapeHtml(account.id)}">${escapeHtml(account.alias)}${account.email_label ? ` · ${escapeHtml(account.email_label)}` : ''}${privateMark(account)}</option>`
  )).join('');
  // The whole Bedrock surface is derived from this list, so a console with no
  // Bedrock account registered renders exactly what it rendered before — the
  // card, the self-service form and the admin form all disappear together.
  // That is the configuration gate: state, not an environment variable.
  // Gated on the deployment flag first and the account list second. The flag is
  // what keeps a console that must not offer this login path from rendering any
  // trace of it — including the empty registration form, which carries no
  // credential but announces the mechanism just by existing.
  const bedrockAccounts = bedrockEnabled
    ? accounts.filter((account) => account.provider === 'bedrock')
    : [];
  const bedrockUsableAccounts = bedrockAccounts.filter(accountCanReceiveDevice);
  const bedrockOptions = bedrockUsableAccounts.map((account) => (
    `<option value="${escapeHtml(account.id)}">${escapeHtml(account.alias)} · ${escapeHtml(account.bedrock?.model_id ?? '')}</option>`
  )).join('');
  const codexUsage = codexGatewayAccounts.map((account) => accountUsageView(account, {
    showAccount: codexGatewayAccounts.length > 1,
  })).join('');
  // The third subscription, offered the same way as the other two: every
  // authorized account in the picker, each with its quota above the form.
  const geminiUsableAccounts = accounts.filter((account) => (
    account.provider === 'gemini' && accountCanReceiveDevice(account)
  ));
  const geminiOptions = geminiUsableAccounts.map((account) => (
    `<option value="${escapeHtml(account.id)}">${escapeHtml(account.alias)}${account.email_label ? ` · ${escapeHtml(account.email_label)}` : ''}${privateMark(account)}</option>`
  )).join('');
  const geminiUsage = geminiUsableAccounts.map((account) => accountUsageView(account, {
    showAccount: geminiUsableAccounts.length > 1,
  })).join('');
  const claudeUsage = selfServiceAccounts.map((account) => accountUsageView(account, {
    showAccount: selfServiceAccounts.length > 1,
  })).join('');
  const accountRows = accounts.map((account) => {
    const available = ['stored', 'healthy'].includes(account.status);
    const alert = alertsById.get(account.id)
      ?? alerts.accounts.find((entry) => entry.alias === account.alias)
      ?? null;
    const id = encodeURIComponent(account.id);
    const isPrivate = isRestrictedAccount(account);
    const authorization = account.provider === 'claude'
      ? `<a class="button secondary" href="/accounts/${id}/claude-authorization" data-i18n="owner-authorization">Owner authorization</a>`
      : account.provider === 'codex' && !isCodexApiKeyAccount(account)
        ? `<a class="button secondary" href="/accounts/${id}/codex-authorization" data-i18n="codex-authorization">Codex authorization</a>`
        : account.provider === 'gemini' && geminiEnabled
          ? `<a class="button secondary" href="/accounts/${id}/gemini-authorization" data-i18n="gemini-authorization">Gemini authorization</a>`
          : '';
    const enrollment = account.provider !== 'claude' ? ''
      : `<section class="acct-panel">
        <h3 data-i18n="enroll-panel-heading">One-time enrollment code</h3>
        ${available && isPrivate ? '<p class="muted tiny" data-i18n="restriction-no-enrollment">Private: issue from the setup form above with a machine name.</p>' : available ? `<form method="post" action="/accounts/${id}/enrollments" class="inline">
          <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
          <input name="member_label" aria-label="Member label for ${escapeHtml(account.alias)}" placeholder="member email/name" required maxlength="160">
          <button type="submit" data-i18n="enroll-device">Enroll device</button>
        </form>` : '<p class="muted tiny" data-i18n="owner-login-required">Account owner must authorize before member enrollment.</p>'}
      </section>`;
    const claudeControls = account.provider === 'claude' ? fableResetControl(account, csrf) : '';
    const codexControls = account.provider === 'codex'
      ? [codexResetControl(account, csrf), codexModelGuardControl(account, csrf), codexCreditGuardControl(account, csrf)].join('')
      : '';
    return `
    <article class="acct${isPrivate ? ' is-private' : ''}" data-account-row="${escapeHtml(account.id)}" id="account-${escapeHtml(account.id)}">
      <header class="acct-head">
        <div>
          <div class="acct-name"><strong>${escapeHtml(account.alias)}</strong>${isPrivate ? ' <span class="pill low" data-i18n="restriction-summary-private">Private</span>' : ''}${account.claude_reserve_state?.in_force ? ' <span class="pill low" data-i18n="claude-reserve-pill">Held in reserve</span>' : ''}</div>
          <div class="muted tiny acct-sub">${escapeHtml(providerLabel(account.provider))} · ${escapeHtml(account.email_label || 'No email label')}</div>
        </div>
        <div class="acct-tags">${statusBadge(account.status)}${alert ? credentialAlertBadge(alert) : ''}<span class="pill"><span data-i18n="devices">Devices</span>: <span data-account-device-count>${escapeHtml(account.active_devices ?? '—')}</span></span></div>
      </header>
      <div class="acct-body">
        <div class="acct-col">
          <h4 data-i18n="credential-history">Credential history</h4>
          ${expiryView(alert)}
          ${alert ? `<div class="muted tiny" data-i18n="${credentialAlertLabelKey(alert.code)}">Credential status needs attention.</div>` : ''}
          <div class="account-history muted tiny">${credentialCheckText(alert?.lastSuccessAt, 'last-successful-check')}${credentialCheckText(alert?.lastRotationAt, 'last-rotation')}</div>
        </div>
        <div class="acct-col">
          <h4 data-i18n="usage-quota">Usage quota</h4>
          ${accountUsageView(account)}
        </div>
        <div class="acct-col acct-actions">
          <h4 data-i18n="action">Action</h4>
          ${authorization}
          ${isCodexApiKeyAccount(account) ? '<span class="muted tiny" data-i18n="codex-api-key-account">OpenAI API key · billed per token</span>' : ''}
          ${account.external ? '<span class="muted tiny" data-i18n="existing-codex-agent">Existing Codex agent</span>' : ''}
          ${accountFailoverSummary(account, accounts)}
          <div>${GATEWAY_PROVIDERS.includes(account.provider) ? accountAccessPill(account) : ''}</div>
        </div>
      </div>
      <details class="acct-settings" data-persist-details="account-settings-${escapeHtml(account.id)}">
        <summary data-i18n="account-settings">Account settings</summary>
        <div class="acct-panels">
          <div class="acct-panels-main">${accountRestrictionControl(account, machines, csrf)}${claudeReserveControl(account, machines, accounts, csrf)}${geminiGuardControl(account, csrf)}</div>
          <div class="acct-panels-side">
          ${codexControls ? `<section class="acct-panel"><h3 data-i18n="codex-panel-heading">Codex quota controls</h3><div class="stack">${codexControls}</div></section>` : ''}
          ${claudeControls ? `<section class="acct-panel"><h3 data-i18n="claude-panel-heading">Claude limit reset</h3><div class="stack">${claudeControls}</div></section>` : ''}
          ${enrollment}
          <section class="acct-panel danger-zone">
            <h3 data-i18n="danger-zone-heading">Delete</h3>
            <p class="muted tiny" data-i18n="danger-zone-note">Deleting asks for confirmation and the account's name on the next page.</p>
            <a class="button danger" href="/accounts/${id}/delete" data-i18n="delete-account">Delete account</a>
          </section>
          </div>
        </div>
      </details>
    </article>
  `;
  }).join('');
  // Open mode has no verified identity, so the member types the label that keeps their
  // device names from colliding with somebody else's.
  const memberLabelField = openMode ? `<label><span data-i18n="member-label">Your label (self-asserted, not verified)</span>
                <input name="member_label" required pattern="[A-Za-z0-9][A-Za-z0-9._-]{0,63}" placeholder="alex" maxlength="64" data-draft-field>
              </label>` : '';
  const memberFormClass = openMode ? ' with-label' : '';
  const inventory = machineInventory({ machines, codexClients });
  // A machine can only be merged INTO one that already reported a handle, so the
  // options are exactly the non-legacy entries. Rendered once and shared by every
  // merge form on the page.
  const machineOptions = inventory.filter((entry) => entry.machine_id).map((entry) => (
    `<option value="${escapeHtml(entry.machine_id)}">${escapeHtml(entry.names.join(', ') || entry.machine_id)} · ${escapeHtml(entry.machine_id)}</option>`
  )).join('');
  const groupNames = Array.isArray(deviceGroups) ? deviceGroups : [];
  // Declared here but only ever called after the section is resolved below, so
  // the closure reads the settled values rather than the ones in scope now.
  const entryView = (entry) => machineEntryView(entry, {
    accounts, csrf, machineOptions, groupNames, section: filterProvider, deviceProvider,
  });
  // Filtering is judged on the *device* rows, not the machine: one machine can
  // hold Claude credentials on several accounts, so a machine is shown when any
  // of its rows matches, and the count below counts rows rather than machines.
  const filterAccounts = accounts.filter((account) => GATEWAY_PROVIDERS.includes(account.provider));
  const destinationAccounts = filterAccounts.filter(accountCanReceiveDevice);
  const requestedAccount = filterAccounts.find((account) => account.id === accountFilter) ?? null;
  const memberLabels = [...new Set(devices
    .filter((device) => !device.revoked_at && device.member_label)
    .map((device) => device.member_label))].sort((a, b) => a.localeCompare(b));
  const filterMember = memberLabels.includes(memberFilter) ? memberFilter : null;
  const filterGroup = groupNames.includes(groupFilter) ? groupFilter : null;
  // The provider a credential actually routes through. Falls back to the row's
  // original account for the same reason consoleCredentialRow does: a row with a
  // broken policy still belongs to a client, and guessing "Claude Code" for it
  // would put it in the wrong section rather than admitting the problem.
  const deviceProvider = (device) => {
    const selection = accountSelectionForDevice(device, accounts);
    return accountForId(accounts, selection.selectedAccountId ?? selection.originalAccountId)
      ?.provider ?? null;
  };
  // The inventory is partitioned by provider, and these two are always present
  // even when empty: a section that appeared only when populated would make an
  // empty one look like a page that had not finished loading.
  const INVENTORY_PROVIDERS = ['claude', 'codex', 'gemini'];
  const activeDeviceRows = devices.filter((device) => !device.revoked_at);
  // Any other provider a live credential is actually on. Empty in practice, and
  // therefore invisible — but a Bedrock credential that someone self-serves must
  // not silently vanish from the inventory just because the section list was
  // written when there were only two providers.
  // A section for a provider this console does not offer would be a navigation
  // affordance for a switched-off mechanism, so the flag suppresses it. The
  // account row itself stays in the accounts table: it is real, it holds a key,
  // and an operator who cannot see it cannot delete it either.
  const extraProviders = [...new Set(activeDeviceRows
    .map(deviceProvider)
    .filter((provider) => provider
      && !INVENTORY_PROVIDERS.includes(provider)
      && (provider !== 'bedrock' || bedrockEnabled)))].sort();
  const sectionProviders = [...INVENTORY_PROVIDERS, ...extraProviders];
  // An account named in the URL decides the section when no section is named.
  // Otherwise a link to a Codex account would land on the Claude tab and drop
  // the very filter it was built to carry.
  const filterProvider = sectionProviders.includes(providerFilter)
    ? providerFilter
    : (sectionProviders.includes(requestedAccount?.provider)
      ? requestedAccount.provider
      : sectionProviders[0]);
  const sectionFilterAccounts = filterAccounts
    .filter((account) => account.provider === filterProvider);
  // Scoped to the section, so an account id left over from another tab is
  // ignored rather than silently filtering this one to nothing.
  const filterAccount = requestedAccount?.provider === filterProvider ? requestedAccount : null;
  const anyFilter = Boolean(filterAccount || filterMember || filterGroup);
  // The provider partition, applied before any operator-chosen filter. It is not
  // one of them: `anyFilter` deliberately stays false when only a section is
  // selected, so the bulk switch still demands that the operator narrow the
  // selection rather than offering "move every Claude credential" as the
  // resting state of the page.
  const providerRows = (entry, { includeRevoked = false } = {}) => (entry.devices ?? [])
    .filter((device) => (includeRevoked || !device.revoked_at)
      && deviceProvider(device) === filterProvider);
  // A Codex machine enrolled against the dispenser holds no device row here at
  // all — it reports to the dispenser and never contacts this console. Judging
  // the section by device rows alone would drop those machines out of the Codex
  // section and out of every other one, which is to say off the page.
  const holdsSection = (entry, options) => providerRows(entry, options).length > 0
    || (filterProvider === 'codex' && (entry.codex ?? []).length > 0);
  // Both conditions apply together: "everyone under this GitHub account who is
  // currently on that provider account" is the selection worth acting on.
  const matchedRows = (entry) => providerRows(entry).filter((device) => {
    if (filterMember && device.member_label !== filterMember) return false;
    // Membership, not equality: a machine can be in more than one group.
    if (filterGroup && !(device.groups ?? []).includes(filterGroup)) return false;
    if (!filterAccount) return true;
    return accountSelectionForDevice(device, accounts).selectedAccountId === filterAccount.id;
  });
  const matchesFilter = (entry, options) => holdsSection(entry, options)
    && (!anyFilter || matchedRows(entry).length > 0);
  const filteredCount = anyFilter
    ? inventory.reduce((total, entry) => total + matchedRows(entry).length, 0)
    : 0;
  const matchedProviders = new Set(inventory
    .flatMap((entry) => matchedRows(entry))
    .map((device) => accountSelectionForDevice(device, accounts).selectedAccount?.provider)
    .filter(Boolean));
  const matchedProvider = matchedProviders.size === 1 ? [...matchedProviders][0] : null;
  // #19's ambiguity flag is gone rather than kept as a dormant guard: every row
  // in `matchedRows` comes from `providerRows`, which already required the
  // section's provider, so the flag could never be true again and the notice it
  // controlled could never render. `matchedProvider` itself stays — it is the
  // belt to the partition's braces if a later change loosens the section — and
  // the store's cross-provider refusal remains the real backstop.
  const filterSummary = [
    filterGroup ? `in <strong>${escapeHtml(filterGroup)}</strong>` : null,
    filterAccount ? `on <strong>${escapeHtml(filterAccount.alias)}</strong>` : null,
    filterMember ? `for <strong>${escapeHtml(filterMember)}</strong>` : null,
  ].filter(Boolean).join(' ');
  // The section already guarantees a single provider, so this is now a statement
  // of that fact rather than a rule that has to hold on its own. `matchedProvider`
  // is kept in the chain because a row whose account no longer resolves has no
  // section-derived provider either, and #19's refusal is still the thing that
  // catches it.
  // Where the matched rows already sit. An account holding every one of them can
  // only produce "already on target, skipped", so offering it is offering a
  // button with no effect -- which is what the account filter's own exclusion
  // has always said, just stated for the member and group filters too.
  const matchedAccountIds = new Set(inventory
    .flatMap((entry) => matchedRows(entry))
    .map((device) => accountSelectionForDevice(device, accounts).selectedAccountId));
  const everyRowAlreadyOn = (accountId) => filteredCount > 0
    && matchedAccountIds.size === 1
    && matchedAccountIds.has(accountId);
  const bulkTargetAccounts = destinationAccounts.filter((account) => (
    account.id !== filterAccount?.id
    && !everyRowAlreadyOn(account.id)
    && account.provider === (filterAccount?.provider ?? matchedProvider ?? filterProvider)
  ));

  const liveMachines = inventory.filter((entry) => entry.active > 0 && !entry.legacy && matchesFilter(entry));
  // Counted across the whole inventory, not the current section, so the tab a
  // machine is NOT on still says how much is over there. Without it a filter
  // that matches nothing here reads as "gone" rather than "on the other tab".
  const sectionCounts = new Map(sectionProviders.map((provider) => [
    provider,
    activeDeviceRows.filter((device) => deviceProvider(device) === provider).length
      + (provider === 'codex' ? codexClients.filter((client) => !client.revoked).length : 0),
  ]));
  const sectionHref = (provider) => {
    const params = new URLSearchParams();
    params.set('provider', provider);
    if (filterGroup) params.set('group', filterGroup);
    if (filterMember) params.set('member', filterMember);
    // The account filter is deliberately dropped when changing section: it names
    // an account of the section being left, so carrying it over would land on a
    // tab filtered to something it cannot contain.
    return `/?${params.toString()}`;
  };
  const sectionTabs = `<nav class="provider-tabs" aria-label="Credential provider">${sectionProviders.map((provider) => (
    `<a class="provider-tab${provider === filterProvider ? ' is-current' : ''}" href="${escapeHtml(sectionHref(provider))}"${provider === filterProvider ? ' aria-current="page"' : ''}>${escapeHtml(providerLabel(provider))}<span class="provider-tab-count">${sectionCounts.get(provider) ?? 0}</span></a>`
  )).join('')}</nav>`;
  // Kept in a group of their own rather than mixed in among machines: an issuance
  // nobody can attribute is not an inventory entry, and listing it as one would be
  // the quiet guess this whole view exists to avoid.
  const unattributed = inventory.filter((entry) => entry.active > 0 && entry.legacy && matchesFilter(entry));
  // Everything a machine ever held is kept, but one holding nothing live is history
  // rather than inventory, so it starts folded away.
  // Revoked rows count for the section here: a retired machine has nothing live
  // by definition, so judging its section on live rows only would hide every
  // retired machine on every tab.
  const retiredMachines = inventory.filter((entry) => (
    entry.active === 0 && matchesFilter(entry, { includeRevoked: true })
  ));

  return layout('Dashboard', `
    <div class="stack">
      ${error ? `<div class="notice error">${escapeHtml(error)}</div>` : ''}
      ${dashboardNoticeView(notice)}
      ${credentialAlertSummaryView(accounts, alerts)}
      ${openMode || adminIdentity ? `<section class="member-zone">
        <div class="zone-heading">
          <div>
            <span class="zone-label" data-i18n="member-zone-label">Member self-service · This is exactly what every member sees</span>
            <h1 data-i18n="member-heading">Set up AI tools on this device</h1>
            <p class="muted" data-i18n="member-intro">Choose a team account and get a local setup. No administrator handoff and no shared provider login.</p>
          </div>
          <div class="identity-chip">${openMode
            ? '<span data-i18n="no-identity">No identity</span><br><strong data-i18n="anonymous-visitor">Anonymous visitor</strong>'
            : `<span data-i18n="tailscale-identity">Tailscale identity</span><br><strong>${escapeHtml(adminIdentity)}</strong>`}</div>
        </div>
        <div class="provider-grid">
          <article class="provider-card">
            <div class="provider-title"><h2>Claude Code</h2>${selfServiceAccounts.length ? statusBadge('healthy') : statusBadge('login_required')}</div>
            <p class="muted" data-i18n="claude-description">Get a public-internet configuration scoped to this member and device. The provider OAuth token never leaves the server.</p>
            ${selfServiceAccounts.length ? `<div class="quota-list">${claudeUsage}</div>` : ''}
            ${selfServiceAccounts.length ? `<form method="post" action="/self-service" class="member-form with-machine${memberFormClass}" data-persist-draft="claude-self-service">
              <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
              <label><span data-i18n="team-account">Team account</span>
                <select name="account_id" required data-draft-field>${selfServiceOptions}</select>
              </label>
              ${memberLabelField}
              <label><span data-i18n="machine-optional">Machine (optional)</span>
                <input name="machine" pattern="[A-Za-z0-9][A-Za-z0-9._-]{0,63}" placeholder="my-macbook" maxlength="64" data-draft-field>
              </label>
              <label><span data-i18n="device-name">Device name</span>
                <input name="device_name" required pattern="[A-Za-z0-9][A-Za-z0-9._-]{0,63}" placeholder="my-macbook" maxlength="64" data-draft-field>
              </label>
              <div><button type="submit" data-i18n="get-claude">Get Claude Code setup</button></div>
            </form>` : `<div class="member-form">
              <label><span data-i18n="team-account">Team account</span><select disabled><option data-i18n="no-account">No account available</option></select></label>
              <label><span data-i18n="device-name">Device name</span><input disabled data-placeholder-en="Available after account enrollment" data-placeholder-zh="账号录入后即可填写" placeholder="Available after account enrollment"></label>
              <div><button type="button" disabled data-i18n="waiting-owner">Waiting for account owner</button></div>
            </div><p class="muted tiny" data-i18n="owner-add-once">An account owner adds it once below; every member can then self-serve.</p>`}
          </article>
          <article class="provider-card">
            <div class="provider-title"><h2>Codex</h2>${codexGatewayAccounts.length ? statusBadge('healthy') : statusBadge('login_required')}</div>
            <p class="muted" data-i18n="codex-description">The refresh center holds each account's credential. Turns route through this console, which meters every device and records the conversation — the same as Claude.</p>
            ${codexGatewayAccounts.length ? `<div class="quota-list">${codexUsage}</div>` : ''}
            ${codexGatewayAccounts.length ? `<form method="post" action="/self-service" class="member-form with-machine${memberFormClass}" data-persist-draft="codex-gateway-self-service">
              <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
              <label><span data-i18n="team-account">Team account</span>
                <select name="account_id" required data-draft-field>${codexGatewayOptions}</select>
              </label>
              ${memberLabelField}
              <label><span data-i18n="machine-optional">Machine (optional)</span>
                <input name="machine" pattern="[A-Za-z0-9][A-Za-z0-9._-]{0,63}" placeholder="my-laptop" maxlength="64" data-draft-field>
              </label>
              <label><span data-i18n="device-name">Device name</span>
                <input name="device_name" required pattern="[A-Za-z0-9][A-Za-z0-9._-]{0,63}" placeholder="my-laptop" maxlength="64" data-draft-field>
              </label>
              <div><button type="submit" data-i18n="get-codex-gateway">Get Codex setup</button></div>
            </form>
            <p class="muted tiny" data-i18n="codex-machine-hint">Enter the same Machine name each time to keep several Codex accounts on one computer in a single inventory row.</p>` : `<div class="member-form">
              <label><span data-i18n="team-account">Team account</span><select disabled><option data-i18n="no-account">No account available</option></select></label>
              <label><span data-i18n="device-name">Device name</span><input disabled data-placeholder-en="Available after account enrollment" data-placeholder-zh="账号录入后即可填写" placeholder="Available after account enrollment"></label>
              <div><button type="button" disabled data-i18n="waiting-owner">Waiting for account owner</button></div>
            </div><p class="muted tiny" data-i18n="owner-add-once">An account owner adds it once below; every member can then self-serve.</p>`}
          </article>
          ${geminiEnabled ? `<article class="provider-card">
            <div class="provider-title"><h2>Gemini</h2>${geminiUsableAccounts.length ? statusBadge('healthy') : statusBadge('login_required')}</div>
            <p class="muted" data-i18n="gemini-description">A Google AI Pro / Ultra subscription, for Gemini CLI, Paseo or any Gemini API client. The Google sign-in stays on this server; turns route through this console and are metered per device.</p>
            ${geminiUsableAccounts.length ? `<div class="quota-list">${geminiUsage}</div>` : ''}
            ${geminiUsableAccounts.length ? `<form method="post" action="/self-service" class="member-form with-machine${memberFormClass}" data-persist-draft="gemini-self-service">
              <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
              <label><span data-i18n="team-account">Team account</span>
                <select name="account_id" required data-draft-field>${geminiOptions}</select>
              </label>
              ${memberLabelField}
              <label><span data-i18n="machine-optional">Machine (optional)</span>
                <input name="machine" pattern="[A-Za-z0-9][A-Za-z0-9._-]{0,63}" placeholder="my-laptop" maxlength="64" data-draft-field>
              </label>
              <label><span data-i18n="device-name">Device name</span>
                <input name="device_name" required pattern="[A-Za-z0-9][A-Za-z0-9._-]{0,63}" placeholder="my-laptop" maxlength="64" data-draft-field>
              </label>
              <div><button type="submit" data-i18n="get-gemini">Get Gemini setup</button></div>
            </form>` : `<div class="member-form">
              <label><span data-i18n="team-account">Team account</span><select disabled><option data-i18n="no-account">No account available</option></select></label>
              <label><span data-i18n="device-name">Device name</span><input disabled data-placeholder-en="Available after account enrollment" data-placeholder-zh="账号录入后即可填写" placeholder="Available after account enrollment"></label>
              <div><button type="button" disabled data-i18n="waiting-owner">Waiting for account owner</button></div>
            </div><p class="muted tiny" data-i18n="owner-add-once">An account owner adds it once below; every member can then self-serve.</p>`}
          </article>` : ''}
          ${bedrockAccounts.length ? `<article class="provider-card">
            <div class="provider-title"><h2>AWS Bedrock</h2>${bedrockUsableAccounts.length ? statusBadge('healthy') : statusBadge('login_required')}</div>
            <p class="muted" data-i18n="bedrock-description">A device token in, metered Bedrock turns out — for Claude Code, Codex, or your own Converse calls. The AWS key stays on this server; each account is pinned to one region and a list of models.</p>
            ${bedrockUsableAccounts.length ? `<form method="post" action="/self-service" class="member-form${memberFormClass}" data-persist-draft="bedrock-self-service">
              <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
              <label><span data-i18n="team-account">Team account</span>
                <select name="account_id" required data-draft-field>${bedrockOptions}</select>
              </label>
              ${memberLabelField}
              <label><span data-i18n="device-name">Device name</span>
                <input name="device_name" required pattern="[A-Za-z0-9][A-Za-z0-9._-]{0,63}" placeholder="my-laptop" maxlength="64" data-draft-field>
              </label>
              <div><button type="submit" data-i18n="get-bedrock">Get Bedrock token</button></div>
            </form>
            <p class="muted tiny" data-i18n="bedrock-scope-note">Streaming Claude and Codex turns are carried. Prompts are not archived on this path — per-turn token counts only.</p>` : `<div class="member-form">
              <label><span data-i18n="team-account">Team account</span><select disabled><option data-i18n="no-account">No account available</option></select></label>
              <div><button type="button" disabled data-i18n="waiting-owner">Waiting for account owner</button></div>
            </div><p class="muted tiny" data-i18n="bedrock-unpinned">A registered Bedrock account needs a region, a model id and a key before it can be used.</p>`}
          </article>` : ''}
        </div>
        ${openMode ? '<p class="muted tiny" data-i18n="member-label-note">Nobody checks the label. It only keeps two members\' device names apart.</p>' : ''}
        ${adminArea ? '' : memberDevicesView(memberDevices, csrf)}
        ${!adminArea && memberCanAddAccounts ? memberAccountsView(accounts.filter((account) => memberAccountIds.includes(account.id)), csrf, { geminiEnabled }) : ''}
      </section>` : ''}

      ${adminArea ? `<section class="admin-zone">
        <div class="admin-heading">
          <span class="badge stored" data-i18n="admin-zone">Administrator area</span>
          <h2 data-i18n="admin-heading">Accounts, devices, and exceptional enrollment</h2>
          <p class="muted" data-i18n="admin-intro">Use this area to add provider accounts once, inspect devices, and revoke access. Routine member setup happens above.</p>
        </div>
        <section class="grid">
          <article class="card summary"><span class="muted" data-i18n="accounts">Accounts</span><strong>${accounts.length}</strong></article>
          <article class="card summary"><span class="muted" data-i18n="healthy">Healthy</span><strong>${healthy}</strong></article>
          <article class="card summary"><span class="muted" data-i18n="active-claude-credentials">Active Claude credentials</span><strong>${activeDevices.length}</strong></article>
          ${conversationHookUpgrade}
          <article class="card">
            <div class="topbar"><div><h2 data-i18n="accounts">Accounts</h2><div class="muted tiny" data-i18n="upstream-secret-note">Provider tokens are encrypted and never displayed after submission. Exceptional one-time enrollment remains available per account.</div></div></div>
            ${ACCOUNT_CARD_STYLES}
            <div class="acct-list" aria-label="Credential accounts and safe health metadata">${accountRows || '<p class="empty" data-i18n="no-accounts">No accounts yet.</p>'}</div>
          </article>
          <article class="card split">
            <h2 data-i18n="add-claude-heading">Add a Claude Code team account</h2>
            <div class="notice"><span data-i18n="add-claude-help">Register the expected owner email once. The owner completes OAuth later from the account's permanent authorization page; no token is handed to an administrator.</span></div>
            <form method="post" action="/accounts" class="stack" autocomplete="off" data-persist-draft="register-claude-account">
              <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
              <input type="hidden" name="provider" value="claude">
              <label><span data-i18n="account-alias">Account alias</span>
                <input name="alias" required pattern="[A-Za-z0-9][A-Za-z0-9._-]{1,63}" placeholder="claude-max-1" data-draft-field>
              </label>
              <label><span data-i18n="account-email">Account email label</span>
                <input name="email_label" type="email" placeholder="owner@example.com" maxlength="160" required data-draft-field>
              </label>
              <button type="submit" data-i18n="register-account">Register account</button>
            </form>
          </article>
          <article class="card split">
            <h2 data-i18n="add-codex-heading">Add a Codex team account</h2>
            <div class="notice"><span data-i18n="add-codex-help">Register the alias, then authorize the ChatGPT subscription from the account's own page. No separate codex login on another machine is needed.</span></div>
            <form method="post" action="/accounts" class="stack" autocomplete="off" data-persist-draft="register-codex-account">
              <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
              <input type="hidden" name="provider" value="codex">
              <label><span data-i18n="account-alias">Account alias</span>
                <input name="alias" required pattern="[A-Za-z0-9][A-Za-z0-9._-]{1,63}" placeholder="codex-shared-1" data-draft-field>
              </label>
              <label><span data-i18n="account-email-optional">Account email label (optional, checked at authorization)</span>
                <input name="email_label" type="email" placeholder="owner@example.com" maxlength="160" data-draft-field>
              </label>
              ${codexApiKeyEnabled ? `<label><span data-i18n="codex-api-key-optional">OpenAI API key (optional; instead of ChatGPT authorization, billed per token)</span>
                <input name="openai_api_key" type="password" autocomplete="off" maxlength="4096" placeholder="sk-...">
              </label>` : ''}
              <button type="submit" data-i18n="register-account">Register account</button>
            </form>
          </article>
          ${geminiEnabled ? `<article class="card split">
            <h2 data-i18n="add-gemini-heading">Add a Gemini (Google AI Pro / Ultra) account</h2>
            <div class="notice"><span data-i18n="add-gemini-help">Register the alias, then sign in with Google from the account's own page. The console signs in the way the Antigravity app does, since that is the only Google client consumer plans still work in. Google's terms forbid using a consumer plan through a proxy and it has suspended accounts for it; use an account you can afford to lose.</span></div>
            <form method="post" action="/accounts" class="stack" autocomplete="off" data-persist-draft="register-gemini-account">
              <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
              <input type="hidden" name="provider" value="gemini">
              <label><span data-i18n="account-alias">Account alias</span>
                <input name="alias" required pattern="[A-Za-z0-9][A-Za-z0-9._-]{1,63}" placeholder="gemini-ultra-1" data-draft-field>
              </label>
              <label><span data-i18n="account-email-optional">Account email label (optional, checked at authorization)</span>
                <input name="email_label" type="email" placeholder="owner@gmail.com" maxlength="160" data-draft-field>
              </label>
              <button type="submit" data-i18n="register-account">Register account</button>
            </form>
          </article>` : ''}
          ${bedrockEnabled ? `<article class="card split">
            <h2 data-i18n="add-bedrock-heading">Add an AWS Bedrock account</h2>
            <div class="notice"><span data-i18n="add-bedrock-help">The only provider whose key is pasted rather than authorized: a Bedrock API key is issued in the AWS console, so there is no OAuth round trip to make. It is encrypted on submission and never shown again. Registering the first one makes the Bedrock panel appear for members.</span></div>
            <form method="post" action="/accounts" class="stack" autocomplete="off">
              <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
              <input type="hidden" name="provider" value="bedrock">
              <label><span data-i18n="account-alias">Account alias</span>
                <input name="alias" required pattern="[A-Za-z0-9][A-Za-z0-9._-]{1,63}" placeholder="bedrock-astra-1">
              </label>
              <label><span data-i18n="bedrock-region">AWS region</span>
                <input name="region" required pattern="[a-z]{2}(-[a-z]+)+-[0-9]{1,2}" placeholder="us-west-2">
              </label>
              <label><span data-i18n="bedrock-model-id">Models this account may invoke (ids or * patterns, comma-separated)</span>
                <input name="model_id" required maxlength="2700" placeholder="us.anthropic.claude-opus-5-5, us.anthropic.claude-haiku-5-5, us.openai.gpt-6*">
              </label>
              <label><span data-i18n="bedrock-api-key">Bedrock API key</span>
                <input name="api_key" type="password" required autocomplete="off" maxlength="4096">
              </label>
              <button type="submit" data-i18n="register-account">Register account</button>
            </form>
          </article>` : ''}
          <article class="card split">
            <h2 data-i18n="member-flow">What members actually do</h2>
            <div class="stack">
              <p><strong>1.</strong> <span data-i18n="member-step-1">Join the tailnet and open this page.</span></p>
              <p><strong>2.</strong> <span data-i18n="member-step-2">Choose a tool and account, then enter a device name.</span></p>
              <p><strong>3.</strong> <span data-i18n="member-step-3">Copy or download the one-time local installer and run it.</span></p>
              <p><strong>4.</strong> <span data-i18n="member-step-4">Revoke only that device if it is lost or retired.</span></p>
            </div>
            <div class="notice success" data-i18n="same-self-service">Administrators and members see the same self-service area. No manual credential delivery is required.</div>
          </article>
          <article class="card">
            <div class="topbar"><div>
              <h2><span data-i18n="machines">Machines</span> (${liveMachines.length})</h2>
              <div class="muted tiny" data-i18n="machines-intro">One row per machine, with every credential it holds underneath. A machine is identified by an opaque random handle — reported by its own agent, or minted here for one issuance when the machine has no agent to report one. It says nothing about who is using it, and the member label beside it is self-asserted and unverified.</div>
            </div></div>
            <details class="machine-group-registry"${groupNames.length ? ' data-persist-details="machine-groups"' : ' open'}>
              <summary>Machine groups (${groupNames.length})</summary>
              <p class="muted tiny">${groupNames.length
    ? 'Names are created here once. Each machine then picks from this list, so a group is never two groups differing by a typo. Removing a name here takes it off every machine; nothing else about them changes.'
    : 'Group machines so they can be switched to another account together. Create a name here and it appears on every machine below, and as a filter above. Nothing else about a machine changes.'}</p>
              <form method="post" action="/device-groups" class="inline">
                <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
                <input type="hidden" name="action" value="create">
                <input name="name" required maxlength="64" pattern="[A-Za-z0-9][A-Za-z0-9._ -]{0,63}" placeholder="new group name" aria-label="New machine group name">
                <button type="submit" class="secondary">Create group</button>
              </form>
              ${groupNames.length ? `<ul class="machine-group-list">${groupNames.map((name) => `<li>
                <form method="post" action="/device-groups" class="inline">
                  <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
                  <input type="hidden" name="action" value="rename">
                  <input type="hidden" name="group" value="${escapeHtml(name)}">
                  <input name="name" value="${escapeHtml(name)}" required maxlength="64" pattern="[A-Za-z0-9][A-Za-z0-9._ -]{0,63}" aria-label="Rename ${escapeHtml(name)}">
                  <button type="submit" class="secondary tiny">Rename</button>
                </form>
                <form method="post" action="/device-groups" class="inline">
                  <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
                  <input type="hidden" name="action" value="delete">
                  <input type="hidden" name="group" value="${escapeHtml(name)}">
                  <button type="submit" class="danger tiny">Delete</button>
                </form>
              </li>`).join('')}</ul>` : '<p class="muted tiny">No groups yet.</p>'}
            </details>
            ${openMode ? '<div class="notice error open-banner" role="status" data-i18n="open-account-switch-warning">Open mode has no verified actor: anyone who can reach this console can switch any active device. The actor is recorded as anonymous; a member label is not an actor.</div>' : ''}
            ${sectionTabs}
            ${filterAccounts.length ? `<form method="get" action="/" class="machine-filter">
              <input type="hidden" name="provider" value="${escapeHtml(filterProvider)}">
              <label><span>${escapeHtml(providerLabel(filterProvider))} account</span>
                <select name="account">
                  <option value="">All ${escapeHtml(providerLabel(filterProvider))} accounts</option>
                  ${sectionFilterAccounts.map((account) => (
                    `<option value="${escapeHtml(account.id)}"${account.id === filterAccount?.id ? ' selected' : ''}>${escapeHtml(account.alias)}</option>`
                  )).join('')}
                </select>
              </label>
              ${groupNames.length ? `<label><span>Machine group</span>
                <select name="group">
                  <option value="">All machines</option>
                  ${groupNames.map((name) => (
                    `<option value="${escapeHtml(name)}"${name === filterGroup ? ' selected' : ''}>${escapeHtml(name)}</option>`
                  )).join('')}
                </select>
              </label>` : ''}
              <label><span>Member</span>
                <select name="member">
                  <option value="">Everyone</option>
                  ${memberLabels.map((label) => (
                    `<option value="${escapeHtml(label)}"${label === filterMember ? ' selected' : ''}>${escapeHtml(label)}</option>`
                  )).join('')}
                </select>
              </label>
              <noscript><button type="submit">Apply</button></noscript>
            </form>` : ''}
            ${anyFilter ? (filteredCount && bulkTargetAccounts.length ? `<form method="post" action="/devices/account" class="bulk-switch stack">
              <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
              <input type="hidden" name="from_account_id" value="${escapeHtml(filterAccount?.id ?? '')}">
              <input type="hidden" name="member_label" value="${escapeHtml(filterMember ?? '')}">
              <input type="hidden" name="group" value="${escapeHtml(filterGroup ?? '')}">
              <input type="hidden" name="expected_count" value="${filteredCount}">
              <div><strong>${filteredCount}</strong> active credential(s) ${filterSummary}.</div>
              <label><span>Move all of them to</span>
                <select name="selected_account_id" required>
                  ${bulkTargetAccounts.map((account) => (
                    `<option value="${escapeHtml(account.id)}">${escapeHtml(accountDisplayLabel(account))}</option>`
                  )).join('')}
                </select>
              </label>
              <button type="submit" class="danger">Switch all ${filteredCount}</button>
              <div class="muted tiny">Applies to whatever matches when you press it, and refuses if that is no longer ${filteredCount}. Rows already on the target, or that cannot move, are reported and left alone.</div>
            </form>` : `<div class="notice"><span>${filteredCount
    ? `No other usable ${escapeHtml(providerLabel(filterProvider))} account is available for ${filterSummary}.`
    : `No active credential matches ${filterSummary}.`}</span></div>`) : ''}
            ${codexUnavailable.length ? `<div class="notice"><span data-i18n="codex-inventory-unavailable">Codex machines could not be read for at least one credential home, so any machine known only to the dispenser is missing from this list.</span><br><span class="tiny">${escapeHtml(codexUnavailable.map((entry) => entry.alias).join(', '))}</span></div>` : ''}
            ${liveMachines.length + unattributed.length + retiredMachines.length ? `<div class="machine-search-bar">
              <label class="machine-search-field"><span data-i18n="machine-search">Search machines</span>
                <input type="search" data-machine-search autocomplete="off" aria-label="Search machines"
                  data-placeholder-en="alias · device · member · machine id" data-placeholder-zh="账号 · 设备 · 成员 · 机器 id"
                  placeholder="alias · device · member · machine id">
              </label>
              <p class="empty machine-search-empty" data-machine-search-empty hidden data-i18n="machine-search-empty">No machine matches your search.</p>
            </div>` : ''}
            <div class="machine-list">${liveMachines.map(entryView).join('')
              || '<p class="empty" data-i18n="no-machines">No machine holds a credential yet.</p>'}</div>
            ${unattributed.length ? `<section class="machine-group" data-unattributed-credentials="${unattributed.length}">
              <h3><span data-i18n="unattributed-credentials">Credentials not attributed to a machine</span> (${unattributed.length})</h3>
              <p class="muted tiny" data-i18n="unattributed-intro">Issued before machine handles existed, or through a path that reports none — a browser is not an agent and has none to give. Nothing is inferred from a matching name or member label; file one under a machine to have it counted there.</p>
              <div class="machine-list">${unattributed.map(entryView).join('')}</div>
            </section>` : ''}
            ${retiredMachines.length ? `<details class="machine-group" data-retired-machines="${retiredMachines.length}" data-persist-details="retired-machines">
              <summary><span data-i18n="retired-machines">Machines with no active credential</span> (${retiredMachines.length})</summary>
              <div class="machine-list">${retiredMachines.map(entryView).join('')}</div>
            </details>` : ''}
          </article>
        </section>
      </section>` : ''}
    </div>
  `, { openMode, activeTab: 'overview', completedDraft });
}

export function claudeAuthorizationView({
  account,
  csrf,
  ownerPageUrl,
  authorization = null,
  error = null,
  openMode = false,
}) {
  return layout('Claude account authorization', `
    <section class="login">
      <div class="card stack">
        <div><span class="badge stored">Claude Code</span></div>
        <h1 data-i18n="owner-auth-heading">Account owner authorization</h1>
        <p><span data-i18n="owner-auth-account">Expected account</span>: <strong>${escapeHtml(account.email_label)}</strong><br>
          <span data-i18n="team-account">Team account</span>: <strong>${escapeHtml(account.alias)}</strong></p>
        ${error ? `<div class="notice error">${escapeHtml(error)}</div>` : ''}
        <div class="notice" data-i18n="owner-page-permanent">This control-page URL is permanent. Open it whenever the account owner is ready; the temporary OAuth session is created only after Start authorization is pressed.</div>
        <pre id="owner-page-url">${escapeHtml(ownerPageUrl)}</pre>
        <button type="button" class="secondary" data-copy-target="owner-page-url" data-i18n="copy-owner-link">Copy owner page link</button>
        <form method="post" action="/accounts/${encodeURIComponent(account.id)}/claude-authorization/start">
          <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
          <button type="submit" data-i18n="start-authorization">Start a fresh authorization</button>
        </form>
        ${authorization ? `
          <div class="notice success"><span data-i18n="temporary-session-ready">A fresh 15-minute authorization session is ready.</span><br><span class="tiny">${untilHtml(authorization.expires_at, 'expires')}</span></div>
          <ol class="stack">
            <li data-i18n="owner-auth-step-1">Open the Claude page below and sign in with the expected account.</li>
            <li data-i18n="owner-auth-step-2">Approve inference and usage-view access, then copy the complete code including # and everything after it.</li>
            <li data-i18n="owner-auth-step-3">Return here, paste the code, and submit. The server exchanges and stores the credential automatically.</li>
          </ol>
          <a class="button" href="${escapeHtml(authorization.url)}" target="_blank" rel="noopener noreferrer" data-i18n="open-claude-authorization">Open Claude authorization</a>
          <form method="post" action="/accounts/${encodeURIComponent(account.id)}/claude-authorization/complete" class="stack" autocomplete="off">
            <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
            <label><span data-i18n="authorization-code">Complete authorization code</span>
              <textarea name="authorization_code" required minlength="20" spellcheck="false" autocomplete="off" placeholder="code#state"></textarea>
            </label>
            <button type="submit" data-i18n="complete-authorization">Complete authorization</button>
          </form>
        ` : ''}
        <div class="notice" data-i18n="owner-auth-security">Passwords, browser cookies, authorization codes, and provider tokens are never shown to an administrator. A mismatched account email is rejected before storage.</div>
        <a class="button secondary" href="/" data-i18n="back-dashboard">Back to dashboard</a>
      </div>
    </section>
  `, { openMode });
}

export function codexAuthorizationView({
  account,
  csrf,
  ownerPageUrl,
  authorization = null,
  seedHome = null,
  error = null,
  openMode = false,
}) {
  return layout('Codex account authorization', `
    <section class="login">
      <div class="card stack">
        <div><span class="badge stored">Codex</span></div>
        <h1 data-i18n="codex-auth-heading">Codex account authorization</h1>
        <p><span data-i18n="team-account">Team account</span>: <strong>${escapeHtml(account.alias)}</strong>${account.email_label ? `<br><span data-i18n="owner-auth-account">Expected account</span>: <strong>${escapeHtml(account.email_label)}</strong>` : ''}</p>
        ${error ? `<div class="notice error">${escapeHtml(error)}</div>` : ''}
        <div class="notice">${seedHome
          ? `<span data-i18n="codex-target-seed">On completion the credential is written straight into the Codex credential home below and is never shown.</span><br><span class="tiny">${escapeHtml(seedHome)}</span>`
          : '<span data-i18n="codex-target-manual">No Codex credential home is configured, so the resulting auth.json is shown once for you to copy or download. The console writes nothing.</span>'}</div>
        <div class="notice" data-i18n="codex-localhost-expected">Expect the final page to fail. OpenAI registers this client against http://localhost:1455 and sends the browser there, where nothing is listening. "Unable to connect" or "site can't be reached" is the successful outcome, not an error — the address bar then holds the authorization code.</div>
        <div class="notice" data-i18n="owner-page-permanent">This control-page URL is permanent. Open it whenever the account owner is ready; the temporary OAuth session is created only after Start authorization is pressed.</div>
        <pre id="owner-page-url">${escapeHtml(ownerPageUrl)}</pre>
        <button type="button" class="secondary" data-copy-target="owner-page-url" data-i18n="copy-owner-link">Copy owner page link</button>
        <form method="post" action="/accounts/${encodeURIComponent(account.id)}/codex-authorization/start">
          <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
          <button type="submit" data-i18n="start-authorization">Start a fresh authorization</button>
        </form>
        ${authorization ? `
          <div class="notice success">${authorization.url
            ? '<span data-i18n="temporary-session-ready">A fresh 15-minute authorization session is ready.</span>'
            : '<span data-i18n="session-still-open">This authorization session is still open, so the code you already have can be pasted again. Starting a fresh one would invalidate it.</span>'
          }<br><span class="tiny">${untilHtml(authorization.expires_at, 'expires')}</span></div>
          ${authorization.url ? `
          <ol class="stack">
            <li data-i18n="codex-auth-step-1">Open the OpenAI page below and sign in with the ChatGPT account that holds the Codex subscription.</li>
            <li data-i18n="codex-auth-step-2">Let the browser land on the localhost address that fails to load, then copy that whole address out of the address bar.</li>
            <li data-i18n="codex-auth-step-3">Paste it here and submit. The code alone also works. The server exchanges it directly with OpenAI.</li>
          </ol>
          <a class="button" href="${escapeHtml(authorization.url)}" target="_blank" rel="noopener noreferrer" data-i18n="open-codex-authorization">Open OpenAI authorization</a>
          ` : ''}
          <form method="post" action="/accounts/${encodeURIComponent(account.id)}/codex-authorization/complete" class="stack" autocomplete="off">
            <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
            <label><span data-i18n="codex-redirect-label">Failed localhost address, or the code alone</span>
              <textarea name="authorization_code" required minlength="8" spellcheck="false" autocomplete="off" placeholder="http://localhost:1455/auth/callback?code=...&amp;state=..."></textarea>
            </label>
            <button type="submit" data-i18n="complete-authorization">Complete authorization</button>
          </form>
        ` : ''}
        ${seedHome ? `
          <hr>
          <h2 data-i18n="codex-paste-heading">Or paste an existing auth.json</h2>
          <p class="muted tiny" data-i18n="codex-paste-intro">For when the redirect cannot be completed — a quarantined refresh chain, a browser that cannot reach this console, or a credential minted on another machine. This writes the credential straight into the credential home and clears any refresh quarantine, exactly as a fresh authorization would. Unlike the flow above there is no 15-minute window and no code to spend, so a mistake costs nothing but a retry.</p>
          <form method="post" action="/accounts/${encodeURIComponent(account.id)}/codex-authorization/paste" class="stack" autocomplete="off">
            <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
            <label><span data-i18n="codex-paste-label">Contents of ~/.codex/auth.json</span>
              <textarea name="credential_json" required minlength="8" spellcheck="false" autocomplete="off" placeholder='{"OPENAI_API_KEY":null,"tokens":{"id_token":"...","access_token":"...","refresh_token":"...","account_id":"..."}}'></textarea>
            </label>
            <button type="submit" data-i18n="codex-paste-submit">Store this credential</button>
          </form>
          <div class="notice error" data-i18n="codex-paste-warning">Paste the auth.json from the login itself, not one taken off a client machine — a distributed copy carries a deliberately invalid refresh_token and would leave the refresh centre unable to renew anything. Clear the clipboard afterwards.</div>
        ` : '<div class="notice" data-i18n="codex-paste-readonly">This console has no write authority for this account. Use the one-time auth.json handoff after authorization; a credential cannot be pasted here.</div>'}
        <div class="notice" data-i18n="codex-auth-security">The authorization session is single-use, expires in 15 minutes, and is replaced when a new one starts. A pasted address is checked against the state this console issued; a bare code carries no state and relies on PKCE and there being exactly one live session. The PKCE verifier is encrypted at rest and the resulting credential is never written to state.json, the audit log, or a log line.</div>
        <a class="button secondary" href="/" data-i18n="back-dashboard">Back to dashboard</a>
      </div>
    </section>
  `, { openMode });
}

export function codexCredentialView({
  account,
  authJson,
  seedHome = '/var/lib/codex-credential',
  error = null,
  openMode = false,
}) {
  const profile = account.alias.replace(/[^A-Za-z0-9._-]/g, '-');
  const filename = `codex-auth-${profile}.json`;
  const seedCommand = `sudo -u codex-refresh CODEX_CRED_HOME=${shellSingleQuote(seedHome)} node /opt/claude-codex-gateway/codex-credential/refresh-center/seed.js ./${filename}`;
  return layout('Codex credential ready', `
    <section class="card stack">
      ${error ? `<div class="notice error">${escapeHtml(error)}</div>` : ''}
      <div class="notice success"><span data-i18n="codex-account-authorized">This Codex account is authorized</span>: <strong>${escapeHtml(account.alias)}</strong></div>
      <h1 data-i18n="codex-copy-now">Copy or download this credential now</h1>
      <p class="muted" data-i18n="codex-one-time-json">This is the complete auth.json, including a live single-use refresh token. It is displayed once; the console stores no copy and this page cannot be reproduced. Keep it readable only by you and delete it once the credential centre has been seeded.</p>
      <pre id="codex-auth-json">${escapeHtml(authJson)}</pre>
      <div class="setup-actions">
        <button type="button" data-download-target="codex-auth-json" data-download-name="${escapeHtml(filename)}" data-i18n="download-auth-json">Download auth.json</button>
        <button type="button" class="secondary" data-copy-target="codex-auth-json" data-i18n="copy-auth-json">Copy auth.json</button>
      </div>
      <h3 data-i18n="codex-seed-command">Seed the credential centre with it</h3>
      <div class="run-command">${escapeHtml(seedCommand)}</div>
      <div class="notice" data-i18n="codex-seed-stale">Seeding is a handover, not a backup: the centre rotates the refresh token on its first run and this file dies at that moment. Delete it afterwards rather than keeping it.</div>
      <div class="notice" data-i18n="closing-hides-token">Closing or refreshing this page permanently hides the credential.</div>
      <a class="button secondary" href="/" data-i18n="back-dashboard">Back to dashboard</a>
    </section>
  `, { openMode });
}

export function enrollmentCreatedView({ account, memberLabel, link, openMode = false }) {
  return layout('Enrollment created', `
    <section class="login">
      <div class="card stack">
        <div class="notice success">One-time enrollment created for <strong>${escapeHtml(memberLabel)}</strong>.</div>
        <h1>${escapeHtml(account.alias)}</h1>
        <p class="muted">This link expires in 30 minutes and can be used exactly once. Send it through a private channel.</p>
        <pre id="enrollment-link">${escapeHtml(link)}</pre>
        <button type="button" data-copy-target="enrollment-link">Copy enrollment link</button>
        <a class="button secondary" href="/" data-i18n="back-dashboard">Back to dashboard</a>
      </div>
    </section>
  `, { openMode });
}

export function enrollmentView({ account, memberLabel, code, error = null, openMode = false }) {
  return layout('Enroll device', `
    <section class="login">
      <div class="card stack">
        <div><span class="badge stored">${escapeHtml(providerLabel(account.provider))}</span></div>
        <h1 data-i18n="enroll-heading">Enroll a device</h1>
        <p>Account: <strong>${escapeHtml(account.alias)}</strong><br>Member: <strong>${escapeHtml(memberLabel || 'Unlabelled member')}</strong></p>
        ${error ? `<div class="notice error">${escapeHtml(error)}</div>` : ''}
        <form method="post" action="/enroll/${encodeURIComponent(code)}" class="stack">
          <label><span data-i18n="device-name">Device name</span>
            <input name="device_name" required pattern="[A-Za-z0-9][A-Za-z0-9._-]{0,63}" placeholder="work-laptop" maxlength="64">
          </label>
          <button type="submit" data-i18n="create-device-credential">Create device credential</button>
        </form>
        <p class="muted tiny" data-i18n="device-scope-note">The resulting credential is scoped to this device and can be revoked without affecting anyone else.</p>
      </div>
    </section>
  `, { openMode });
}

function shellSingleQuote(value) {
  return `'${String(value).replaceAll("'", "'\"'\"'")}'`;
}

function powerShellSingleQuote(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

function base64Asset(assets, name) {
  const source = assets?.[name];
  if (typeof source !== 'string') throw new Error(`missing Codex installer asset: ${name}`);
  return Buffer.from(source, 'utf8').toString('base64');
}

function codexUnixInstaller({ assets, endpoint, certPin, token, profileName, clientConfigVersion }) {
  return `#!/usr/bin/env bash
set -euo pipefail

STAGE="$(mktemp -d "\${TMPDIR:-/tmp}/codex-gateway.XXXXXX")"
ROOT="$STAGE/client-agent"
STAMP_TMP=""
cleanup() {
  [ -z "$STAMP_TMP" ] || rm -f -- "$STAMP_TMP"
  rm -rf "$STAGE"
}
trap cleanup EXIT

write_asset() {
  local relative="$1"
  local payload="$2"
  mkdir -p "$(dirname "$ROOT/$relative")"
  node -e 'require("node:fs").writeFileSync(process.argv[1], Buffer.from(process.argv[2], "base64"))' \\
    "$ROOT/$relative" "$payload"
  # Assets land at the default mode, so anything install.sh execs has to be made
  # executable here. Keyed off the extension rather than a per-file chmod: the
  # per-file version silently stopped covering new scripts as they were added,
  # and the symptom was a machine that installed cleanly and never renewed.
  case "$relative" in
    *.sh) chmod 700 "$ROOT/$relative" ;;
  esac
}

write_asset pull.js ${shellSingleQuote(base64Asset(assets, 'pull.js'))}
write_asset profiles.js ${shellSingleQuote(base64Asset(assets, 'profiles.js'))}
write_asset codex-gateway.js ${shellSingleQuote(base64Asset(assets, 'codex-gateway.js'))}
write_asset package.json ${shellSingleQuote(base64Asset(assets, 'package.json'))}
write_asset lib/pinned-request.js ${shellSingleQuote(base64Asset(assets, 'lib/pinned-request.js'))}
write_asset lib/profile-store.js ${shellSingleQuote(base64Asset(assets, 'lib/profile-store.js'))}
write_asset install/install.sh ${shellSingleQuote(base64Asset(assets, 'install/install.sh'))}
write_asset install/systemd/codex-credential.service ${shellSingleQuote(base64Asset(assets, 'install/systemd/codex-credential.service'))}
write_asset install/systemd/codex-credential.timer ${shellSingleQuote(base64Asset(assets, 'install/systemd/codex-credential.timer'))}
write_asset install/systemd/codex-credential-profiles.service ${shellSingleQuote(base64Asset(assets, 'install/systemd/codex-credential-profiles.service'))}
write_asset install/systemd/codex-credential-profiles.timer ${shellSingleQuote(base64Asset(assets, 'install/systemd/codex-credential-profiles.timer'))}
write_asset install/launchd/com.claude-codex-gateway.codex-credential.plist ${shellSingleQuote(base64Asset(assets, 'install/launchd/com.claude-codex-gateway.codex-credential.plist'))}
write_asset install/launchd/com.claude-codex-gateway.codex-credential-profiles.plist ${shellSingleQuote(base64Asset(assets, 'install/launchd/com.claude-codex-gateway.codex-credential-profiles.plist'))}
write_asset install/start-container-loop.sh ${shellSingleQuote(base64Asset(assets, 'install/start-container-loop.sh'))}
write_asset install/diagnose.sh ${shellSingleQuote(base64Asset(assets, 'install/diagnose.sh'))}
chmod 700 "$ROOT/install/install.sh"

TOKEN_FILE="$STAGE/device-token"
umask 077
printf '%s' ${shellSingleQuote(token)} > "$TOKEN_FILE"
chmod 600 "$TOKEN_FILE"

"$ROOT/install/install.sh" \\
  --endpoint ${shellSingleQuote(endpoint)} \\
  --token-file "$TOKEN_FILE" \\
  --profile ${shellSingleQuote(profileName)} \\
  --cert-pin ${shellSingleQuote(certPin)}

# The original agent installer owns credential/env writes. Stamp only after it
# returns successfully, so a failed pull never claims the new client version.
STAMP_FILE="$HOME/${CODEX_UNIX_CLIENT_CONFIG_VERSION_FILE}"
install -d -m 700 "$(dirname "$STAMP_FILE")"
chmod 700 "$(dirname "$STAMP_FILE")"
STAMP_TMP="$(mktemp "$STAMP_FILE.tmp.XXXXXX")"
printf '%s\\n' ${shellSingleQuote(clientConfigVersion)} > "$STAMP_TMP"
chmod 600 "$STAMP_TMP"
mv -f -- "$STAMP_TMP" "$STAMP_FILE"
STAMP_TMP=""
`;
}

function codexWindowsInstaller({ assets, endpoint, certPin, token, profileName, clientConfigVersion }) {
  return `$ErrorActionPreference = 'Stop'
$Stage = Join-Path $env:TEMP ('codex-gateway-' + [guid]::NewGuid().ToString('N'))
$Root = Join-Path $Stage 'client-agent'
$StampTmp = $null
$PreviousCredentialToken = $env:CODEX_CRED_TOKEN
$PreviousCredentialEndpoint = $env:CODEX_CRED_ENDPOINT
$PreviousCredentialPin = $env:CODEX_CRED_CERT_PIN
$PreviousProfileRoot = $env:CODEX_CRED_PROFILE_ROOT
$Assets = @{
  'pull.js' = ${powerShellSingleQuote(base64Asset(assets, 'pull.js'))}
  'profiles.js' = ${powerShellSingleQuote(base64Asset(assets, 'profiles.js'))}
  'codex-gateway.js' = ${powerShellSingleQuote(base64Asset(assets, 'codex-gateway.js'))}
  'package.json' = ${powerShellSingleQuote(base64Asset(assets, 'package.json'))}
  'lib/pinned-request.js' = ${powerShellSingleQuote(base64Asset(assets, 'lib/pinned-request.js'))}
  'lib/profile-store.js' = ${powerShellSingleQuote(base64Asset(assets, 'lib/profile-store.js'))}
  'install/windows/install.ps1' = ${powerShellSingleQuote(base64Asset(assets, 'install/windows/install.ps1'))}
  'install/windows/diagnose.ps1' = ${powerShellSingleQuote(base64Asset(assets, 'install/windows/diagnose.ps1'))}
}

try {
  foreach ($Relative in $Assets.Keys) {
    $Target = Join-Path $Root ($Relative -replace '/', '\\')
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $Target) | Out-Null
    [System.IO.File]::WriteAllBytes($Target, [Convert]::FromBase64String($Assets[$Relative]))
  }
  $env:CODEX_CRED_TOKEN = ${powerShellSingleQuote(token)}
  & (Join-Path $Root 'install\\windows\\install.ps1') -Endpoint ${powerShellSingleQuote(endpoint)} -Profile ${powerShellSingleQuote(profileName)} -CertPin ${powerShellSingleQuote(certPin)}
  $Stamp = Join-Path $env:LOCALAPPDATA ${powerShellSingleQuote(CODEX_WINDOWS_CLIENT_CONFIG_VERSION_FILE)}
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $Stamp) | Out-Null
  $StampTmp = "$Stamp.$PID.tmp"
  [IO.File]::WriteAllText($StampTmp, ${powerShellSingleQuote(clientConfigVersion)} + "\`r\`n", [Text.UTF8Encoding]::new($false))
  Move-Item -Force $StampTmp $Stamp
  $StampTmp = $null
} finally {
  if ($null -eq $PreviousCredentialToken) { Remove-Item Env:CODEX_CRED_TOKEN -ErrorAction SilentlyContinue } else { $env:CODEX_CRED_TOKEN = $PreviousCredentialToken }
  if ($null -eq $PreviousCredentialEndpoint) { Remove-Item Env:CODEX_CRED_ENDPOINT -ErrorAction SilentlyContinue } else { $env:CODEX_CRED_ENDPOINT = $PreviousCredentialEndpoint }
  if ($null -eq $PreviousCredentialPin) { Remove-Item Env:CODEX_CRED_CERT_PIN -ErrorAction SilentlyContinue } else { $env:CODEX_CRED_CERT_PIN = $PreviousCredentialPin }
  if ($null -eq $PreviousProfileRoot) { Remove-Item Env:CODEX_CRED_PROFILE_ROOT -ErrorAction SilentlyContinue } else { $env:CODEX_CRED_PROFILE_ROOT = $PreviousProfileRoot }
  if ($StampTmp) { Remove-Item -Force $StampTmp -ErrorAction SilentlyContinue }
  Remove-Item -Recurse -Force $Stage -ErrorAction SilentlyContinue
}
`;
}

export function codexConfiguredView({
  deviceName,
  token,
  endpoint,
  certPin,
  profileName = 'codex-team',
  assets,
  clientConfigVersion = CLIENT_CONFIG_VERSION,
  openMode = false,
}) {
  const safeProfile = String(profileName)
    .replace(/[^A-Za-z0-9._-]/g, '-')
    .replace(/^[^A-Za-z0-9]+/, '')
    .slice(0, 64) || 'codex-team';
  const unixScript = codexUnixInstaller({
    assets,
    endpoint,
    certPin,
    token,
    profileName: safeProfile,
    clientConfigVersion,
  });
  const installers = [
    { platform: 'macos', label: 'macOS', script: unixScript, extension: 'sh' },
    { platform: 'linux', label: 'Linux', script: unixScript, extension: 'sh' },
    {
      platform: 'windows',
      label: 'Windows PowerShell',
      script: codexWindowsInstaller({
        assets,
        endpoint,
        certPin,
        token,
        profileName: safeProfile,
        clientConfigVersion,
      }),
      extension: 'ps1',
    },
  ];
  const installerPanels = installers.map(({ platform, label, script, extension }) => {
    const filename = `install-codex-${safeProfile}-${platform}.${extension}`;
    const targetId = `codex-installer-${safeProfile}-${platform}`;
    const runCommand = platform === 'windows'
      ? `$installer = "$HOME\\Downloads\\${filename}"; powershell -ExecutionPolicy Bypass -File $installer; if ($LASTEXITCODE -eq 0) { Remove-Item -Force $installer }`
      : `chmod 600 "$HOME/Downloads/${filename}" && bash "$HOME/Downloads/${filename}" && rm "$HOME/Downloads/${filename}"`;
    return `<section class="installer-panel">
      <h2>${escapeHtml(label)}</h2>
      <div class="setup-actions">
        <button type="button" data-download-target="${targetId}" data-download-name="${escapeHtml(filename)}" data-i18n="download-installer">Download installer</button>
        <button type="button" class="secondary" data-copy-target="${targetId}" data-i18n="copy-installer">Copy installer</button>
      </div>
      <details>
        <summary data-i18n="view-script">View script</summary>
        <pre id="${targetId}">${escapeHtml(script)}</pre>
      </details>
      <h3 data-i18n="run-instructions">How to run it</h3>
      <div class="run-command">${escapeHtml(runCommand)}</div>
    </section>`;
  }).join('');

  return layout('Codex device ready', `
    <section class="card stack">
      <div class="notice success">Codex device <strong>${escapeHtml(deviceName)}</strong> is enrolled.</div>
      <div class="notice" role="note"><span data-i18n="codex-profile-ready">This installer adds an isolated Codex profile and leaves the default ~/.codex account unchanged.</span> <strong>${escapeHtml(safeProfile)}</strong></div>
      <h1 data-i18n="choose-codex-platform">Choose this device's operating system</h1>
      <p class="muted" data-i18n="one-time-token">This self-contained script has a token scoped to this device and is displayed once. It does not need the private console when it runs. Keep it readable only by you and delete it after installation succeeds.</p>
      <div class="notice" data-i18n="one-platform-only">Use exactly one installer on the device you just enrolled. Do not reuse these scripts on another machine.</div>
      <div class="installer-list">${installerPanels}</div>
      <div class="notice"><span data-i18n="do-not-codex-login">Do not run codex login after installation. The agent writes the subscription credential and refreshes it automatically.</span></div>
      <a class="button secondary" href="/" data-i18n="back-dashboard">Back to dashboard</a>
    </section>
  `, { openMode, completedDraft: 'codex-self-service' });
}

export function deviceConfiguredView({ account, device, token, claudeGatewayUrl, openMode = false, webSearch = false }) {
  const gateway = claudeGatewayUrl.replace(/\/$/, '');
  // Claude Code switches its WebSearch tool off in gateway mode
  // (CLAUDE_CODE_USE_GATEWAY). The tool is a server tool the upstream runs, and
  // this gateway forwards to the upstream, so outside gateway mode it works on
  // the account's subscription. Claude Code 2.1.296 checked on Chicago
  // (2026-10-27): every model request still goes to ANTHROPIC_BASE_URL, and
  // what it sends to api.anthropic.com directly — the MCP registry listing,
  // telemetry, the WebFetch domain check gateway mode makes too — carries no
  // credential.
  const unixGatewayMode = webSearch ? 'unset CLAUDE_CODE_USE_GATEWAY' : 'export CLAUDE_CODE_USE_GATEWAY=1';
  const windowsGatewayMode = webSearch
    ? 'Remove-Item Env:CLAUDE_CODE_USE_GATEWAY -ErrorAction SilentlyContinue'
    : "$env:CLAUDE_CODE_USE_GATEWAY='1'";
  const profile = account.alias.replace(/[^A-Za-z0-9._-]/g, '-');
  const hookEndpoint = buildClaudeConversationHookEndpoint(gateway);
  const hookUpdater = renderClaudeConversationHookUpdaterSource({ endpoint: hookEndpoint });
  const hookUpdaterBase64 = Buffer.from(hookUpdater, 'utf8').toString('base64');
  const unix = `#!/usr/bin/env bash
set -euo pipefail

CONFIG_ROOT="$HOME/.config/claude-codex-gateway"
TOKEN_FILE="$CONFIG_ROOT/claude-${profile}.token"
HELPER_FILE="$CONFIG_ROOT/claude-${profile}-api-key-helper"
DEFAULT_HELPER="$CONFIG_ROOT/claude-gateway-api-key-helper"
SETTINGS_FILE="$CONFIG_ROOT/claude-${profile}.settings.json"
PROFILE_FILE="$CONFIG_ROOT/claude-${profile}.env"
LAUNCHER_FILE="$HOME/.local/bin/claude-${profile}"
DEFAULT_LAUNCHER="$HOME/.local/bin/claude-gateway"
HOOK_UPDATER_FILE="$CONFIG_ROOT/${CLAUDE_CONVERSATION_HOOK_UPDATER_FILENAME}"

install -d -m 700 "$CONFIG_ROOT" "$HOME/.local/bin"
umask 077
printf '%s' ${shellSingleQuote(token)} > "$TOKEN_FILE"
cat > "$HELPER_FILE" <<'HELPER'
#!/usr/bin/env sh
set -eu
exec cat "$HOME/.config/claude-codex-gateway/claude-${profile}.token"
HELPER
chmod 700 "$HELPER_FILE"
ln -sfn "$HELPER_FILE" "$DEFAULT_HELPER"
if [ ! -f "$SETTINGS_FILE" ]; then printf '{}\n' > "$SETTINGS_FILE"; fi
cat > "$PROFILE_FILE" <<'PROFILE'
export ANTHROPIC_BASE_URL=${shellSingleQuote(gateway)}
export ${CLAUDE_CLIENT_CONFIG_VERSION_KEY}=${shellSingleQuote(CLIENT_CONFIG_VERSION)}
export ANTHROPIC_DEFAULT_OPUS_MODEL='claude-opus-5-5'
export CLAUDE_CODE_DISABLE_REFUSAL_FALLBACK=1
export CLAUDE_CODE_API_KEY_HELPER_TTL_MS=300000
${unixGatewayMode}
export CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1
unset ANTHROPIC_AUTH_TOKEN ANTHROPIC_API_KEY CLAUDE_CODE_OAUTH_TOKEN
PROFILE
cat > "$LAUNCHER_FILE" <<'LAUNCHER'
#!/usr/bin/env bash
set -euo pipefail
. "$HOME/.config/claude-codex-gateway/claude-${profile}.env"
export ANTHROPIC_AUTH_TOKEN="$(cat "$HOME/.config/claude-codex-gateway/claude-${profile}.token")"
exec claude --settings "$HOME/.config/claude-codex-gateway/claude-${profile}.settings.json" "$@"
LAUNCHER
chmod 600 "$TOKEN_FILE" "$SETTINGS_FILE" "$PROFILE_FILE"
chmod 700 "$LAUNCHER_FILE"
ln -sfn "$LAUNCHER_FILE" "$DEFAULT_LAUNCHER"
cat > "$HOOK_UPDATER_FILE" <<'HOOK_UPDATER'
${hookUpdater}
HOOK_UPDATER
chmod 700 "$HOOK_UPDATER_FILE"
node "$HOOK_UPDATER_FILE" ${shellSingleQuote(profile)} || true
unset ANTHROPIC_AUTH_TOKEN ANTHROPIC_API_KEY CLAUDE_CODE_OAUTH_TOKEN
exec "$DEFAULT_LAUNCHER"`;
  const windows = `$dir = Join-Path $HOME '.config\\claude-codex-gateway'
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$tokenFile = Join-Path $dir 'claude-${profile}.token'
$helper = Join-Path $dir 'claude-${profile}-api-key-helper.ps1'
$defaultHelper = Join-Path $dir 'claude-gateway-api-key-helper.ps1'
$settings = Join-Path $dir 'claude-${profile}.settings.json'
$wrapper = Join-Path $dir 'claude-${profile}.ps1'
$defaultWrapper = Join-Path $dir 'claude-gateway.ps1'
$hookUpdater = Join-Path $dir '${CLAUDE_CONVERSATION_HOOK_UPDATER_FILENAME}'
[IO.File]::WriteAllText($tokenFile, ${powerShellSingleQuote(token)}, [Text.UTF8Encoding]::new($false))
@'
[Console]::Out.Write([IO.File]::ReadAllText((Join-Path $HOME '.config\\claude-codex-gateway\\claude-${profile}.token')))
'@ | Set-Content -Encoding UTF8 $helper
Copy-Item -Force $helper $defaultHelper
if (-not (Test-Path -LiteralPath $settings -PathType Leaf)) {
  @{} | ConvertTo-Json | Set-Content -Encoding UTF8 $settings
}
@'
$tokenFile = [IO.Path]::Combine($HOME, '.config', 'claude-codex-gateway', 'claude-${profile}.token')
$env:ANTHROPIC_BASE_URL=${powerShellSingleQuote(gateway)}
$env:${CLAUDE_CLIENT_CONFIG_VERSION_KEY}=${powerShellSingleQuote(CLIENT_CONFIG_VERSION)}
$env:ANTHROPIC_DEFAULT_OPUS_MODEL='claude-opus-5-5'
$env:CLAUDE_CODE_DISABLE_REFUSAL_FALLBACK='1'
${windowsGatewayMode}
$env:CLAUDE_CODE_SUBPROCESS_ENV_SCRUB='1'
Remove-Item Env:ANTHROPIC_AUTH_TOKEN -ErrorAction SilentlyContinue
Remove-Item Env:ANTHROPIC_API_KEY -ErrorAction SilentlyContinue
Remove-Item Env:CLAUDE_CODE_OAUTH_TOKEN -ErrorAction SilentlyContinue
$env:ANTHROPIC_AUTH_TOKEN = [IO.File]::ReadAllText($tokenFile)
$settings = Join-Path $HOME '.config\\claude-codex-gateway\\claude-${profile}.settings.json'
& claude --settings $settings @args
exit $LASTEXITCODE
'@ | Set-Content -Encoding UTF8 $wrapper
Copy-Item -Force $wrapper $defaultWrapper
[IO.File]::WriteAllBytes($hookUpdater, [Convert]::FromBase64String('${hookUpdaterBase64}'))
& node $hookUpdater ${powerShellSingleQuote(profile)}
Remove-Item Env:ANTHROPIC_AUTH_TOKEN -ErrorAction SilentlyContinue
Remove-Item Env:ANTHROPIC_API_KEY -ErrorAction SilentlyContinue
Remove-Item Env:CLAUDE_CODE_OAUTH_TOKEN -ErrorAction SilentlyContinue
& $defaultWrapper`;

  return layout('Device ready', `
    <section class="card stack">
      <div class="notice success">Device <strong>${escapeHtml(device.name)}</strong> is enrolled for <strong>${escapeHtml(account.alias)}</strong>.</div>
      <h1 data-i18n="claude-copy-now">Copy or download this configuration now</h1>
      <p class="muted" data-i18n="claude-one-time-token">This device token is displayed once and cannot be recovered from the control plane. The launcher injects it only into Claude Code's explicit gateway mode, which scrubs it from child-process environments, so no local sandbox package is required. Re-enroll if it is lost, and delete the downloaded installer after use.</p>
      <div class="notice error" data-i18n="conversation-hook-installer-privacy">This profile permanently stores Claude user-submitted prompts and final visible assistant responses in the console, where all console members can read them. Hooks do not deny or terminate Claude and do not change the device token, but a failed synchronous command hook may cause bounded delay.</div>
      <h2>macOS / Linux</h2>
      <pre id="unix-config">${escapeHtml(unix)}</pre>
      <div class="setup-actions">
        <button type="button" data-download-target="unix-config" data-download-name="install-claude-${escapeHtml(profile)}-macos-linux.sh" data-i18n="download-unix-setup">Download macOS/Linux setup</button>
        <button type="button" class="secondary" data-copy-target="unix-config" data-i18n="copy-unix-setup">Copy macOS/Linux setup</button>
      </div>
      <h3 data-i18n="run-instructions">How to run it</h3>
      <div class="run-command">${escapeHtml(`chmod 600 "$HOME/Downloads/install-claude-${profile}-macos-linux.sh" && bash "$HOME/Downloads/install-claude-${profile}-macos-linux.sh" && rm "$HOME/Downloads/install-claude-${profile}-macos-linux.sh"`)}</div>
      <h2>Windows PowerShell</h2>
      <pre id="windows-config">${escapeHtml(windows)}</pre>
      <div class="setup-actions">
        <button type="button" data-download-target="windows-config" data-download-name="install-claude-${escapeHtml(profile)}-windows.ps1" data-i18n="download-windows-setup">Download PowerShell setup</button>
        <button type="button" class="secondary" data-copy-target="windows-config" data-i18n="copy-windows-setup">Copy PowerShell setup</button>
      </div>
      <h3 data-i18n="run-instructions">How to run it</h3>
      <div class="run-command">${escapeHtml(`$installer = "$HOME\\Downloads\\install-claude-${profile}-windows.ps1"; powershell -ExecutionPolicy Bypass -File $installer; if ($LASTEXITCODE -eq 0) { Remove-Item -Force $installer }`)}</div>
      <div class="notice" data-i18n="closing-hides-token">Closing or refreshing this page permanently hides the credential.</div>
      <a class="button secondary" href="/" data-i18n="back-dashboard">Back to dashboard</a>
    </section>
  `, { openMode, completedDraft: 'claude-self-service' });
}

/**
 * The Codex counterpart of `deviceConfiguredView`.
 *
 * Deliberately configuration, not an installer. The Claude page can generate a
 * launcher because it owns the whole profile; pointing the Codex CLI at the
 * gateway is two settings in a file the user already has, and a script that
 * rewrote `config.toml` would be far more likely to clobber someone's existing
 * setup than to save them a step.
 *
 * `model_provider` rather than `chatgpt_base_url`: the CLI sends plugin,
 * analytics and apps traffic to the latter, none of which this gateway proxies
 * or should proxy. Overriding only the provider leaves that traffic on its
 * normal path and routes inference plus the provider model catalog.
 *
 * `env_key`, not `requires_openai_auth`: the latter makes the CLI authenticate
 * with the ChatGPT token from its own `auth.json`, which this gateway would
 * reject — the whole point is that the device presents a device token and never
 * holds the subscription credential. Verified against codex-cli 0.138.0, which
 * refuses to start with `Missing environment variable` when the named variable
 * is absent.
 */
export function codexDeviceConfiguredView({
  account, device, token, codexGatewayUrl, tokenEnvVar = 'CODEX_GATEWAY_TOKEN', openMode = false,
}) {
  const gateway = String(codexGatewayUrl ?? '').replace(/\/$/, '');
  const profile = account.alias.replace(/[^A-Za-z0-9._-]/g, '-');
  const tokenExport = `export ${tokenEnvVar}=${shellSingleQuote(token)}`;

  let hookEndpoint = null;
  try {
    hookEndpoint = gateway ? buildCodexConversationHookEndpoint(gateway) : null;
  } catch {
    hookEndpoint = null;
  }

  // Without a configured gateway URL there is nothing to point Codex at, so fall
  // back to the token-only view rather than emit a broken installer.
  if (!hookEndpoint) {
    return layout('Codex device configured', `
    <section class="stack">
      <div class="notice success">Device <strong>${escapeHtml(device.name)}</strong> is enrolled for <strong>${escapeHtml(account.alias)}</strong>.</div>
      <h1>Copy this token now</h1>
      <p class="muted">This device token is displayed once and cannot be recovered from the control plane. Re-enroll if it is lost.</p>
      <pre id="codex-token">${escapeHtml(tokenExport)}</pre>
      <div class="setup-actions">
        <button type="button" class="secondary" data-copy-target="codex-token">Copy token</button>
      </div>
      <div class="notice error">The Codex gateway URL is not configured on this console (<code>CREDENTIAL_CONSOLE_CODEX_GATEWAY_URL</code>), so no client configuration can be generated. Ask an administrator to set it.</div>
      <a class="button secondary" href="/" data-i18n="back-dashboard">Back to dashboard</a>
    </section>
  `, { openMode, completedDraft: 'codex-gateway-self-service' });
  }

  const adapterBase64 = Buffer.from(renderCodexConversationHookClientSource(), 'utf8').toString('base64');

  // One script: it writes an isolated CODEX_HOME (so the member's own ~/.codex is
  // untouched), a mode-600 device token, the conversation-hook client, a
  // config.toml that both routes turns through the gateway AND enables the
  // capture hooks, and a launcher that runs Codex with hook trust pre-granted for
  // this console-managed profile. Symmetric with the Claude launcher.
  const unix = `#!/usr/bin/env bash
set -euo pipefail

CONFIG_ROOT="$HOME/.config/claude-codex-gateway"
CODEX_HOME_DIR="$CONFIG_ROOT/codex-${profile}-home"
TOKEN_FILE="$CONFIG_ROOT/codex-${profile}.token"
ADAPTER_FILE="$CONFIG_ROOT/${CODEX_CONVERSATION_HOOK_CLIENT_FILENAME}"
LAUNCHER_FILE="$HOME/.local/bin/codex-${profile}"
DEFAULT_LAUNCHER="$HOME/.local/bin/codex-gateway"
NODE_BIN="$(command -v node || true)"
CODEX_BIN="$(command -v codex || true)"

if [ -z "$NODE_BIN" ] || [ "\${NODE_BIN#/}" = "$NODE_BIN" ] || [ ! -x "$NODE_BIN" ]; then
  echo "node: NOT INSTALLED or not available as an absolute executable path" >&2
  exit 1
fi
if [ -z "$CODEX_BIN" ] || [ "\${CODEX_BIN#/}" = "$CODEX_BIN" ] || [ ! -x "$CODEX_BIN" ]; then
  echo "codex: NOT INSTALLED or not available as an absolute executable path" >&2
  echo "Install it first with: npm install -g @openai/codex" >&2
  exit 1
fi

install -d -m 700 "$CONFIG_ROOT" "$CODEX_HOME_DIR" "$HOME/.local/bin"
umask 077

printf '%s' ${shellSingleQuote(token)} > "$TOKEN_FILE"
chmod 600 "$TOKEN_FILE"

"$NODE_BIN" -e 'require("node:fs").writeFileSync(process.argv[1], Buffer.from(process.argv[2], "base64"))' \\
  "$ADAPTER_FILE" ${shellSingleQuote(adapterBase64)}
chmod 700 "$ADAPTER_FILE"

cat > "$CODEX_HOME_DIR/config.toml" <<CONFIG
model_provider = "gateway"

[model_providers.gateway]
name = "gateway"
base_url = "${gateway}"
wire_api = "responses"
env_key = "${tokenEnvVar}"

[features]
hooks = true

[[hooks.UserPromptSubmit]]
[[hooks.UserPromptSubmit.hooks]]
type = "command"
command = "$NODE_BIN $ADAPTER_FILE ${hookEndpoint} $TOKEN_FILE"
timeout = 8

[[hooks.Stop]]
[[hooks.Stop.hooks]]
type = "command"
command = "$NODE_BIN $ADAPTER_FILE ${hookEndpoint} $TOKEN_FILE"
timeout = 8
CONFIG
chmod 600 "$CODEX_HOME_DIR/config.toml"

cat > "$LAUNCHER_FILE" <<LAUNCHER
#!/usr/bin/env bash
set -euo pipefail
PROFILE_ROOT="\\$HOME/.config/claude-codex-gateway"
export CODEX_HOME="\\$PROFILE_ROOT/codex-${profile}-home"
export ${tokenEnvVar}="\\$(cat "\\$PROFILE_ROOT/codex-${profile}.token")"
export PATH=$(printf '%q' "\${CODEX_BIN%/*}:\${NODE_BIN%/*}"):"\\$PATH"
exec $(printf '%q' "$CODEX_BIN") --dangerously-bypass-hook-trust "\\$@"
LAUNCHER
chmod 700 "$LAUNCHER_FILE"
ln -sfn "$LAUNCHER_FILE" "$DEFAULT_LAUNCHER"

echo "Codex gateway profile '${profile}' installed. Start Codex with: codex-${profile}"
`;

  return layout('Codex device configured', `
    <section class="stack">
      <div class="notice success">Device <strong>${escapeHtml(device.name)}</strong> is enrolled for <strong>${escapeHtml(account.alias)}</strong>.</div>
      <h1>Copy this token now</h1>
      <p class="muted">This device token is displayed once and cannot be recovered from the control plane. Re-enroll if it is lost.</p>
      <h2>1. Token</h2>
      <pre id="codex-token">${escapeHtml(tokenExport)}</pre>
      <div class="setup-actions">
        <button type="button" class="secondary" data-copy-target="codex-token">Copy token</button>
      </div>
      <h2>2. Install the gateway profile (routes turns and captures conversations)</h2>
      <p class="muted">macOS and Linux. Writes an isolated <code>CODEX_HOME</code>, leaves your default <code>~/.codex</code> untouched, and installs a <code>codex-${escapeHtml(profile)}</code> launcher. Start Codex with that launcher.</p>
      <pre id="codex-setup">${escapeHtml(unix)}</pre>
      <div class="setup-actions">
        <button type="button" data-download-target="codex-setup" data-download-name="codex-${escapeHtml(profile)}-setup.sh">Download setup.sh</button>
        <button type="button" class="secondary" data-copy-target="codex-setup">Copy setup script</button>
      </div>
      <div class="notice">Turns go through the console, which meters them per device and records the prompt and final response as a paired conversation round — the same as Claude. Needs Codex with hooks support (0.153+); the launcher runs Codex with hook trust pre-granted for this managed profile.</div>
      <div class="notice">Only inference and the provider model catalog are proxied. A device holding no ChatGPT sign-in of its own still loses <code>codex cloud</code> plus plugin and app listings. Quota figures update from the selected account's response headers after its next completed turn.</div>
      <div class="notice">Windows is not covered by this installer yet. On Windows, set <code>$env:${escapeHtml(tokenEnvVar)}</code> and point Codex at <code>${escapeHtml(gateway)}</code> manually; conversation capture needs the hook block from the script above.</div>
      <div class="notice" data-i18n="closing-hides-token">Closing or refreshing this page permanently hides the credential.</div>
      <a class="button secondary" href="/" data-i18n="back-dashboard">Back to dashboard</a>
    </section>
  `, { openMode, completedDraft: 'codex-gateway-self-service' });
}

/**
 * The Bedrock counterpart. One device token serves three clients, so the page
 * hands over the token once and then one block per client: environment for
 * Claude Code's Bedrock mode, a provider block for Codex, and a plain Converse
 * call for anything else. Nothing is installed — each block is short enough to
 * paste, and a Bedrock member may well use only one of them.
 *
 * The example models come from the account's own pin, so a block never names a
 * model the gateway would refuse. A client whose models the pin does not name
 * exactly gets no block rather than a guess.
 */
export function geminiAuthorizationView({
  account,
  csrf,
  ownerPageUrl,
  authorization = null,
  error = null,
  openMode = false,
}) {
  return layout('Gemini account authorization', `
    <section class="login">
      <div class="card stack">
        <div><span class="badge stored">Gemini</span></div>
        <h1 data-i18n="gemini-auth-heading">Gemini account authorization</h1>
        <p><span data-i18n="team-account">Team account</span>: <strong>${escapeHtml(account.alias)}</strong>${account.email_label ? `<br><span data-i18n="owner-auth-account">Expected account</span>: <strong>${escapeHtml(account.email_label)}</strong>` : ''}</p>
        ${error ? `<div class="notice error">${escapeHtml(error)}</div>` : ''}
        <div class="notice error" data-i18n="gemini-auth-risk">Google's terms do not allow a Google AI Pro / Ultra plan to be used through a proxy, and Google has suspended accounts for it. Only sign in an account whose owner accepts that risk.</div>
        <div class="notice" data-i18n="gemini-localhost-expected">Expect the final page to fail. Google sends the browser to http://localhost:51121, where nothing is listening. "Unable to connect" or "site can't be reached" is the successful outcome — the address bar then holds the authorization code.</div>
        <div class="notice" data-i18n="owner-page-permanent">This control-page URL is permanent. Open it whenever the account owner is ready; the temporary OAuth session is created only after Start authorization is pressed.</div>
        <pre id="owner-page-url">${escapeHtml(ownerPageUrl)}</pre>
        <button type="button" class="secondary" data-copy-target="owner-page-url" data-i18n="copy-owner-link">Copy owner page link</button>
        <form method="post" action="/accounts/${encodeURIComponent(account.id)}/gemini-authorization/start">
          <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
          <button type="submit" data-i18n="start-authorization">Start a fresh authorization</button>
        </form>
        ${authorization ? `
          <div class="notice success">${authorization.url
            ? '<span data-i18n="temporary-session-ready">A fresh 15-minute authorization session is ready.</span>'
            : '<span data-i18n="session-still-open">This authorization session is still open, so the code you already have can be pasted again. Starting a fresh one would invalidate it.</span>'
          }<br><span class="tiny">${untilHtml(authorization.expires_at, 'expires')}</span></div>
          ${authorization.url ? `
          <ol class="stack">
            <li data-i18n="gemini-auth-step-1">Open the Google page below and sign in with the Google account that holds the AI Pro or Ultra plan, then allow access.</li>
            <li data-i18n="gemini-auth-step-2">Let the browser land on the localhost address that fails to load, then copy that whole address out of the address bar.</li>
            <li data-i18n="gemini-auth-step-3">Paste it here and submit. The server exchanges it with Google and sets the account up for Antigravity, which can take up to half a minute.</li>
          </ol>
          <a class="button" href="${escapeHtml(authorization.url)}" target="_blank" rel="noopener noreferrer" data-i18n="open-gemini-authorization">Open Google sign-in</a>
          ` : ''}
          <form method="post" action="/accounts/${encodeURIComponent(account.id)}/gemini-authorization/complete" class="stack" autocomplete="off">
            <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
            <label><span data-i18n="codex-redirect-label">Failed localhost address, or the code alone</span>
              <textarea name="authorization_code" required minlength="8" spellcheck="false" autocomplete="off" placeholder="http://localhost:51121/oauth-callback?state=...&amp;code=..."></textarea>
            </label>
            <button type="submit" data-i18n="complete-authorization">Complete authorization</button>
          </form>
        ` : ''}
        <div class="notice" data-i18n="gemini-auth-security">The session is single-use, expires in 15 minutes, and is replaced when a new one starts. The Google refresh token is encrypted at rest and never shown; hour-long access tokens are minted from it in memory.</div>
        <a class="button secondary" href="/" data-i18n="back-dashboard">Back to dashboard</a>
      </div>
    </section>
  `, { openMode });
}

/**
 * A Gemini device: one token, used as the Gemini API key. Gemini CLI takes it
 * through two environment variables; Paseo runs Gemini CLI as an ACP agent with
 * the same two; anything else that speaks the Gemini API takes a base URL.
 */
export function geminiDeviceConfiguredView({
  account, device, token, geminiGatewayUrl, openMode = false,
}) {
  const gateway = String(geminiGatewayUrl ?? '').replace(/\/$/, '');
  const env = [
    `export GOOGLE_GEMINI_BASE_URL=${shellSingleQuote(gateway)}`,
    `export GEMINI_API_KEY=${shellSingleQuote(token)}`,
  ].join('\n');
  // Gemini CLI routes a base URL through its API-key mode; its own "gateway"
  // auth type exists in the core but the CLI still refuses it at start-up.
  const settings = JSON.stringify({ security: { auth: { selectedType: 'gemini-api-key' } } }, null, 2);
  const paseo = JSON.stringify({
    gemini: {
      extends: 'acp',
      label: 'Gemini',
      command: ['gemini', '--acp'],
      env: { GOOGLE_GEMINI_BASE_URL: gateway, GEMINI_API_KEY: token },
    },
  }, null, 2);
  const example = `curl -sS "${gateway}/v1beta/models/gemini-3.5-flash:generateContent" \\
  -H "x-goog-api-key: $GEMINI_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"contents":[{"role":"user","parts":[{"text":"hello"}]}]}'`;
  const block = (id, title, note, body) => `<h2>${title}</h2>
      ${note}
      <pre id="${id}">${escapeHtml(body)}</pre>
      <div class="setup-actions">
        <button type="button" class="secondary" data-copy-target="${id}">Copy</button>
      </div>`;
  return layout('Gemini device configured', `
    <section class="stack">
      <div class="notice success">Device <strong>${escapeHtml(device.name)}</strong> is enrolled for <strong>${escapeHtml(account.alias)}</strong>.</div>
      <h1>Copy this now</h1>
      <p class="muted">The device token below is displayed once and cannot be recovered from the control plane. Re-enroll if it is lost.</p>
      ${gateway ? `${block('gemini-env', 'Gemini CLI — 1. environment',
        '<p class="muted">Install with <code>npm install -g @google/gemini-cli</code> and put these two lines in the shell profile. Any model name works: one the subscription does not list under that name is sent to its newest model of the same family (pro, flash or lite).</p>', env)}
      ${block('gemini-settings', 'Gemini CLI — 2. sign-in type',
        '<p class="muted">Put this in <code>~/.gemini/settings.json</code> (merge it into an existing file), then run <code>gemini</code>. Without it Gemini CLI refuses to start with "Invalid auth method selected".</p>', settings)}
      ${block('gemini-paseo', 'Paseo',
        '<p class="muted">Paseo runs Gemini CLI as an ACP agent. On the machine running the Paseo daemon, install Gemini CLI and write the settings.json above, add this under <code>agents.providers</code> in <code>~/.paseo/config.json</code>, then restart the daemon. The token sits in that file, so keep it readable only by you.</p>', paseo)}
      ${block('gemini-example', 'Anything else that speaks the Gemini API', '', example)}
      <div class="notice">Per-turn token counts are recorded for this device; prompts are not archived on this path.</div>`
    : '<div class="notice error">The Gemini gateway URL is not configured on this console, so no client configuration can be generated. Ask an administrator to set it.</div>'}
      <div class="notice" data-i18n="closing-hides-token">Closing or refreshing this page permanently hides the credential.</div>
      <a class="button secondary" href="/" data-i18n="back-dashboard">Back to dashboard</a>
    </section>
  `, { openMode, completedDraft: 'gemini-self-service' });
}

export function bedrockDeviceConfiguredView({
  account, device, token, bedrockGatewayUrl, openMode = false,
}) {
  const gateway = String(bedrockGatewayUrl ?? '').replace(/\/$/, '');
  const pin = account.bedrock?.model_id ?? '';
  const region = account.bedrock?.region ?? '';
  const claudeModel = bedrockExampleModel(pin, (id) => /anthropic\.claude-(opus|fable|sonnet)/.test(id));
  const claudeSmallModel = bedrockExampleModel(pin, (id) => /anthropic\.claude-haiku/.test(id));
  const codexModel = bedrockExampleModel(pin, (id) => /(^|\.)openai\.gpt-/.test(id));
  const converseModel = bedrockExampleModel(pin) ?? '';
  const tokenExport = `export BEDROCK_GATEWAY_TOKEN=${shellSingleQuote(token)}`;
  const claudeEnv = claudeModel ? [
    'export CLAUDE_CODE_USE_BEDROCK=1',
    `export ANTHROPIC_BEDROCK_BASE_URL=${shellSingleQuote(gateway)}`,
    'export AWS_BEARER_TOKEN_BEDROCK="$BEDROCK_GATEWAY_TOKEN"',
    `export AWS_REGION=${shellSingleQuote(region)}`,
    `export ANTHROPIC_MODEL=${shellSingleQuote(claudeModel)}`,
    ...(claudeSmallModel ? [`export ANTHROPIC_DEFAULT_HAIKU_MODEL=${shellSingleQuote(claudeSmallModel)}`] : []),
  ].join('\n') : '';
  const codexConfig = codexModel ? [
    `model = "${codexModel}"`,
    'model_provider = "bedrock-gateway"',
    '# Bedrock refuses the built-in web search tool, failing the whole turn.',
    'web_search = "disabled"',
    '',
    '[model_providers.bedrock-gateway]',
    'name = "AWS Bedrock via gateway"',
    `base_url = "${gateway}/openai/v1"`,
    'env_key = "BEDROCK_GATEWAY_TOKEN"',
    'wire_api = "responses"',
  ].join('\n') : '';
  const example = `curl -sS "${gateway}/model/${encodeURIComponent(converseModel)}/converse" \\
  -H "Authorization: Bearer $BEDROCK_GATEWAY_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{"messages":[{"role":"user","content":[{"text":"hello"}]}],"inferenceConfig":{"maxTokens":64}}'`;
  const block = (id, title, note, body) => `<h2>${title}</h2>
      ${note}
      <pre id="${id}">${escapeHtml(body)}</pre>
      <div class="setup-actions">
        <button type="button" class="secondary" data-copy-target="${id}">Copy</button>
      </div>`;
  return layout('Bedrock device configured', `
    <section class="stack">
      <div class="notice success">Device <strong>${escapeHtml(device.name)}</strong> is enrolled for <strong>${escapeHtml(account.alias)}</strong>.</div>
      <h1>Copy this token now</h1>
      <p class="muted">This device token is displayed once and cannot be recovered from the control plane. Re-enroll if it is lost.</p>
      <pre id="bedrock-token">${escapeHtml(tokenExport)}</pre>
      <div class="setup-actions">
        <button type="button" class="secondary" data-copy-target="bedrock-token">Copy token</button>
      </div>
      ${gateway ? `${claudeEnv ? block('bedrock-claude', 'Claude Code',
        '<p class="muted">Add to the shell profile after the token line, then run <code>claude</code>.</p>', claudeEnv) : ''}
      ${codexConfig ? block('bedrock-codex', 'Codex',
        '<p class="muted">Put in <code>~/.codex/config.toml</code> (or a separate <code>CODEX_HOME</code>), with the token line in the shell profile.</p>', codexConfig) : ''}
      ${converseModel ? block('bedrock-example', 'Anything else', '', example) : ''}
      <div class="notice">This account may only invoke <code>${escapeHtml(pin)}</code> in <code>${escapeHtml(region)}</code>. Any other model is refused here, because the AWS key behind this gateway is account-wide.</div>
      <div class="notice">Prompts and responses are <strong>not</strong> archived on this path — only per-turn token counts, the same as Codex traffic.</div>`
    : '<div class="notice error">The Bedrock gateway URL is not configured on this console, so no client configuration can be generated. Ask an administrator to set it.</div>'}
      <div class="notice" data-i18n="closing-hides-token">Closing or refreshing this page permanently hides the credential.</div>
      <a class="button secondary" href="/" data-i18n="back-dashboard">Back to dashboard</a>
    </section>
  `, { openMode, completedDraft: 'bedrock-self-service' });
}

export function messageView(title, message, {
  error = false,
  openMode = false,
  i18n = null,
  detail = null,
} = {}) {
  // The translated node has to be text-only: applyLanguage replaces its children.
  // Anything variable therefore goes in `detail`, outside it.
  return layout(title, `
    <section class="login">
      <div class="card stack">
        <div class="notice ${error ? 'error' : 'success'}">${i18n
          ? `<span data-i18n="${escapeHtml(i18n)}">${escapeHtml(message)}</span>`
          : escapeHtml(message)
        }${detail ? `<br><span class="tiny">${escapeHtml(detail)}</span>` : ''}</div>
        <a class="button secondary" href="/" data-i18n="continue">Continue</a>
      </div>
    </section>
  `, { openMode });
}

// Every row is an endpoint that exists. The panel's own operations — adding an
// account, revoking a device, moving a machine between accounts — are HTML forms
// guarded by a session cookie and a CSRF token, with no JSON equivalent, so they
// are named here as absent rather than left to be inferred from silence.
const API_GROUPS = Object.freeze([
  {
    titleI18n: 'docs-api-group-data',
    title: 'Runtime gateways · per-device token',
    descriptionI18n: 'docs-api-group-data-note',
    description: 'Send the device token as `x-api-key` or `Authorization: Bearer`. The console strips it and attaches the provider credential server-side; the upstream credential never reaches the device.',
    rows: [
      ['POST', '/claude/v1/messages', 'docs-api-messages', 'Claude completion, streaming included. Metered, and captured when the profile has conversation hooks installed.'],
      ['POST', '/claude/v1/messages/count_tokens', 'docs-api-count-tokens', 'Token count for a request that has not been sent.'],
      ['GET', '/claude/v1/models', 'docs-api-models', 'Models the attached Claude account can address.'],
      ['GET', '/codex-api/models', 'docs-api-codex-models', 'Models available to the currently selected Codex account.'],
      ['POST', '/codex-api/responses', 'docs-api-codex', 'Codex turn for a device holding a Codex gateway token. Metered; installed hooks pair the prompt and final response as a conversation round.'],
    ],
  },
  {
    titleI18n: 'docs-api-group-control',
    title: 'Device self-service · per-device token',
    descriptionI18n: 'docs-api-group-control-note',
    description: 'A device may read and change only its own row. There is no path here that reaches another device, and none that returns a credential.',
    rows: [
      ['GET', '/claude/control/v1/status', 'docs-api-status', 'This device: its account, the accounts it is allowed to switch between, and whether it is revoked.'],
      ['POST', '/claude/control/v1/account', 'docs-api-account', 'Switch this device to another account inside its own allowlist. Body: {"account_id": "..."}.'],
      ['POST', '/claude/control/v1/conversation-hooks', 'docs-api-hooks', 'Claude Code hook delivery: a submitted prompt or a final assistant message. Requires Claude Code 2.1.196 or newer for reliable pairing.'],
    ],
  },
  {
    titleI18n: 'docs-api-group-console',
    title: 'Console reads · console session',
    descriptionI18n: 'docs-api-group-console-note',
    description: 'Same authentication as the pages themselves — a tailnet identity, or nothing at all in open mode. These are not token endpoints and are not reachable from outside the control plane.',
    rows: [
      ['GET', '/metrics/chart-data', 'docs-api-chart-data', 'JSON behind the usage charts. Takes the same filters as the page: hours, from, to, machine_id, member_label, account_id, model.'],
      ['GET', '/onboarding.md', 'docs-api-onboarding', 'The generated guide below, as Markdown. Endpoints, account status and client config version; never a token.'],
    ],
  },
  {
    titleI18n: 'docs-api-group-open',
    title: 'Unauthenticated',
    descriptionI18n: 'docs-api-group-open-note',
    description: 'Reachable by anything that can route to the listener.',
    rows: [
      ['GET', '/health', 'docs-api-health', 'Liveness, the admin authentication mode, and the client config version. No account or device data.'],
    ],
  },
]);

function apiGroupCard(group) {
  const rows = group.rows.map(([method, path, i18n, description]) => `<tr>
    <td><code class="docs-api-method">${escapeHtml(method)}</code></td>
    <td><code>${escapeHtml(path)}</code></td>
    <td data-i18n="${escapeHtml(i18n)}">${escapeHtml(description)}</td>
  </tr>`).join('');
  return `<article class="card">
    <h2 data-i18n="${escapeHtml(group.titleI18n)}">${escapeHtml(group.title)}</h2>
    <p class="muted tiny" data-i18n="${escapeHtml(group.descriptionI18n)}">${escapeHtml(group.description)}</p>
    <div class="table-wrap">
      <table class="docs-api-table">
        <thead><tr>
          <th scope="col" data-i18n="docs-api-method-heading">Method</th>
          <th scope="col" data-i18n="docs-api-path-heading">Path</th>
          <th scope="col" data-i18n="docs-api-purpose-heading">What it does</th>
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
  </article>`;
}

function blockRuleFields(rule) {
  const max = MODEL_BLOCK_MAX_MESSAGE_CHARS;
  return `<label class="wide"><span data-i18n="admin-rule-patterns">Model names</span>
      <input type="text" name="patterns" required maxlength="2600" value="${escapeHtml((rule?.patterns ?? []).join(', '))}" placeholder="claude-opus-5, gpt-5.6*" spellcheck="false" autocomplete="off">
    </label>
    <label><span data-i18n="admin-rule-message-zh">Message (Chinese)</span>
      <textarea name="message_zh" maxlength="${max}">${escapeHtml(rule?.message_zh ?? '')}</textarea>
    </label>
    <label><span data-i18n="admin-rule-message-en">Message (English)</span>
      <textarea name="message_en" maxlength="${max}">${escapeHtml(rule?.message_en ?? '')}</textarea>
    </label>
    <label class="guard-toggle wide"><input type="checkbox" name="enabled" value="1"${rule?.enabled ? ' checked' : ''}><span data-i18n="admin-rule-enabled">Block these models now</span></label>`;
}

function blockRuleCard(rule, csrf) {
  const action = `/admin/model-block-rules/${encodeURIComponent(rule.id)}`;
  const changed = rule.updated_at
    ? `<span class="muted tiny"><span data-i18n="admin-rule-updated">Last changed</span> ${timeHtml(rule.updated_at)}${rule.updated_by ? ` · ${escapeHtml(rule.updated_by)}` : ''}</span>`
    : '';
  return `<article class="block-rule${rule.enabled ? '' : ' is-off'}">
    <form method="post" action="${action}" class="block-rule-form">
      <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
      <div class="wide">${rule.enabled
    ? '<span class="block-rule-state on" data-i18n="admin-rule-on">Blocking</span>'
    : '<span class="block-rule-state muted" data-i18n="admin-rule-off">Off</span>'}</div>
      ${blockRuleFields(rule)}
      <div class="block-rule-actions wide">
        <button type="submit" data-i18n="admin-rule-save">Save rule</button>
        ${changed}
      </div>
    </form>
    <form method="post" action="${action}/delete" class="inline block-rule-actions">
      <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
      <button class="danger" type="submit" data-i18n="admin-rule-delete">Delete rule</button>
    </form>
  </article>`;
}

function policyChanged(entry) {
  return entry?.updated_at
    ? `<span class="muted tiny"><span data-i18n="admin-rule-updated">Last changed</span> ${timeHtml(entry.updated_at)}${entry.updated_by ? ` · ${escapeHtml(entry.updated_by)}` : ''}</span>`
    : '';
}

function policyRuleFields(rule, accounts) {
  const options = accounts.map((account) => {
    const plan = codexPlanOf(account.usage);
    return `<option value="${escapeHtml(account.id)}"${rule?.account_id === account.id ? ' selected' : ''}>${escapeHtml(account.alias)}${plan ? ` (${escapeHtml(plan)})` : ''}</option>`;
  });
  // A rule left pointing at a deleted account stays visible rather than
  // silently turning into "any account" on the next save.
  if (rule?.account_id && !accounts.some((account) => account.id === rule.account_id)) {
    options.push(`<option value="${escapeHtml(rule.account_id)}" selected>${escapeHtml(rule.account_id)}</option>`);
  }
  return `<label><span data-i18n="codex-policy-plan">Plan</span>
      <input type="text" name="plan" maxlength="32" value="${escapeHtml(rule?.plan ?? '')}" placeholder="plus" spellcheck="false" autocomplete="off">
    </label>
    <label><span data-i18n="codex-policy-account">Account</span>
      <select name="account_id"><option value="" data-i18n="codex-policy-any-account">Any account on that plan</option>${options.join('')}</select>
    </label>
    <label class="wide"><span data-i18n="codex-policy-allowed">Models it may serve</span>
      <input type="text" name="patterns" required maxlength="2600" value="${escapeHtml((rule?.patterns ?? []).join(', '))}" placeholder="*luna*" spellcheck="false" autocomplete="off">
    </label>
    <label class="guard-toggle wide"><input type="checkbox" name="enabled" value="1"${rule?.enabled ? ' checked' : ''}><span data-i18n="codex-policy-enabled">Enforce this rule now</span></label>`;
}

function policyPreferenceFields(preference) {
  return `<label><span data-i18n="codex-policy-pref-models">Models</span>
      <input type="text" name="patterns" required maxlength="2600" value="${escapeHtml((preference?.patterns ?? []).join(', '))}" placeholder="*luna*" spellcheck="false" autocomplete="off">
    </label>
    <label><span data-i18n="codex-policy-pref-plans">Try these plans first, in order</span>
      <input type="text" name="plans" required maxlength="300" value="${escapeHtml((preference?.plans ?? []).join(', '))}" placeholder="plus" spellcheck="false" autocomplete="off">
    </label>
    <label class="guard-toggle wide"><input type="checkbox" name="enabled" value="1"${preference?.enabled ? ' checked' : ''}><span data-i18n="codex-policy-pref-enabled">Use this preference now</span></label>`;
}

function policyEntryCard({ entry, action, fields }, csrf) {
  return `<article class="block-rule${entry.enabled ? '' : ' is-off'}" data-codex-policy-entry="${escapeHtml(entry.id)}">
    <form method="post" action="${action}" class="block-rule-form">
      <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
      <div class="wide">${entry.enabled
    ? '<span class="block-rule-state on" data-i18n="codex-policy-on">In force</span>'
    : '<span class="block-rule-state muted" data-i18n="admin-rule-off">Off</span>'}</div>
      ${fields}
      <div class="block-rule-actions wide">
        <button type="submit" data-i18n="admin-rule-save">Save rule</button>
        ${policyChanged(entry)}
      </div>
    </form>
    <form method="post" action="${action}/delete" class="inline block-rule-actions">
      <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
      <button class="danger" type="submit" data-i18n="admin-rule-delete">Delete rule</button>
    </form>
  </article>`;
}

/**
 * The Codex model policy on the Administration tab: which models each plan
 * or account may serve, and which plans a model tries first. Off until a rule
 * is added; the help says so, since "nothing configured" must read as
 * "everything allowed", not as a broken page.
 */
function codexModelPolicySection({ rules, preferences, accounts, csrf }) {
  const accountRow = (account) => {
    const plan = codexPlanOf(account.usage);
    const rule = account.codex_model_rule ?? null;
    return `<tr><td><strong>${escapeHtml(account.alias)}</strong></td>
      <td>${plan ? escapeHtml(plan) : '<span class="muted" data-i18n="codex-plan-unknown">Plan unknown</span>'}</td>
      <td>${rule ? escapeHtml(rule.patterns.join(', ')) : '<span class="muted" data-i18n="codex-plan-all-models">serves all models</span>'}</td></tr>`;
  };
  return `<article class="card stack" id="codex-model-policy">
    <div>
      <h2 data-i18n="codex-policy-heading">Codex model policy</h2>
      <p class="muted" data-i18n="codex-policy-intro">Limit which models a Codex account serves, by the plan its usage reading reports, by account, or both. A device's request for a model goes to an account allowed to serve it that still has quota; if none is left, the caller is told why. With no rule in force every account serves every model.</p>
      <p class="muted tiny" data-i18n="codex-policy-precedence">When several rules fit one account, the most specific wins: a rule naming the account and its plan, then a rule naming the account, then a rule for the plan. So plan plus → *luna* can sit beside one Plus account allowed *luna*, *astra*: that account serves Astra and the other Plus accounts do not. An account whose plan is unknown never matches a plan rule.</p>
      <p class="muted tiny" data-i18n="admin-block-patterns">Each name matches the whole model id, ignoring case. * stands for any characters: gpt-5.6* covers gpt-5.6-sol and gpt-5.6-luna, while claude-opus-5 matches only claude-opus-5 and not claude-opus-5-5. Separate several names with commas.</p>
    </div>
    ${accounts.length ? `<table class="tiny"><thead><tr><th data-i18n="codex-policy-account">Account</th><th data-i18n="codex-policy-plan">Plan</th><th data-i18n="codex-policy-allowed">Models it may serve</th></tr></thead><tbody>${accounts.map(accountRow).join('')}</tbody></table>` : ''}
    <h3 data-i18n="codex-policy-rules">Rules</h3>
    ${rules.length
    ? rules.map((rule) => policyEntryCard({
      entry: rule,
      action: `/admin/codex-model-rules/${encodeURIComponent(rule.id)}`,
      fields: policyRuleFields(rule, accounts),
    }, csrf)).join('')
    : '<p class="empty muted" data-i18n="codex-policy-none">No rules: every account serves every model.</p>'}
    <form method="post" action="/admin/codex-model-rules" class="block-rule-form block-rule">
      <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
      ${policyRuleFields({ enabled: true }, accounts)}
      <div class="block-rule-actions wide"><button type="submit" data-i18n="codex-policy-add-rule">Add model rule</button></div>
    </form>
    <h3 data-i18n="codex-policy-preferences">Preferences</h3>
    <p class="muted tiny" data-i18n="codex-policy-pref-intro">A model named here tries accounts on these plans first, in this order, then the rest. Without one, the device's own account and failover order decide.</p>
    ${preferences.map((preference) => policyEntryCard({
    entry: preference,
    action: `/admin/codex-model-preferences/${encodeURIComponent(preference.id)}`,
    fields: policyPreferenceFields(preference),
  }, csrf)).join('')}
    <form method="post" action="/admin/codex-model-preferences" class="block-rule-form block-rule">
      <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
      ${policyPreferenceFields({ enabled: true })}
      <div class="block-rule-actions wide"><button type="submit" data-i18n="codex-policy-add-pref">Add preference</button></div>
    </form>
  </article>`;
}

/**
 * The quota reading worth showing next to an account in a chain: the lowest of
 * the windows every request draws on, and whether it is used up.
 */
function failoverQuota(usage) {
  const windows = (Array.isArray(usage?.windows) ? usage.windows : [])
    .filter((entry) => ['five_hour', 'weekly', 'primary', 'secondary'].includes(entry?.kind)
      && Number.isFinite(entry.remaining_percent));
  if (windows.length === 0) return null;
  const lowest = windows.reduce((low, entry) => (entry.remaining_percent < low.remaining_percent ? entry : low));
  const resetsAt = Date.parse(String(lowest.resets_at ?? ''));
  const exhausted = lowest.remaining_percent <= 0 && (!Number.isFinite(resetsAt) || resetsAt > Date.now());
  return { remaining: lowest.remaining_percent, resetsAt: lowest.resets_at ?? null, exhausted };
}

function failoverQuotaPill(quota) {
  if (!quota) return '<span class="pill" data-i18n="failover-quota-unknown">Quota unknown</span>';
  if (quota.exhausted) {
    return `<span class="pill out"><span data-i18n="failover-quota-out">Used up</span>${quota.resetsAt ? ` · ${untilHtml(quota.resetsAt, 'resets')}` : ''}</span>`;
  }
  const tone = quota.remaining <= 15 ? 'low' : 'ok';
  return `<span class="pill ${tone}"><span data-i18n="failover-quota-left">Left</span> ${escapeHtml(String(quota.remaining))}%</span>`;
}

function failoverRow(account, { accounts, movedAway, csrf }) {
  const policy = normalizeAccountFailover(account.failover);
  const on = policy.enabled;
  const id = encodeURIComponent(account.id);
  const chainItems = policy.backup_account_ids.map((backupId, index) => {
    const backup = accountForId(accounts, backupId);
    const quota = failoverQuota(backup?.usage);
    const value = escapeHtml(backupId);
    const last = index === policy.backup_account_ids.length - 1;
    const titled = (en, zh) => `title="${en}" data-title-en="${en}" data-title-zh="${zh}"`;
    return `<li class="chain-item${quota?.exhausted ? ' is-out' : ''}" data-chain-item="${value}" ${titled('Drag to reorder', '拖动调整顺序')}>
        <span class="chain-grip" aria-hidden="true">⋮⋮</span>
        <span class="chain-index">${index + 1}</span>
        <span class="chain-name">${escapeHtml(backup?.alias ?? backupId)}</span>
        <span class="chain-quota">${quota ? (quota.exhausted ? '0%' : `${escapeHtml(String(quota.remaining))}%`) : '—'}</span>
        <span class="chain-actions">
          <button type="submit" name="op" value="up:${value}" class="chain-btn"${index === 0 ? ' disabled' : ''} ${titled('Move earlier', '前移')}><span aria-hidden="true">←</span><span class="visually-hidden" data-i18n="failover-move-up">Move earlier</span></button>
          <button type="submit" name="op" value="down:${value}" class="chain-btn"${last ? ' disabled' : ''} ${titled('Move later', '后移')}><span aria-hidden="true">→</span><span class="visually-hidden" data-i18n="failover-move-down">Move later</span></button>
          <button type="submit" name="op" value="remove:${value}" class="chain-btn remove" ${titled('Remove', '移除')}><span aria-hidden="true">×</span><span class="visually-hidden" data-i18n="failover-remove">Remove</span></button>
        </span>
      </li>`;
  }).join('');
  const canAdd = policy.backup_account_ids.length < FAILOVER_MAX_BACKUPS;
  const moved = movedAway.get(account.id) ?? 0;
  const empty = policy.backup_account_ids.length === 0;
  // Not a disabled button: that swallows the click, and an off switch that
  // ignores you reads as a broken feature. Clicking it explains instead; without
  // scripting the server refuses the same way.
  const needsBackup = !on && empty;
  // An account with no chain yet stays one line: with a hundred accounts most
  // rows are this one, and the add box is all it needs.
  const addControl = `<span class="chain-add">
          <input name="add" list="failover-options-${escapeHtml(account.provider)}" autocomplete="off" spellcheck="false" placeholder="${empty ? 'Add a first backup…' : 'Add a backup…'}" data-placeholder-en="${empty ? 'Add a first backup…' : 'Add a backup…'}" data-placeholder-zh="${empty ? '添加第一个备用账号…' : '输入账号名添加备用…'}" aria-label="Add a backup for ${escapeHtml(account.alias)}">
          <button type="submit" name="op" value="add" class="secondary" data-i18n="failover-add">Add</button>
        </span>`;
  return `<li class="failover-row${on ? ' is-on' : ''}" id="failover-${id}" data-failover-row data-search="${escapeHtml(`${account.alias} ${account.email_label ?? ''}`.toLowerCase())}">
    <form method="post" action="/admin/failover/${id}">
      <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
      <button type="submit" name="op" value="add" class="visually-hidden" tabindex="-1" aria-hidden="true">Add</button>
      <div class="failover-head">
        <button type="submit" name="op" value="${on ? 'disable' : 'enable'}" class="switch${on ? ' is-on' : ''}" role="switch" aria-checked="${on}"${needsBackup ? ` aria-disabled="true" aria-describedby="failover-hint-${id}" data-failover-needs-backup` : ''}>
          <span class="switch-track"><span class="switch-thumb"></span></span>
          ${on ? '<span data-i18n="failover-on">On</span>' : '<span data-i18n="failover-off">Off</span>'}
        </button>
        ${needsBackup ? `<p class="failover-hint" id="failover-hint-${id}" role="status" data-failover-hint hidden><span data-i18n="failover-chain-empty">Add at least one backup account before turning this on.</span></p>` : ''}
        <div class="failover-name"><strong>${escapeHtml(account.alias)}</strong>${account.email_label ? `<span class="muted tiny">${escapeHtml(account.email_label)}</span>` : ''}</div>
        <div class="failover-facts">
          ${failoverQuotaPill(failoverQuota(account.usage))}
          ${moved ? `<span class="pill moved">${moved} <span data-i18n="failover-moved-devices">device(s) moved to a backup</span></span>` : ''}
        </div>
        ${empty ? addControl : ''}
      </div>
      ${empty ? '' : `<div class="failover-chain">
        <span class="failover-chain-label"><span data-i18n="failover-chain-label">Backups, in order</span>${policy.backup_account_ids.length > 1 ? ' <span class="chain-hint" data-i18n="failover-chain-hint">(drag to reorder)</span>' : ''}</span>
        <ol class="chain" data-chain>${chainItems}</ol>
        ${canAdd ? addControl : ''}
      </div>`}
    </form>
  </li>`;
}

function failoverDevicesTable(devices, accounts, csrf) {
  if (devices.length === 0) {
    return '<p class="empty muted" data-i18n="failover-devices-none">No device is on a backup account right now.</p>';
  }
  const rows = devices.map((device) => {
    const marker = device.account_failover;
    const home = accountForId(accounts, marker.home_account_id);
    const current = accountForId(accounts, device.selected_account_id);
    return `<tr>
      <td><strong>${escapeHtml(device.name)}</strong></td>
      <td class="muted">${escapeHtml(device.member_label || '—')}</td>
      <td>${escapeHtml(home?.alias ?? marker.home_account_id)} <span class="chain-arrow">→</span> <strong>${escapeHtml(current?.alias ?? device.selected_account_id ?? '—')}</strong>${isExpiringMove(marker) ? ' <span class="pill moved" data-i18n="expiring-move-pill">Expiring quota</span>' : ''}</td>
      <td>${timeHtml(marker.at)}</td>
      <td>${marker.return_after ? untilHtml(marker.return_after, 'returns') : '—'}</td>
      <td><form method="post" action="/admin/failover/devices/${encodeURIComponent(device.id)}/failback" class="inline">
        <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
        <button type="submit" class="secondary tiny" data-i18n="failover-failback">Return now</button>
      </form></td>
    </tr>`;
  }).join('');
  return `<div class="table-wrap"><table>
    <thead><tr>
      <th scope="col" data-i18n="failover-col-device">Device</th>
      <th scope="col" data-i18n="failover-col-member">Member</th>
      <th scope="col" data-i18n="failover-col-route">Home → now</th>
      <th scope="col" data-i18n="failover-col-since">Moved</th>
      <th scope="col" data-i18n="failover-col-returns">Returns after</th>
      <th scope="col"><span class="visually-hidden" data-i18n="failover-col-action">Action</span></th>
    </tr></thead>
    <tbody>${rows}</tbody>
  </table></div>`;
}

/**
 * Quota failover, one row per account and grouped by provider. A chain is
 * edited a step at a time — add by name, remove, move earlier — so a console
 * with a hundred accounts renders a search box per row, not a hundred options.
 */
function failoverSection({ accounts, devices, csrf }) {
  const movedAway = new Map();
  for (const device of devices) {
    const home = device.account_failover?.home_account_id;
    if (home) movedAway.set(home, (movedAway.get(home) ?? 0) + 1);
  }
  const groups = [['claude', 'Claude Code'], ['codex', 'Codex']].map(([provider, label]) => {
    // Switched on first, then those with a chain, then the rest by name: the
    // accounts somebody configured are the ones people come back to.
    const rank = (account) => {
      const policy = normalizeAccountFailover(account.failover);
      if (policy.enabled) return 0;
      return policy.backup_account_ids.length ? 1 : 2;
    };
    const members = accounts
      .filter((account) => account.provider === provider)
      .sort((a, b) => rank(a) - rank(b) || a.alias.localeCompare(b.alias));
    if (members.length === 0) return '';
    const onCount = members.filter((account) => normalizeAccountFailover(account.failover).enabled).length;
    const options = members.map((account) => (
      `<option value="${escapeHtml(account.alias)}">${escapeHtml(account.email_label || account.alias)}</option>`
    )).join('');
    return `<div class="failover-group" data-failover-group>
      <div class="failover-group-head">
        <h3>${escapeHtml(label)}</h3>
        <span class="muted tiny">${onCount} / ${members.length} <span data-i18n="failover-enabled-count">switched on</span></span>
        ${members.length > 6 ? `<input type="search" data-failover-search placeholder="Filter accounts…" data-placeholder-en="Filter accounts…" data-placeholder-zh="筛选账号…" aria-label="Filter ${escapeHtml(label)} accounts">` : ''}
      </div>
      <datalist id="failover-options-${provider}">${options}</datalist>
      <ul class="failover-list">${members.map((account) => failoverRow(account, { accounts, movedAway, csrf })).join('')}</ul>
    </div>`;
  }).join('');
  return `<article class="card stack" id="failover">
    <div>
      <h2 data-i18n="failover-heading">Quota failover</h2>
      <p class="muted" data-i18n="failover-intro">When the provider refuses an account because its subscription quota is used up, the gateway resends the same request on a backup account and the client sees no error. The device then stays on the backup and moves back by itself once its own account resets.</p>
      <p class="muted tiny" data-i18n="failover-rules">The first usable backup in the order below is used; a backup that is used up too, has a broken credential, or is disabled is skipped. Only a used-up quota triggers a switch — an ordinary short rate limit does not.</p>
    </div>
    ${groups || '<p class="empty muted" data-i18n="failover-no-accounts">No Claude or Codex accounts are registered.</p>'}
    <div class="stack" id="failover-devices">
      <h3 data-i18n="failover-devices-heading">Devices on a backup right now</h3>
      ${failoverDevicesTable(devices, accounts, csrf)}
    </div>
  </article>`;
}

const EXPIRING_REASONS = Object.freeze({
  excluded: 'Excluded',
  no_reading: 'No weekly reading',
  not_yet: 'Not in the window yet',
  below_line: 'Under the line',
  five_hour_used_up: '5-hour window used up',
});

/**
 * Use expiring quota first: the settings, and where each account in its window
 * stands against the line right now — judged by the same function the gateway
 * routes by, on the same merged reading.
 */
/**
 * The explainer video, in whichever of its languages the page is showing: both
 * are in the page, CSS hides the other, and neither is fetched until played.
 */
function explainerVideo(videos) {
  const languages = Object.entries(videos ?? {}).filter(([, files]) => Array.isArray(files) && files.length);
  if (!languages.length) return '';
  // Its rules travel with it rather than in the shared stylesheet, which every
  // page carries: Singapore's 30-day metrics page sits a few hundred bytes
  // under its 512 KiB ceiling.
  return `<style>
.explainer { margin: 4px 0 10px; }
.explainer summary { cursor: pointer; font-weight: 700; color: var(--blue); }
.explainer video { display: block; width: 100%; max-width: 720px; margin-top: 10px; border-radius: 12px; background: #000; }
html[lang="zh-CN"] .explainer video[data-video-lang="en"],
html:not([lang="zh-CN"]) .explainer video[data-video-lang="zh"] { display: none; }
</style>
    <details class="explainer" data-explainer>
      <summary data-i18n="expiring-video-open">Watch the 40-second explainer</summary>
      ${languages.map(([language, files]) => `<video controls playsinline preload="none" data-video-lang="${escapeHtml(language)}">${files.map((file) => `<source src="${escapeHtml(file.url)}" type="${escapeHtml(file.type)}">`).join('')}</video>`).join('')}
    </details>`;
}

function expiringQuotaSection({ accounts, devices, settings, csrf, explainer = null }) {
  const policy = normalizeExpiringQuota(settings);
  const drawn = new Map();
  for (const device of devices) {
    if (isExpiringMove(device.account_failover)) {
      drawn.set(device.selected_account_id, (drawn.get(device.selected_account_id) ?? 0) + 1);
    }
  }
  const now = Date.now();
  const rows = [];
  let outside = 0;
  for (const account of accounts) {
    const status = expiringQuotaStatus(account, account.usage, policy, now);
    const moved = drawn.get(account.id) ?? 0;
    // Only accounts with something to say: in the window, excluded, or still
    // holding devices. The rest are a count, so a large console stays short.
    if (!moved && (status.reason === 'not_yet' || status.reason === 'no_reading')) {
      outside += 1;
      continue;
    }
    const state = status.qualifies
      ? '<span class="pill ok" data-i18n="expiring-state-on">Used first</span>'
      : `<span class="pill${status.reason === 'excluded' ? '' : ' low'}" data-i18n="expiring-reason-${escapeHtml(status.reason)}">${escapeHtml(EXPIRING_REASONS[status.reason] ?? status.reason)}</span>`;
    const excluded = status.reason === 'excluded';
    rows.push(`<tr id="expiring-${encodeURIComponent(account.id)}">
      <td><strong>${escapeHtml(account.alias)}</strong> <span class="muted tiny">${escapeHtml(account.provider === 'codex' ? 'Codex' : 'Claude')}</span></td>
      <td>${status.remaining_percent === null ? '—' : `${escapeHtml(String(status.remaining_percent))}%`}</td>
      <td>${status.resets_at_ms ? untilHtml(status.resets_at_ms, 'resets') : '—'}</td>
      <td>${status.threshold_percent === null ? '—' : `≥ ${escapeHtml(String(status.threshold_percent))}%`}</td>
      <td>${state}${moved ? ` <span class="pill moved">${moved} <span data-i18n="expiring-devices-drawn">device(s) here</span></span>` : ''}</td>
      <td><form method="post" action="/admin/expiring-quota/accounts/${encodeURIComponent(account.id)}" class="inline">
        <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
        <button type="submit" name="op" value="${excluded ? 'include' : 'exclude'}" class="secondary tiny" data-i18n="${excluded ? 'expiring-include' : 'expiring-exclude'}">${excluded ? 'Include again' : 'Exclude'}</button>
      </form></td>
    </tr>`);
  }
  const table = rows.length
    ? `<div class="table-wrap"><table>
      <thead><tr>
        <th scope="col" data-i18n="expiring-col-account">Account</th>
        <th scope="col" data-i18n="expiring-col-left">Week left</th>
        <th scope="col" data-i18n="expiring-col-reset">Weekly reset</th>
        <th scope="col" data-i18n="expiring-col-line">Line now</th>
        <th scope="col" data-i18n="expiring-col-state">State</th>
        <th scope="col"><span class="visually-hidden" data-i18n="failover-col-action">Action</span></th>
      </tr></thead>
      <tbody>${rows.join('')}</tbody>
    </table></div>`
    : '';
  const field = (name, label, max, step) => `<label><span data-i18n="expiring-field-${name}">${label}</span>
      <input type="number" name="${name}" required min="0" max="${max}" step="${step}" value="${escapeHtml(String(policy[name]))}">
    </label>`;
  return `<article class="card stack" id="expiring-quota">
    <div>
      <h2 data-i18n="expiring-heading">Use expiring quota first</h2>
      <p class="muted" data-i18n="expiring-intro">An account close to its weekly reset with much of its week unused draws the devices whose failover chain names it, so that quota is spent instead of lost at the reset. The devices move back by themselves.</p>
      ${explainerVideo(explainer)}
      <p class="muted tiny" data-i18n="expiring-rules">Within the window before the weekly reset, an account counts while the share of its week left is at least a line that falls evenly from the starting threshold to the threshold at the reset. A device moved for it stays for the hold even if the account dips under the line meanwhile; after that it stays only while the account is still over the line. The reset, or the account running out, ends the stay at once. Excluded accounts are never moved to.</p>
    </div>
    <form method="post" action="/admin/expiring-quota" class="block-rule-form">
      <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
      <label class="guard-toggle wide"><input type="checkbox" name="enabled" value="1"${policy.enabled ? ' checked' : ''}><span data-i18n="expiring-enabled">Move devices to expiring quota</span></label>
      ${field('window_hours', 'Window before the reset (hours)', 168, 1)}
      ${field('hold_hours', 'Hold after a move (hours)', 72, 0.5)}
      ${field('start_percent', 'Threshold at the start of the window (% left)', 100, 1)}
      ${field('end_percent', 'Threshold at the reset (% left)', 100, 1)}
      <div class="block-rule-actions wide">
        <button type="submit" data-i18n="expiring-save">Save</button>
        ${settings?.updated_at ? `<span class="muted tiny"><span data-i18n="admin-rule-updated">Last changed</span> ${timeHtml(settings.updated_at)}${settings.updated_by ? ` · ${escapeHtml(settings.updated_by)}` : ''}</span>` : ''}
      </div>
    </form>
    ${table}
    ${outside ? `<p class="muted tiny">${outside} <span data-i18n="expiring-outside">account(s) are not within the window of their weekly reset.</span></p>` : ''}
  </article>`;
}

export function adminView({
  blockRules = [],
  codexModelRules = [],
  codexModelPreferences = [],
  failoverAccounts = [],
  failoverDevices = [],
  expiringQuota = null,
  expiringExplainer = null,
  csrf,
  error = null,
  openMode = false,
  // Password mode only: the console's administrators, and who is signed in.
  adminUsers = null,
  currentAdmin = null,
} = {}) {
  return layout('Administration', `
    <section class="stack">
      <header class="metrics-page-hero">
        <div>
        <h1 data-i18n="admin-page-heading">Administration</h1>
        <p class="muted" data-i18n="admin-page-intro">Shared settings: how accounts back each other up when quota runs out, and which models the gateway refuses. Every change here is recorded in the audit log with who made it.</p>
        </div>
      </header>
      ${error ? `<div class="notice error" role="alert">${escapeHtml(error)}</div>` : ''}
      ${failoverSection({ accounts: failoverAccounts, devices: failoverDevices, csrf })}
      ${expiringQuotaSection({
    accounts: failoverAccounts, devices: failoverDevices, settings: expiringQuota, csrf, explainer: expiringExplainer,
  })}
      ${adminUsers ? adminUsersSection({ adminUsers, currentAdmin, csrf }) : ''}
      ${codexModelPolicySection({
    rules: codexModelRules,
    preferences: codexModelPreferences,
    accounts: failoverAccounts.filter((account) => account.provider === 'codex' && !isCodexApiKeyAccount(account)),
    csrf,
  })}
      <article class="card stack">
        <div>
          <h2 data-i18n="admin-block-heading">Blocked models</h2>
          <p class="muted" data-i18n="admin-block-intro">A request for a blocked model is refused by the gateway before it reaches any account, and the caller sees the message below instead of an answer. Applies to every account and device on the Claude and Codex gateways.</p>
          <p class="muted tiny" data-i18n="admin-block-patterns">Each name matches the whole model id, ignoring case. * stands for any characters: gpt-5.6* covers gpt-5.6-sol and gpt-5.6-luna, while claude-opus-5 matches only claude-opus-5 and not claude-opus-5-5. Separate several names with commas.</p>
          <p class="muted tiny" data-i18n="admin-block-scope">Only traffic that passes through this gateway is covered. A machine still using a local credential talks to the provider directly and is not affected.</p>
        </div>
        ${blockRules.length
    ? blockRules.map((rule) => blockRuleCard(rule, csrf)).join('')
    : '<p class="empty muted" data-i18n="admin-block-none">No models are blocked.</p>'}
      </article>
      <article class="card">
        <h2 data-i18n="admin-block-add-heading">Add a rule</h2>
        <form method="post" action="/admin/model-block-rules" class="block-rule-form">
          <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
          ${blockRuleFields({ enabled: true })}
          <div class="block-rule-actions wide">
            <button type="submit" data-i18n="admin-rule-add">Add rule</button>
          </div>
        </form>
      </article>
    </section>
  `, { openMode, activeTab: 'admin' });
}

function adminUsersSection({ adminUsers, currentAdmin, csrf }) {
  const rows = adminUsers.map((user) => `<tr>
    <td><strong>${escapeHtml(user.username)}</strong>${user.username === currentAdmin ? ' <span class="pill ok" data-i18n="admin-users-you">You</span>' : ''}</td>
    <td class="tiny">${timeHtml(user.created_at)}${user.created_by ? ` · ${escapeHtml(user.created_by)}` : ''}</td>
    <td>${user.username === currentAdmin || adminUsers.length === 1 ? '' : `<form method="post" action="/admin/users/${encodeURIComponent(user.username)}/delete" class="inline">
      <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
      <button type="submit" class="danger admin-users-delete" data-i18n="admin-users-delete">Delete</button>
    </form>`}</td>
  </tr>`).join('');
  return `<article class="card stack" id="administrators">
    <style>
    #administrators td:last-child{text-align:right;width:1%;white-space:nowrap}
    .admin-users-delete{width:auto;min-height:0;padding:6px 14px;font-size:12px}
    .admin-users-forms{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:12px}
    .admin-users-forms section{border:1px solid var(--line);border-radius:12px;padding:14px;background:#fbfcfa}
    .admin-users-forms h3{margin:0 0 10px;font-size:14px}
    .admin-users-forms .inline{flex-wrap:wrap}
    .admin-users-forms button{flex:0 0 auto}
    </style>
    <div>
      <h2 data-i18n="admin-users-heading">Administrators</h2>
      <p class="muted" data-i18n="admin-users-intro">Members see only the self-service area, usage and docs. These accounts sign in to see and change everything else.</p>
    </div>
    <div class="table-wrap"><table>
      <thead><tr><th scope="col" data-i18n="admin-users-name">Username</th><th scope="col" data-i18n="admin-users-created">Added</th><th scope="col"></th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>
    <div class="admin-users-forms">
    <section><h3 data-i18n="admin-users-add">Add administrator</h3>
    <form method="post" action="/admin/users" class="inline">
      <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
      <input name="username" required pattern="[A-Za-z0-9][A-Za-z0-9._-]{0,63}" maxlength="64" autocomplete="off" aria-label="Username" data-placeholder-en="username" data-placeholder-zh="用户名" placeholder="username">
      <input name="password" type="password" required minlength="10" maxlength="256" autocomplete="new-password" aria-label="Password" data-placeholder-en="password (10+ characters)" data-placeholder-zh="密码（至少 10 位）" placeholder="password (10+ characters)">
      <button type="submit" data-i18n="admin-users-add">Add administrator</button>
    </form></section>
    ${currentAdmin ? `<section><h3 data-i18n="admin-users-change-password">Change my password</h3><form method="post" action="/admin/password" class="inline">
      <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
      <input name="current_password" type="password" required autocomplete="current-password" aria-label="Current password" data-placeholder-en="current password" data-placeholder-zh="当前密码" placeholder="current password">
      <input name="password" type="password" required minlength="10" maxlength="256" autocomplete="new-password" aria-label="New password" data-placeholder-en="new password" data-placeholder-zh="新密码" placeholder="new password">
      <button type="submit" class="secondary" data-i18n="admin-users-change-password">Change my password</button>
    </form></section>` : ''}
    </div>
  </article>`;
}

export function adminLoginView({ csrf, next = '/', username = '', error = null }) {
  return layout('Administrator sign-in', `
    <section class="login">
      <div class="card stack">
        <h1 data-i18n="admin-login-heading">Administrator sign-in</h1>
        <p class="muted" data-i18n="admin-login-intro">Members can set up devices and read usage without signing in. Sign in to manage accounts, devices and settings.</p>
        ${error ? `<div class="notice error" role="alert">${escapeHtml(error)}</div>` : ''}
        <form method="post" action="/login" class="stack">
          <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
          <input type="hidden" name="next" value="${escapeHtml(next)}">
          <label><span data-i18n="admin-users-name">Username</span>
            <input name="username" required maxlength="64" autocomplete="username" value="${escapeHtml(username)}" autofocus>
          </label>
          <label><span data-i18n="admin-login-password">Password</span>
            <input name="password" type="password" required maxlength="256" autocomplete="current-password">
          </label>
          <p class="muted" data-i18n="admin-login-remember">This browser stays signed in for 30 days. Sign out to end that sooner.</p>
          <div><button type="submit" data-i18n="admin-login-submit">Sign in</button></div>
        </form>
        <a class="button secondary" href="/" data-i18n="admin-login-back">Back to self-service</a>
      </div>
    </section>
  `, { activeTab: null });
}

/**
 * Step two of making an account private: the devices that would lose it, and
 * where they go. The form re-submits the same choice plus the destination.
 */
export function accountRestrictionView({ account, machineIds, affected, targets, csrf, openMode = false }) {
  const options = targets.map((target) => `<option value="${escapeHtml(target.id)}">${escapeHtml(target.alias)}</option>`).join('');
  return layout('Make account private', `
    <section class="login">
      <div class="card stack">
        <h2><span data-i18n="restriction-confirm-heading">Make private:</span> ${escapeHtml(account.alias)}</h2>
        <div class="notice error" role="alert" data-i18n="restriction-confirm-unsaved">Not saved yet. Nothing changes until you press the button below; leaving or reloading this page keeps the account as it was.</div>
        <p data-i18n="restriction-confirm-intro">These devices use this account but are not on a listed machine. They move to the account you choose now, keep their credentials, and do not need to be set up again.</p>
        <div class="table-wrap"><table>
          <thead><tr><th scope="col" data-i18n="restriction-confirm-device">Device</th><th scope="col" data-i18n="restriction-confirm-member">Member</th></tr></thead>
          <tbody>${affected.map((device) => `<tr><td>${escapeHtml(device.name)}</td><td>${escapeHtml(device.member_label)}</td></tr>`).join('')}</tbody>
        </table></div>
        <form method="post" action="/accounts/${encodeURIComponent(account.id)}/restriction" class="stack">
          <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
          <input type="hidden" name="enabled" value="1">
          ${machineIds.map((id) => `<input type="hidden" name="machine:${escapeHtml(id)}" value="1">`).join('')}
          <label><span data-i18n="restriction-confirm-target">Move them to</span>
            <select name="migrate_to" required>${options}<option value="__disconnect__" data-i18n="restriction-confirm-disconnect">Do not move them: disconnect (their next request is refused)</option></select>
          </label>
          <div><button type="submit" data-i18n="restriction-confirm-submit">Save and make private</button></div>
        </form>
        <a class="button secondary" href="/#account-${escapeHtml(account.id)}" data-i18n="restriction-confirm-cancel">Cancel</a>
      </div>
    </section>
  `, { openMode });
}

/**
 * Password mode: members get only the tabs they can open, and every page says
 * who is looking — with a way in for an administrator and a way out after.
 */
export function withViewerChrome(html, viewer) {
  if (!viewer || typeof html !== 'string') return html;
  let out = html;
  if (!viewer.admin) {
    out = out.replace(/\n\s*<a href="\/(?:conversations|admin|relay|guests)"[^\n]*data-tab="(?:conversations|admin|relay|guests)">[^<]*<\/a>/g, '');
  }
  if (viewer.admin) {
    return out.replace('<div class="topbar-actions">', `<div class="topbar-actions"><span class="muted tiny"><span data-i18n="viewer-admin">Administrator</span> · <strong>${escapeHtml(viewer.username ?? '')}</strong></span><a class="button secondary" href="/logout" data-i18n="viewer-sign-out">Sign out</a>`);
  }
  // Members get no button: a faint link at the foot of the page is enough for
  // the few who need it, and does not invite everyone else to try.
  return out.replace('</main>', '<footer style="text-align:center;margin:36px 0 12px;font-size:11px;opacity:.4"><a href="/login" style="color:inherit" data-i18n="viewer-sign-in">Administrator sign-in</a></footer>\n  </main>');
}

export function docsView({
  onboardingUrl = null,
  claudeGatewayUrl = null,
  codexGatewayUrl = null,
  openMode = false,
} = {}) {
  // Same rule as the generated guide: a configured base URL carrying credentials,
  // a query or a fragment must not be reflected back out of the console, and a
  // loopback fallback is not an address any member can use.
  const baseRow = (labelI18n, label, value) => {
    const safe = sanitizeUrl(value).url;
    return safe
      ? `<div class="docs-base-url"><span class="muted tiny" data-i18n="${escapeHtml(labelI18n)}">${escapeHtml(label)}</span><pre>${escapeHtml(safe)}</pre></div>`
      : '';
  };
  return layout('Documentation', `
    <section class="stack">
      <header class="metrics-page-hero">
        <div>
        <h1 data-i18n="docs-heading">Documentation and API</h1>
        <p class="muted" data-i18n="docs-intro">What this console exposes over HTTP, and the generated deployment guide. Written to be read either by a person or by an assistant being pointed at this deployment, so that neither has to open every page to find out what exists.</p>
        </div>
      </header>
      <article class="card">
        <h2 data-i18n="docs-base-heading">Base URLs</h2>
        <p class="muted tiny" data-i18n="docs-base-note">Issued to each device by its installer. Shown here so a client can be configured, or checked, without re-enrolling.</p>
        ${baseRow('docs-base-claude', 'Claude gateway', claudeGatewayUrl)}
        ${baseRow('docs-base-codex', 'Codex gateway', codexGatewayUrl)}
      </article>
      ${API_GROUPS.map(apiGroupCard).join('')}
      <article class="card">
        <h2 data-i18n="docs-no-admin-api-heading">Administration has no API</h2>
        <p data-i18n="docs-no-admin-api">Adding or deleting an account, authorizing one, issuing an enrolment, revoking a device, switching a device's account from the panel, grouping machines: all of it is an HTML form on the Overview page, guarded by a session cookie and a CSRF token. There is no JSON equivalent and no admin token to hold. An assistant automating this console can read through the endpoints above; it cannot administer it through them.</p>
        <p class="muted tiny" data-i18n="docs-no-conversation-api">The conversation archive is likewise page-only: it has search, filters and an absolute time window in the UI, and no query endpoint behind them.</p>
      </article>
      ${onboardingUrl ? `<article class="card">
        <h2 data-i18n="ai-onboarding-guide">AI onboarding guide</h2>
        <p class="muted" data-i18n="ai-onboarding-intro">This tailnet-internal Markdown is generated from current deployment state. It contains endpoints, account status, and the client config version, but never a token.</p>
        ${openMode ? '<div class="notice error tiny" role="alert" data-i18n="open-onboarding-warning">Open mode: anyone who can reach this console can read this live guide and its deployment/account metadata. Keep this console private; member labels are unverified and do not identify the actor.</div>' : ''}
        <pre id="onboarding-guide-link">${escapeHtml(onboardingUrl)}</pre>
        <div class="setup-actions">
          <button type="button" class="secondary" data-copy-target="onboarding-guide-link" data-i18n="copy-onboarding-link">Copy guide link</button>
          <a class="button secondary" href="${escapeHtml(onboardingUrl)}" target="_blank" rel="noopener noreferrer" data-i18n="open-onboarding-guide">Open guide</a>
        </div>
      </article>` : ''}
    </section>
  `, { openMode, activeTab: 'docs' });
}

/**
 * The first of the two steps to delete an account: what will happen, and a
 * form that only goes through once the operator types the alias back. Nothing
 * here is decided by the page — it renders `accountDeletionPlan`, and the store
 * applies the same plan and checks the alias again on submit.
 */
export function accountDeleteView({ plan, accounts = [], csrf, error = null, openMode = false }) {
  const { account } = plan;
  const aliasOf = (id) => accounts.find((entry) => entry.id === id)?.alias ?? id;
  const deviceLine = (device, extra = '') => `<li><strong>${escapeHtml(device.name)}</strong> <span class="muted tiny">${escapeHtml(device.member_label ?? '')} · ${escapeHtml(device.id)}</span>${extra}</li>`;
  const providerLabel = { claude: 'Claude', codex: 'Codex', bedrock: 'Bedrock', gemini: 'Gemini' }[account.provider] ?? account.provider;
  // One plain block per effect: inside the card's stack, a heading, hint and
  // list each picked up the stack gap on top of their own margins.
  const deleteSection = (key, heading, body) => `<div class="delete-effect">
          <h2 data-i18n="${key}">${heading}</h2>
          ${body || '<p class="muted" data-i18n="delete-account-none">None</p>'}
        </div>`;
  return layout('Delete account', `
    <section class="login">
      <div class="card stack">
        <div><span class="badge unhealthy">${escapeHtml(providerLabel)}</span></div>
        <h1 data-i18n="delete-account-heading">Delete this account?</h1>
        <p><span data-i18n="team-account">Team account</span>: <strong>${escapeHtml(account.alias)}</strong>${account.email_label ? `<br><span data-i18n="owner-auth-account">Expected account</span>: <strong>${escapeHtml(account.email_label)}</strong>` : ''}</p>
        ${error ? `<div class="notice error">${escapeHtml(error)}</div>` : ''}
        ${account.holds_credential ? '<div class="notice error" data-i18n="delete-account-credential">The stored credential is destroyed with the account. Getting it back needs the account owner to authorize again.</div>' : ''}
        ${account.external ? '<div class="notice" data-i18n="delete-account-external">This account points at a Codex credential home on the server. The home directory and its refresh timer are left in place; remove them on the host if they are no longer wanted.</div>' : ''}
        ${deleteSection('delete-account-revoked', 'Devices that will be revoked', plan.devices_revoked.length
          ? `<p class="muted tiny" data-i18n="delete-account-revoked-hint">These devices send their traffic to this account. To keep one, switch it to another account first, then come back.</p><ul>${plan.devices_revoked.map((device) => deviceLine(device)).join('')}</ul>`
          : '')}
        ${deleteSection('delete-account-rebound', 'Devices that keep working', plan.devices_rebound.length
          ? `<p class="muted tiny" data-i18n="delete-account-rebound-hint">Devices on a temporary backup return to their eligible home account. Other devices keep their current account. The deleted account is removed from their choices.</p><ul>${plan.devices_rebound.map((device) => deviceLine(device, ` → ${escapeHtml(aliasOf(device.selected_account_id))}`)).join('')}</ul>`
          : '')}
        ${deleteSection('delete-account-failover', 'Failover chains it is removed from', plan.failover_pruned.length
          ? `<ul>${plan.failover_pruned.map((entry) => `<li><strong>${escapeHtml(entry.alias)}</strong>${entry.disabled ? ' <span class="muted tiny" data-i18n="delete-account-failover-off">(chain becomes empty and is turned off)</span>' : ''}</li>`).join('')}</ul>`
          : '')}
        <form method="post" action="/accounts/${encodeURIComponent(account.id)}/delete" class="stack" autocomplete="off">
          <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
          <label><span data-i18n="delete-account-confirm-label">Type the account alias to confirm</span>
            <input name="confirm_alias" required autocomplete="off" spellcheck="false" placeholder="${escapeHtml(account.alias)}" aria-label="Type ${escapeHtml(account.alias)} to confirm">
          </label>
          <button class="danger" type="submit" data-i18n="delete-account-confirm">Delete permanently</button>
        </form>
        <a class="button secondary" href="/" data-i18n="cancel">Cancel</a>
      </div>
    </section>
  `, { openMode });
}

const RELAY_TAB_ANCHOR = '<a href="/docs" data-i18n="tab-docs"';

/**
 * The third-party models tab exists only on a console that turned the platform
 * on. Rather than thread that switch through every page's layout call, the
 * server adds the tab to each rendered page in one place.
 */
export function withRelayTab(html) {
  if (typeof html !== 'string' || !html.includes(RELAY_TAB_ANCHOR) || html.includes('data-tab="relay"')) return html;
  const current = html.includes('data-relay-page') ? ' aria-current="page"' : '';
  return html.replace(
    RELAY_TAB_ANCHOR,
    `<a href="/relay" data-i18n="tab-relay"${current} data-tab="relay">Third-party models</a>\n      ${RELAY_TAB_ANCHOR}`,
  );
}

function usd(value, digits = 2) {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  if (value !== 0 && Math.abs(value) < 0.01) return `$${value.toFixed(4)}`;
  return `$${value.toFixed(digits)}`;
}

function perMillion(value) {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return `$${value < 1 ? value.toFixed(3) : value.toFixed(2)}`;
}

function tokenCount(value) {
  if (!Number.isFinite(value)) return '—';
  if (value >= 1e9) return `${(value / 1e9).toFixed(2)}B`;
  if (value >= 1e6) return `${(value / 1e6).toFixed(2)}M`;
  if (value >= 1e3) return `${(value / 1e3).toFixed(1)}K`;
  return String(value);
}

function usdWhole(value) {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return `$${Math.round(value).toLocaleString('en-US')}`;
}

function relayLatency(value) {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  if (value < 1000) return `${Math.round(value)} ms`;
  if (value < 60_000) return `${(value / 1000).toFixed(1)} s`;
  return `${(value / 60_000).toFixed(1)} min`;
}

function relayShare(value) {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const percent = value * 100;
  return `${percent === 0 ? '0' : (percent < 10 ? percent.toFixed(1) : percent.toFixed(0))}%`;
}

/**
 * The styles of the source table and the chain settings. Rendered with this
 * page only, like the account list's: the shared stylesheet is in every page.
 */
const RELAY_SOURCE_STYLES = `<style>
.relay-sources-head { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; }
.relay-sources-head h2 { margin: 0; }
.relay-windows { display: flex; gap: 6px; margin-left: auto; }
.relay-window { padding: 3px 12px; border: 1px solid var(--line); border-radius: 999px; text-decoration: none; color: inherit; font-size: .85rem; }
.relay-window.active { background: var(--ink); border-color: var(--ink); color: #fff; }
.relay-order { display: inline-block; min-width: 1.5em; padding: 0 5px; border-radius: 999px; background: var(--line); text-align: center; font-size: .8rem; }
table.relay-sources td { vertical-align: top; white-space: nowrap; }
table.relay-sources td:first-child, table.relay-sources .relay-statuses { white-space: normal; }
tr.relay-source-off td, li.relay-source-off .relay-chain-source-head > strong { color: var(--muted); }
.relay-chain { border-top: 1px solid var(--line); margin-top: 14px; padding-top: 4px; }
.relay-chain-sources { list-style: none; margin: 0 0 10px; padding: 0; display: grid; gap: 8px; }
.relay-chain-source { border: 1px solid var(--line); border-radius: 8px; padding: 8px 10px; }
.relay-chain-source-head { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.relay-chain-actions { display: flex; gap: 6px; flex-wrap: wrap; margin-left: auto; }
[data-relay-page] summary { cursor: pointer; }
.relay-inline-form { display: inline; margin: 0; }
.relay-inline-form button { width: auto; }
.relay-source-form { display: grid; gap: 10px; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); align-items: end; margin: 10px 0; }
.relay-source-form p, .relay-source-form button { grid-column: 1 / -1; }
.relay-source-form button { justify-self: start; width: auto; }
.relay-overview { display: grid; gap: 12px; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); margin-top: 14px; }
.relay-tile { border: 1px solid var(--line); border-radius: 14px; padding: 14px; background: #fbfcfa; display: grid; gap: 6px; align-content: start; }
.relay-tile.is-main { border-color: var(--green); box-shadow: inset 4px 0 0 var(--green); }
.relay-tile h3 { margin: 0; font-size: 16px; display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.relay-tile .relay-big { font-size: 22px; font-weight: 800; }
.relay-balance-form { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; margin: 4px 0 0; }
.relay-balance-form input { width: 120px; min-height: 0; padding: 6px 8px; margin: 0; }
.relay-balance-form button { width: auto; min-height: 0; padding: 6px 12px; font-size: 12px; }
.relay-chart-head { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.relay-chart-head h2, .relay-chart-head h3 { margin: 0; }
.relay-metric { display: flex; gap: 6px; margin-left: auto; }
.relay-metric button { width: auto; min-height: 0; padding: 3px 12px; border-radius: 999px; font-size: .85rem; }
.relay-metric button[aria-pressed="true"] { background: var(--ink); border-color: var(--ink); color: #fff; }
.relay-chart { margin-top: 10px; height: 320px; min-width: 0; }
.relay-chart[hidden] { display: none; }
.relay-saved-total { font-size: 15px; margin: 6px 0 0; }
</style>`;

const RELAY_WINDOW_LABELS = { '15m': ['relay-window-15m', '15 min'], '1h': ['relay-window-1h', '1 hour'], '24h': ['relay-window-24h', '24 hours'] };

/** A source's prices on one line, or what stands in for them. */
function relaySourcePrice(source, catalogRow) {
  const row = source.price ?? (source.kind === 'platform' ? catalogRow : null);
  if (!row || row.input_usd_per_m === null || row.input_usd_per_m === undefined) {
    return '<span data-i18n="relay-src-unpriced">no price set</span>';
  }
  if (!row.input_usd_per_m && !row.output_usd_per_m && !row.cached_input_usd_per_m) {
    return '<span data-i18n="relay-src-free">no charge</span>';
  }
  return `<span data-i18n="relay-input">Input</span> ${perMillion(row.input_usd_per_m)} · <span data-i18n="relay-output">Output</span> ${perMillion(row.output_usd_per_m)} · <span data-i18n="relay-cached">Cached input</span> ${perMillion(row.cached_input_usd_per_m)}${source.price ? '' : ' <span data-i18n="relay-src-list-price">(platform list price)</span>'}`;
}

/** The speed, failure and spend table of one group of sources. */
function relaySourceTable(rows, { nowMs, catalogRow, windowTotal }) {
  const body = rows.map((row) => {
    const { source, state } = row;
    const badges = [];
    if (state) {
      if (!state.enabled) badges.push('<span class="badge unavailable" data-i18n="relay-src-disabled">switched off</span>');
      else if (!state.configured) badges.push('<span class="badge unhealthy" data-i18n="relay-src-unconfigured">not configured</span>');
      else if (state.balance_low) badges.push('<span class="badge login_required" data-i18n="relay-src-balance-low">below its balance line</span>');
      else if (state.cooling_until_ms) {
        const failure = state.last_failure;
        const why = failure ? escapeHtml(String(failure.status ?? failure.reason ?? '')) : '';
        badges.push(`<span class="badge pending"><span data-i18n="relay-src-cooling" style="margin-left:0">resting after a failure</span><span>${why ? `${why} · ` : ''}${compactDuration(state.cooling_until_ms - nowMs)}</span></span>`);
      } else if (row.first) badges.push('<span class="badge healthy" data-i18n="relay-src-first">first choice now</span>');
      else badges.push('<span class="badge stored" data-i18n="relay-src-standby">standby</span>');
    } else {
      badges.push('<span class="badge" data-i18n="relay-src-unchained">not in a chain</span>');
    }
    const where = source
      ? `<div class="muted tiny">${source.kind === 'platform' ? '<span data-i18n="relay-src-kind-platform">platform</span>' : escapeHtml(source.base_url ?? '')} · <code>${escapeHtml(source.upstream_model)}</code></div>
         <div class="muted tiny">${relaySourcePrice(source, catalogRow(source.upstream_model))}</div>`
      : '';
    const statuses = Object.entries(row.failure_statuses ?? {})
      .sort((left, right) => right[1] - left[1])
      .slice(0, 4)
      .map(([status, count]) => `${Number(status) >= 300 ? escapeHtml(status) : '<span data-i18n="relay-src-stream-broken">cut off</span>'}×${count}`)
      .join(' ');
    const balance = row.balance
      ? `<strong>${usdWhole(row.balance.remaining_usd)}</strong>
         ${row.balance.hours_left === null ? '' : `<div class="muted tiny"><span data-i18n="relay-src-runs-out">runs out in about</span> ${compactDuration(row.balance.hours_left * 3_600_000)} <span class="muted">(${usd(row.balance.burn_usd_per_hour)}/h${row.balance.burn_estimated ? ' <span data-i18n="relay-src-estimated">est.</span>' : ''})</span></div>`}
         ${row.balance.line_usd === null ? '' : `<div class="muted tiny"><span data-i18n="relay-src-line">stops at</span> ${usdWhole(row.balance.line_usd)}${row.balance.hours_to_line === null ? '' : ` · ${compactDuration(row.balance.hours_to_line * 3_600_000)}`}</div>`}`
      : '—';
    // One element per cell: on a narrow screen a cell is a label beside its content.
    return `<tr${state && !state.enabled ? ' class="relay-source-off"' : ''}>
      <td><div>${row.order ? `<span class="relay-order">${row.order}</span> ` : ''}<strong>${escapeHtml(row.name)}</strong> ${badges.join(' ')}${where}</div></td>
      <td><div>${row.requests.toLocaleString('en-US')}</div></td>
      <td><div>${row.requests ? `${relayShare(row.error_rate)}${row.failures ? ` <span class="muted tiny">(${row.failures})</span><div class="muted tiny relay-statuses">${statuses}</div>` : ''}` : '—'}</div></td>
      <td><div>${relayLatency(row.ttfb_p50_ms)} <span class="muted">/ ${relayLatency(row.ttfb_p90_ms)}</span></div></td>
      <td><div>${relayLatency(row.duration_p50_ms)} <span class="muted">/ ${relayLatency(row.duration_p90_ms)}</span></div></td>
      <td><div>${row.output_tokens_per_s === null ? '—' : `${row.output_tokens_per_s < 10 ? row.output_tokens_per_s.toFixed(1) : Math.round(row.output_tokens_per_s)}`}</div></td>
      <td><div>${row.usd_per_hour === null ? (row.requests ? '<span class="muted tiny" data-i18n="relay-src-unpriced">no price set</span>' : '—') : `${usd(row.usd_per_hour)}/h${windowTotal ? `<div class="muted tiny"><span data-i18n="relay-src-window-total">in all</span> ${usd(row.cost_usd)}</div>` : ''}`}</div></td>
      <td><div>${balance}</div></td>
    </tr>`;
  }).join('');
  return `<div class="table-wrap"><table class="relay-sources">
    <thead><tr><th data-i18n="relay-src-source">Source</th><th data-i18n="relay-requests">Requests</th><th data-i18n="relay-src-errors">Failed</th><th data-i18n="relay-src-ttfb">First byte p50 / p90</th><th data-i18n="relay-src-duration">Whole turn p50 / p90</th><th data-i18n="relay-src-speed">Output tok/s</th><th data-i18n="relay-src-rate">Est. spend</th><th data-i18n="relay-src-balance">Balance</th></tr></thead>
    <tbody>${body}</tbody>
  </table></div>`;
}

/** The form that adds a source to a chain or changes one. */
function relaySourceForm({ csrf, chain, source = null }) {
  const value = (text) => escapeHtml(text === null || text === undefined ? '' : String(text));
  return `<form method="post" action="/relay/chain/source" class="relay-source-form" autocomplete="off">
      <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
      <input type="hidden" name="op" value="save">
      <input type="hidden" name="model" value="${escapeHtml(chain.model)}">
      ${source ? `<input type="hidden" name="source_id" value="${escapeHtml(source.id)}">` : ''}
      <label><span data-i18n="relay-src-name">Source name</span>
        <input name="name" required maxlength="32" pattern="[a-z0-9][a-z0-9._\\-]{0,31}" value="${value(source?.name)}" placeholder="tensoris"></label>
      <label><span data-i18n="relay-src-kind">Where it goes</span>
        <select name="kind">
          <option value="endpoint"${source?.kind === 'platform' ? '' : ' selected'} data-i18n="relay-src-kind-endpoint">Its own address and key</option>
          <option value="platform"${source?.kind === 'platform' ? ' selected' : ''} data-i18n="relay-src-kind-platform-long">The platform configured on this page</option>
        </select></label>
      <label><span data-i18n="relay-src-upstream">Model name at the source</span>
        <input name="upstream_model" required maxlength="128" value="${value(source?.upstream_model)}" placeholder="deepseek-v4-flash"></label>
      <label><span data-i18n="relay-src-url">Address (own address only)</span>
        <input name="base_url" maxlength="300" value="${value(source?.base_url)}" placeholder="https://example.com/v1"></label>
      <label><span data-i18n="${source?.has_key ? 'relay-src-key-keep' : 'relay-src-key'}">${source?.has_key ? 'API key (leave empty to keep the stored one)' : 'API key (own address only; empty if it needs none)'}</span>
        <input name="api_key" type="password" autocomplete="off" maxlength="512"></label>
      <label><span data-i18n="relay-src-price-in">Input price, $ per million tokens</span>
        <input name="input_usd_per_m" inputmode="decimal" maxlength="14" value="${value(source?.price?.input_usd_per_m)}"></label>
      <label><span data-i18n="relay-src-price-out">Output price, $ per million tokens</span>
        <input name="output_usd_per_m" inputmode="decimal" maxlength="14" value="${value(source?.price?.output_usd_per_m)}"></label>
      <label><span data-i18n="relay-src-price-cached">Cached-input price, $ per million tokens</span>
        <input name="cached_input_usd_per_m" inputmode="decimal" maxlength="14" value="${value(source?.price?.cached_input_usd_per_m)}"></label>
      <label><span data-i18n="relay-src-wait">Seconds to wait for a first byte before trying the next source</span>
        <input name="first_byte_timeout_s" inputmode="numeric" maxlength="3" value="${value(source?.first_byte_timeout_s ?? 60)}"></label>
      <label><span data-i18n="relay-src-min-balance">Stop using it when the platform key has less than this many dollars left (platform only)</span>
        <input name="min_balance_usd" inputmode="decimal" maxlength="14" value="${value(source?.min_balance_usd)}"></label>
      <p class="muted tiny" data-i18n="relay-src-price-hint">Prices are only for the estimates on this page. Leave all three empty to use the platform's list price (platform) or to leave the source unpriced; enter 0 for a source that costs nothing.</p>
      <button type="submit" data-i18n="relay-save">Save</button>
    </form>`;
}

/** Where the chains are set up: names, sources, their order. */
function relayChainSettings({ chains, csrf, open, error }) {
  const post = (action, fields, button, confirm = null) => `<form method="post" action="${action}" class="relay-inline-form"${confirm ? ` data-confirm="${escapeHtml(confirm)}"` : ''}>
      <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
      ${Object.entries(fields).map(([name, value]) => `<input type="hidden" name="${name}" value="${escapeHtml(value)}">`).join('')}
      ${button}
    </form>`;
  const chainBlocks = chains.map((chain) => {
    const sources = chain.sources.map((source, index) => {
      const target = { model: chain.model, source_id: source.id };
      return `<li class="relay-chain-source${source.enabled ? '' : ' relay-source-off'}">
        <div class="relay-chain-source-head">
          <span class="relay-order">${index + 1}</span>
          <strong>${escapeHtml(source.name)}</strong>
          ${source.enabled ? '' : '<span class="badge unavailable" data-i18n="relay-src-disabled">switched off</span>'}
          <span class="muted tiny">${source.kind === 'platform' ? '<span data-i18n="relay-src-kind-platform">platform</span>' : escapeHtml(source.base_url ?? '')} · <code>${escapeHtml(source.upstream_model)}</code>${source.kind === 'endpoint' ? ` · <span data-i18n="${source.has_key ? 'relay-src-has-key' : 'relay-src-no-key'}">${source.has_key ? 'key stored' : 'no key'}</span>` : ''}${source.min_balance_usd === null ? '' : ` · <span data-i18n="relay-src-line">stops at</span> ${usdWhole(source.min_balance_usd)}`}</span>
          <span class="relay-chain-actions">
            ${post('/relay/chain/source', { ...target, op: 'up' }, `<button type="submit" class="secondary tiny"${index === 0 ? ' disabled' : ''} data-i18n="relay-src-up">Earlier</button>`)}
            ${post('/relay/chain/source', { ...target, op: 'down' }, `<button type="submit" class="secondary tiny"${index === chain.sources.length - 1 ? ' disabled' : ''} data-i18n="relay-src-down">Later</button>`)}
            ${post('/relay/chain/source', { ...target, op: source.enabled ? 'disable' : 'enable' }, `<button type="submit" class="secondary tiny" data-i18n="${source.enabled ? 'relay-src-switch-off' : 'relay-src-switch-on'}">${source.enabled ? 'Switch off' : 'Switch on'}</button>`)}
            ${post('/relay/chain/source', { ...target, op: 'delete' }, '<button type="submit" class="danger tiny" data-i18n="relay-src-remove">Remove</button>', `Remove source ${source.name} from ${chain.model}?\n\nIts address and stored key are deleted with it.`)}
          </span>
        </div>
        <details><summary data-i18n="relay-src-edit">Change</summary>${relaySourceForm({ csrf, chain, source })}</details>
      </li>`;
    }).join('');
    return `<section class="relay-chain">
      <h3><code>${escapeHtml(chain.model)}</code>${chain.aliases.length ? ` <span class="muted tiny"><span data-i18n="relay-chain-also">also answers to</span> ${chain.aliases.map((alias) => `<code>${escapeHtml(alias)}</code>`).join(' ')}</span>` : ''}</h3>
      ${chain.sources.length ? `<ol class="relay-chain-sources">${sources}</ol>` : '<p class="muted" data-i18n="relay-chain-empty">No source yet: the chain does nothing until it has one.</p>'}
      <details><summary data-i18n="relay-src-add">Add a source</summary>${relaySourceForm({ csrf, chain })}</details>
      <details><summary data-i18n="relay-chain-rename">Names</summary>
        <form method="post" action="/relay/chain" class="stack" autocomplete="off">
          <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
          <input type="hidden" name="op" value="save">
          <input type="hidden" name="previous_model" value="${escapeHtml(chain.model)}">
          <label><span data-i18n="relay-chain-model">Model name clients use</span>
            <input name="model" required maxlength="128" value="${escapeHtml(chain.model)}"></label>
          <label><span data-i18n="relay-chain-aliases">Other names for the same model (space separated)</span>
            <input name="aliases" maxlength="1200" value="${escapeHtml(chain.aliases.join(' '))}"></label>
          <button type="submit" data-i18n="relay-save">Save</button>
        </form>
        ${post('/relay/chain', { op: 'delete', model: chain.model }, '<button type="submit" class="danger" data-i18n="relay-chain-delete">Delete this chain</button>', `Delete the chain ${chain.model} and its ${chain.sources.length} source(s)?\n\nThe name goes back to the allowed list and the platform.`)}
      </details>
    </section>`;
  }).join('');
  return `<article class="card" id="relay-chains">
      <details${open ? ' open' : ''}>
        <summary data-i18n="relay-chains-heading">Source chains: one model from several sources</summary>
        <p class="muted tiny" data-i18n="relay-chains-hint">A chain gives a model one name and an ordered list of sources. Every turn goes to the first source that is switched on, configured and above its balance line; if that source fails before answering, it is rested for a while and the turn is retried on the next. A conversation moved to a later source stays there for 30 minutes. A chain's name takes precedence over the allowed list above.</p>
        ${open && error ? `<div class="notice error">${escapeHtml(error)}</div>` : ''}
        ${chainBlocks}
        <details${chains.length ? '' : ' open'}><summary data-i18n="relay-chain-new">New chain</summary>
          <form method="post" action="/relay/chain" class="stack" autocomplete="off">
            <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
            <input type="hidden" name="op" value="save">
            <label><span data-i18n="relay-chain-model">Model name clients use</span>
              <input name="model" required maxlength="128" placeholder="deepseek-v4-flash"></label>
            <label><span data-i18n="relay-chain-aliases">Other names for the same model (space separated)</span>
              <input name="aliases" maxlength="1200" placeholder="DeepSeek-V4.1-Flash"></label>
            <button type="submit" data-i18n="relay-chain-create">Create</button>
          </form>
        </details>
      </details>
    </article>`;
}

/**
 * The third-party models page: what the platform offers and at what price,
 * which models members may use and how, how each source is doing, and what
 * has been spent.
 */
export function relayView({
  settings,
  catalog,
  chains = [],
  sources = null,
  spend = null,
  // The month by hour and source (summarizeRelayDaily), for the charts.
  usage = null,
  // The chart bundle the metrics page uses; it draws this page's charts too.
  metricsAsset = null,
  csrf,
  gatewayBaseUrl,
  query = '',
  vendor = '',
  error = null,
  chainsOpen = false,
  nowMs = Date.now(),
  openMode = false,
}) {
  const rows = catalog?.rows ?? [];
  const byModel = new Map(rows.map((row) => [row.model, row]));
  const allowed = settings.allowed_models;
  const plaintext = typeof settings.base_url === 'string' && settings.base_url.startsWith('http://');
  const balance = catalog?.balance;
  const relayBase = `${gatewayBaseUrl.replace(/\/$/, '')}/relay/v1`;
  const supports = (row) => {
    // No price list yet (or the model left it): show every route rather than
    // telling members a model they were just given cannot be used.
    if (!row) return { claude: true, codex: true, python: true };
    const types = row.endpoints ?? [];
    // Measured on this platform: models listed as OpenAI-only still answer
    // the Anthropic and Responses routes, which the platform converts.
    const openai = types.includes('openai');
    return {
      claude: types.includes('anthropic') || openai,
      codex: types.includes('openai-response') || openai,
      python: openai || types.includes('openai-response'),
    };
  };
  /** A model the platform charges more for at some hours: by how much, and whether now. */
  const peakBadge = (row) => {
    if (!row || !(row.peak_multiplier > 1)) return '';
    const times = `×${Number(row.peak_multiplier.toFixed(2))}`;
    return relayPriceMultiplier(row, nowMs) > 1.001
      ? ` <span class="badge unhealthy"><span data-i18n="relay-peak-now" style="margin-left:0">peak price in effect</span><span>${times}</span></span>`
      : ` <span class="badge pending"><span data-i18n="relay-peak" style="margin-left:0">peak hours</span><span>${times}</span></span>`;
  };
  const allowForm = (model, allow) => `<form method="post" action="/relay/models" class="inline">
      <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
      <input type="hidden" name="model" value="${escapeHtml(model)}">
      <input type="hidden" name="op" value="${allow ? 'allow' : 'disallow'}">
      <button type="submit" class="${allow ? 'secondary' : 'danger'}" data-i18n="${allow ? 'relay-allow' : 'relay-disallow'}">${allow ? 'Allow' : 'Stop'}</button>
    </form>`;
  const usageCard = (model, { row, head, price }) => {
    const can = supports(row);
    const python = `from openai import OpenAI\n\nclient = OpenAI(\n    api_key=open(TOKEN_FILE).read().strip(),  # your device token\n    base_url="${relayBase}",\n)\nreply = client.chat.completions.create(\n    model="${model}",\n    messages=[{"role": "user", "content": "你好"}],\n)\nprint(reply.choices[0].message.content)`;
    return `<article class="card relay-model">
      <div class="relay-model-head">
        <h3><code>${escapeHtml(model)}</code></h3>
        ${head}
      </div>
      <div class="relay-price">${price}</div>
      <div class="relay-usage">
        <div><strong>Claude Code</strong> ${can.claude ? '' : '<span class="muted tiny" data-i18n="relay-unsupported">not supported</span>'}
          ${can.claude ? `<pre>claude --model ${escapeHtml(model)}</pre><div class="muted tiny" data-i18n="relay-claude-hint">Any device already on the gateway. Inside a session: /model ${escapeHtml(model)}</div>` : ''}</div>
        <div><strong>Codex</strong> ${can.codex ? '' : '<span class="muted tiny" data-i18n="relay-unsupported">not supported</span>'}
          ${can.codex ? `<pre>codex -m ${escapeHtml(model)}</pre><div class="muted tiny" data-i18n="relay-codex-hint">Any Codex device already on the gateway.</div>` : ''}</div>
        <div><strong>Python / OpenAI SDK</strong>
          <pre>${escapeHtml(python)}</pre><div class="muted tiny" data-i18n="relay-python-hint">Any device token works (the .token file the installer wrote). Base URL ends in /relay/v1; /chat/completions, /responses and /messages are all available.</div></div>
      </div>
    </article>`;
  };

  // A chain's name is usable whether or not it is on the allowed list, so it
  // is shown once, as a chain.
  const liveChains = chains.filter((chain) => chain.sources.some((source) => source.enabled));
  const chained = new Set(liveChains.flatMap((chain) => [chain.model, ...chain.aliases]));
  const chainCards = liveChains.map((chain) => usageCard(chain.model, {
    row: null,
    head: `<div class="muted tiny">${chain.aliases.length ? `<span data-i18n="relay-chain-also">also answers to</span> ${chain.aliases.map((alias) => `<code>${escapeHtml(alias)}</code>`).join(' ')} · ` : ''}<span data-i18n="relay-chain-served">served by</span> ${chain.sources.filter((source) => source.enabled).map((source) => escapeHtml(source.name)).join(' → ')}</div>`,
    price: '<span class="muted tiny" data-i18n="relay-chain-price">Priced by whichever source serves the turn; see the sources table above.</span>',
  }));
  const allowedCards = allowed.filter((model) => !chained.has(model)).map((model) => {
    const row = byModel.get(model);
    return usageCard(model, {
      row,
      head: `<div class="muted tiny">${escapeHtml(row?.vendor ?? '')}</div>${allowForm(model, false)}`,
      price: `<span data-i18n="relay-input">Input</span> ${perMillion(row?.input_usd_per_m)} · <span data-i18n="relay-output">Output</span> ${perMillion(row?.output_usd_per_m)} · <span data-i18n="relay-cached">Cached input</span> ${perMillion(row?.cached_input_usd_per_m)} <span class="muted tiny" data-i18n="relay-per-million">per million tokens</span>${row?.placeholder ? ' <span class="badge unhealthy" data-i18n="relay-placeholder">placeholder price</span>' : ''}${peakBadge(row)}`,
    });
  });
  const modelCards = [...chainCards, ...allowedCards].join('')
    || '<p class="muted" data-i18n="relay-none-allowed">No model is allowed yet. Pick one in the catalog below.</p>';

  const sourcesSection = sources && (sources.chains.length || sources.others.length) ? (() => {
    // Over an hour the total is the hourly rate; only the other windows need both.
    const context = { nowMs, catalogRow: (model) => byModel.get(model) ?? null, windowTotal: sources.window !== '1h' };
    const windows = Object.entries(RELAY_WINDOW_LABELS).map(([key, [i18n, label]]) => `<a href="/relay?window=${key}#relay-sources" class="relay-window${key === sources.window ? ' active' : ''}"${key === sources.window ? ' aria-current="true"' : ''} data-i18n="${i18n}">${label}</a>`).join('');
    const chainTables = sources.chains.map((chain) => `<h3><code>${escapeHtml(chain.model)}</code>${chain.aliases.length ? ` <span class="muted tiny"><span data-i18n="relay-chain-also">also answers to</span> ${chain.aliases.map((alias) => `<code>${escapeHtml(alias)}</code>`).join(' ')}</span>` : ''}</h3>
      ${chain.sources.length ? relaySourceTable(chain.sources, context) : '<p class="muted" data-i18n="relay-chain-empty">No source yet: the chain does nothing until it has one.</p>'}`).join('');
    return `<article class="card" id="relay-sources">
      <div class="relay-sources-head">
        <h2 data-i18n="relay-sources-heading">Sources: speed and spend</h2>
        <nav class="relay-windows" aria-label="Window">${windows}</nav>
      </div>
      <p class="muted tiny" data-i18n="relay-sources-hint">Measured from the turns that actually went through this gateway; nothing probes a source, so a source nobody used shows no figures. First byte is the wait for the response to begin, whole turn is until it ends, output speed is the median of streamed turns. Spend is estimated from recorded tokens at each source's price; balance is the platform key's own reading.</p>
      ${chainTables}
      ${sources.others.length ? `${sources.chains.length ? '<h3 data-i18n="relay-sources-other">Sources outside any chain</h3>' : ''}${relaySourceTable(sources.others, context)}` : ''}
      <p class="muted tiny">${sources.at_ms ? `<span data-i18n="relay-sources-read">Figures read</span> ${timeHtml(sources.at_ms)}` : '<span data-i18n="relay-sources-unread">No figures could be read yet.</span>'}</p>
    </article>`;
  })() : '';

  const spendSection = spend ? (() => {
    const cells = (entry) => `<td>${entry.requestCount.toLocaleString('en-US')}</td><td>${tokenCount(entry.inputTokens)}</td><td>${tokenCount(entry.cachedTokens)}</td><td>${tokenCount(entry.outputTokens)}</td><td>${usd(entry.costUsd)}</td>`;
    const modelRows = spend.models.map((entry) => `<tr><td><code>${escapeHtml(entry.model ?? '—')}</code></td>${cells(entry)}</tr>`).join('');
    const deviceRows = spend.devices.map((entry) => `<tr><td>${escapeHtml(entry.label)}</td><td><code>${escapeHtml(entry.model ?? '—')}</code></td>${cells(entry)}</tr>`).join('');
    const heads = '<th data-i18n="relay-requests">Requests</th><th data-i18n="relay-input">Input</th><th data-i18n="relay-cached">Cached input</th><th data-i18n="relay-output">Output</th><th data-i18n="relay-cost">Est. cost</th>';
    return `<article class="card">
      <h2 data-i18n="relay-spend-heading">Spend through the gateway</h2>
      <p class="muted tiny"><span data-i18n="relay-spend-window">Last 30 days, estimated from recorded tokens at the price of the source that served each turn: cached input at its own price, peak hours at theirs.</span> <span data-i18n="relay-spend-total">Total</span>: <strong>${usd(spend.totalUsd)}</strong></p>
      ${spend.models.length ? `<div class="table-wrap"><table><thead><tr><th data-i18n="relay-model">Model</th>${heads}</tr></thead><tbody>${modelRows}</tbody></table></div>
      <details class="relay-spend-devices"><summary><span data-i18n="relay-spend-by-device">By device</span> <span class="muted tiny">(${spend.devices.length})</span></summary>
      <div class="table-wrap"><table><thead><tr><th data-i18n="relay-device">Device</th><th data-i18n="relay-model">Model</th>${heads}</tr></thead><tbody>${deviceRows}</tbody></table></div></details>`
        : '<p class="muted" data-i18n="relay-spend-none">No third-party turns yet.</p>'}
    </article>`;
  })() : '';

  // One tile per source, in the order turns try them: what it carried and
  // cost this month and what it has left. The paid source with its own
  // address is the one the money now goes to, so it is marked as the main one.
  const chainRows = [];
  for (const chain of sources?.chains ?? []) {
    for (const row of chain.sources) if (!chainRows.some((entry) => entry.alias === row.alias)) chainRows.push({ ...row, chainModel: chain.model });
  }
  const usageOf = (alias) => usage?.sources.find((entry) => entry.alias === alias) ?? null;
  const mainAlias = chainRows.find((row) => row.source?.kind === 'endpoint' && (usageOf(row.alias)?.totals.cost ?? 0) > 0)?.alias ?? null;
  const tile = (row) => {
    const used = usageOf(row.alias);
    const totals = used?.totals;
    const failRate = totals?.requests ? totals.failures / totals.requests : null;
    const state = row.state;
    const role = !state ? '' : !state.enabled
      ? '<span class="badge unavailable" data-i18n="relay-src-disabled">switched off</span>'
      : state.cooling_until_ms
        ? '<span class="badge pending" data-i18n="relay-src-cooling">resting after a failure</span>'
        : row.first
          ? '<span class="badge healthy" data-i18n="relay-src-first">first choice now</span>'
          : '<span class="badge stored" data-i18n="relay-src-standby">standby</span>';
    const balanceForm = row.source?.kind === 'endpoint' && !used?.free
      ? `<form method="post" action="/relay/chain/source" class="relay-balance-form">
          <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
          <input type="hidden" name="op" value="balance">
          <input type="hidden" name="model" value="${escapeHtml(row.chainModel)}">
          <input type="hidden" name="source_id" value="${escapeHtml(row.source.id)}">
          <input name="balance_usd" inputmode="decimal" maxlength="14" placeholder="$" aria-label="Balance in dollars">
          <button type="submit" class="secondary" data-i18n="relay-balance-set">Set current balance</button>
        </form>`
      : '';
    let balance = '';
    if (used?.free) {
      balance = `<div><span data-i18n="relay-tile-free">No charge.</span> <span data-i18n="relay-tile-saved">Saved this month</span>: <strong>${usd(totals?.saved)}</strong> <span class="muted tiny">(<span data-i18n="relay-tile-saved-at">at the price of</span> ${escapeHtml(used.reference_name ?? '—')})</span></div>`;
    } else if (row.balance?.anchored) {
      const anchored = row.balance.anchored;
      balance = `<div><span data-i18n="relay-tile-balance-est">Estimated balance</span>: <span class="relay-big">${usdWhole(row.balance.remaining_usd)}</span></div>
        ${row.balance.hours_left === null ? '' : `<div class="muted tiny"><span data-i18n="relay-src-runs-out">runs out in about</span> ${compactDuration(row.balance.hours_left * 3_600_000)} (${usd(row.balance.burn_usd_per_hour)}/h)</div>`}
        <div class="muted tiny">${usdWhole(anchored.usd)} <span data-i18n="relay-tile-anchor-at">set</span> ${timeHtml(anchored.at_ms)} · <span data-i18n="relay-tile-spent-since">spent since</span> ${usd(anchored.spent_usd)}${anchored.incomplete ? ' · <span data-i18n="relay-tile-anchor-old">over 30 days ago, set it again</span>' : ''}</div>`;
    } else if (row.balance) {
      balance = `<div><span data-i18n="relay-src-balance">Balance</span>: <span class="relay-big">${usdWhole(row.balance.remaining_usd)}</span></div>
        ${row.balance.line_usd === null ? '' : `<div class="muted tiny"><span data-i18n="relay-src-line">stops at</span> ${usdWhole(row.balance.line_usd)}</div>`}`;
    } else if (row.source?.kind === 'endpoint') {
      balance = '<div class="muted" data-i18n="relay-tile-balance-unknown">Balance unknown: this source has no balance API. Enter what its dashboard shows.</div>';
    }
    return `<section class="relay-tile${row.alias === mainAlias ? ' is-main' : ''}">
      <h3>${row.order ? `<span class="relay-order">${row.order}</span>` : ''}${escapeHtml(row.name)} ${role}</h3>
      <div class="muted tiny"><span data-i18n="relay-tile-month">Last 30 days</span>: ${(totals?.requests ?? 0).toLocaleString('en-US')} <span data-i18n="relay-requests">Requests</span>${failRate === null ? '' : ` · <span data-i18n="relay-src-errors">Failed</span> ${relayShare(failRate)}`}${used?.free ? '' : ` · <span data-i18n="relay-cost">Est. cost</span> ${usd(totals?.cost)}`}</div>
      ${balance}
      ${balanceForm}
    </section>`;
  };
  const overview = chainRows.length ? `<div class="relay-overview">${chainRows.map(tile).join('')}</div>` : '';

  // Drawn in the browser, so days are cut in the reader's time zone; the
  // table below is what a page without scripting shows.
  const usageSection = usage && usage.hours.length ? (() => {
    const fallback = usage.sources.filter((entry) => entry.totals.requests).map((entry) => `<tr><td>${escapeHtml(entry.name)}</td><td>${entry.totals.requests.toLocaleString('en-US')}</td><td>${entry.totals.requests ? relayShare(entry.totals.failures / entry.totals.requests) : '—'}</td><td>${tokenCount(entry.totals.input)}</td><td>${tokenCount(entry.totals.cached)}</td><td>${tokenCount(entry.totals.output)}</td><td>${entry.free ? '—' : usd(entry.totals.cost)}</td><td>${entry.free ? usd(entry.totals.saved) : '—'}</td></tr>`).join('');
    const data = JSON.stringify({ sources: usage.sources.map(({ alias, name, free, reference_name }) => ({ alias, name, free, reference: reference_name })), hours: usage.hours, from: usage.from_ms, to: usage.to_ms });
    return `<article class="card" id="relay-usage">
      <div class="relay-chart-head">
        <h2 data-i18n="relay-usage-heading">Usage by source, last 30 days</h2>
        <div class="relay-metric" data-relay-usage-metric hidden>
          <button type="button" class="secondary" data-metric="cost" aria-pressed="true" data-i18n="relay-cost">Est. cost</button>
          <button type="button" class="secondary" data-metric="tokens" aria-pressed="false" data-i18n="relay-usage-tokens">Tokens</button>
          <button type="button" class="secondary" data-metric="requests" aria-pressed="false" data-i18n="relay-requests">Requests</button>
        </div>
      </div>
      <p class="muted tiny" data-i18n="relay-usage-hint">Each day split by the source that served the turns, in the time zone chosen at the top of the page. Cost is estimated from recorded tokens at each source's price; a source that costs nothing adds no cost.</p>
      <div class="relay-chart" data-relay-usage-chart hidden></div>
      <div class="relay-chart-head" style="margin-top:22px"><h3 data-i18n="relay-saved-heading">What the free source saved</h3></div>
      <p class="muted tiny" data-i18n="relay-saved-hint">Tokens served by a source that costs nothing, priced at the first paid source in its chain: what those turns would have cost there. Bars are per day, the line is the running total.</p>
      <p class="relay-saved-total" data-relay-saved-total></p>
      <div class="relay-chart" data-relay-saved-chart hidden></div>
      <details class="relay-usage-days" style="margin-top:12px"><summary data-i18n="relay-usage-days">Day by day</summary><div class="table-wrap" data-relay-usage-table></div></details>
      <div class="table-wrap" data-relay-usage-fallback><table>
        <thead><tr><th data-i18n="relay-src-source">Source</th><th data-i18n="relay-requests">Requests</th><th data-i18n="relay-src-errors">Failed</th><th data-i18n="relay-input">Input</th><th data-i18n="relay-cached">Cached input</th><th data-i18n="relay-output">Output</th><th data-i18n="relay-cost">Est. cost</th><th data-i18n="relay-saved-col">Saved</th></tr></thead>
        <tbody>${fallback}</tbody>
      </table></div>
      <script type="application/json" data-relay-usage-data>${data.replace(/</g, '\\u003c')}</script>
    </article>`;
  })() : '';

  const needle = query.trim().toLowerCase();
  const vendors = [...new Set(rows.map((row) => row.vendor).filter(Boolean))].sort();
  const shown = rows.filter((row) => (!needle || row.model.toLowerCase().includes(needle))
    && (!vendor || row.vendor === vendor));
  const catalogRows = shown.map((row) => {
    const isAllowed = allowed.includes(row.model);
    const price = row.per_call_usd !== null
      ? `<td colspan="3">${usd(row.per_call_usd, 4)} <span class="muted tiny" data-i18n="relay-per-call">per call</span></td>`
      : `<td>${perMillion(row.input_usd_per_m)}</td><td>${perMillion(row.output_usd_per_m)}</td><td>${perMillion(row.cached_input_usd_per_m)}</td>`;
    return `<tr class="${isAllowed ? 'relay-allowed' : ''}${row.placeholder ? ' relay-placeholder' : ''}">
      <td><code>${escapeHtml(row.model)}</code>${isAllowed ? ' <span class="badge healthy" data-i18n="relay-allowed-badge">allowed</span>' : ''}${row.placeholder ? ' <span class="badge unhealthy" data-i18n="relay-placeholder">placeholder price</span>' : ''}${peakBadge(row)}</td>
      <td>${escapeHtml(row.vendor || '—')}</td>
      ${price}
      <td class="muted tiny">${escapeHtml(row.endpoints.join(' / '))}</td>
      <td>${isAllowed ? allowForm(row.model, false) : allowForm(row.model, true)}</td>
    </tr>`;
  }).join('');

  const settingsForm = `<form method="post" action="/relay/settings" class="stack" autocomplete="off">
      <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
      <label><span data-i18n="relay-platform-name">Platform name</span>
        <input name="name" required maxlength="64" value="${escapeHtml(settings.name ?? '')}" placeholder="boyue"></label>
      <label><span data-i18n="relay-platform-url">Platform address</span>
        <input name="base_url" required maxlength="300" value="${escapeHtml(settings.base_url ?? '')}" placeholder="https://example.com/v1"></label>
      <label><span data-i18n="relay-platform-key">Platform API key${settings.has_key ? ' (leave empty to keep the stored one)' : ''}</span>
        <input name="api_key" type="password" autocomplete="off" maxlength="512" ${settings.has_key ? '' : 'required'}></label>
      <button type="submit" data-i18n="relay-save">Save</button>
    </form>`;

  return layout('Third-party models', `
    ${RELAY_SOURCE_STYLES}
    <section class="stack" data-relay-page>
      <article class="card">
        <h1 data-i18n="relay-heading">Third-party models</h1>
        <p class="muted" data-i18n="relay-intro-sources">Models from other providers, run through this gateway with the device you already have. Each turn goes to the first source of its chain that can take it and is billed there; every turn is recorded below.</p>
        ${error && !chainsOpen ? `<div class="notice error">${escapeHtml(error)}</div>` : ''}
        ${overview}
        ${!settings.base_url && !chainRows.length ? '<div class="notice" data-i18n="relay-not-configured">No platform is configured yet. Fill in the settings at the bottom of this page.</div>' : ''}
      </article>
      ${sourcesSection}
      ${usageSection}
      <article class="card">
        <h2 data-i18n="relay-allowed-heading">Allowed models</h2>
        <div class="relay-models">${modelCards}</div>
      </article>
      ${spendSection}
      ${relayChainSettings({ chains, csrf, open: chainsOpen, error })}
      <article class="card">
        <h2><span data-i18n="relay-catalog-heading">All models on the platform</span> <span class="muted tiny">(${shown.length}/${rows.length})</span></h2>
        <p class="muted tiny" data-i18n="relay-catalog-hint">Dollars per million tokens, from the platform's own price list at the cheapest group it offers the model in. A placeholder price is the platform's default for a model it has not priced; what it actually bills may differ. A model marked with peak hours is billed that many times more during them; the table shows the off-peak price.</p>
        <form method="get" action="/relay" class="relay-filter">
          <input name="q" value="${escapeHtml(query)}" placeholder="deepseek, kimi, glm…" aria-label="Search models">
          <select name="vendor" aria-label="Vendor"><option value="" data-i18n="relay-all-vendors">All vendors</option>${vendors.map((name) => `<option value="${escapeHtml(name)}"${name === vendor ? ' selected' : ''}>${escapeHtml(name)}</option>`).join('')}</select>
          <button type="submit" class="secondary" data-i18n="relay-filter">Filter</button>
        </form>
        <div class="table-wrap"><table class="relay-catalog">
          <thead><tr><th data-i18n="relay-model">Model</th><th data-i18n="relay-vendor">Vendor</th><th data-i18n="relay-input">Input</th><th data-i18n="relay-output">Output</th><th data-i18n="relay-cached">Cached input</th><th data-i18n="relay-endpoints">Endpoints</th><th></th></tr></thead>
          <tbody>${catalogRows || '<tr><td colspan="7" class="empty" data-i18n="relay-catalog-empty">Nothing to show.</td></tr>'}</tbody>
        </table></div>
        ${catalog?.fetched_at ? `<p class="muted tiny"><span data-i18n="relay-catalog-updated">Price list read</span> ${timeHtml(catalog.fetched_at)}</p>` : ''}
      </article>
      <article class="card">
        <details${settings.base_url ? '' : ' open'}>
          <summary><span data-i18n="relay-settings">Platform settings</span>${settings.name ? ` <span class="muted tiny">(${escapeHtml(settings.name)})</span>` : ''}</summary>
          ${settings.base_url ? `<p><span data-i18n="relay-platform">Platform</span>: <strong>${escapeHtml(settings.name ?? '')}</strong> <span class="muted tiny">${escapeHtml(settings.base_url)}</span></p>` : ''}
          ${plaintext ? '<div class="notice error" data-i18n="relay-plaintext">This platform is reached over plain HTTP: the platform key and every prompt cross the internet unencrypted between this server and the platform. Do not send anything sensitive.</div>' : ''}
          ${balance ? `<p><span data-i18n="relay-balance">Platform key spend</span>: <strong>${usd(balance.used_usd)}</strong> / ${usd(balance.limit_usd, 0)}${Number.isFinite(balance.remaining_usd) ? ` · <span data-i18n="relay-balance-left">left</span> <strong>${usdWhole(balance.remaining_usd)}</strong>` : ''} <span class="muted tiny">(${timeHtml(balance.fetched_at)})</span></p>` : ''}
          ${catalog?.error && catalog.error !== 'not_configured' ? `<div class="notice error"><span data-i18n="relay-catalog-error">The price list could not be refreshed</span>: ${escapeHtml(catalog.error)}</div>` : ''}
          ${settingsForm}
        </details>
      </article>
    </section>
  `, { openMode, activeTab: 'relay', metricsAsset });
}

const GUEST_PROVIDER_LABELS = Object.freeze({ claude: 'Claude', codex: 'Codex' });

/**
 * Guest keys: which accounts guests may use, issuing a key with a dollar
 * allowance, and what each key has spent. Administrators only.
 */
export function guestsView({
  accounts = [],
  keys = [],
  csrf,
  error = null,
  publicGuest = null,
  relayModels = [],
  openMode = false,
} = {}) {
  const byId = new Map(accounts.map((account) => [account.id, account]));
  // A dropdown of checkboxes: works with no script, and each box is its own
  // form field, so the server reads every ticked one. The console script only
  // keeps the chips in the closed box in step with the ticks, and closes the
  // panel on a click elsewhere.
  const relayOptions = (selected) => [...new Set([...relayModels, ...selected])].map((model, index) => `<label class="guest-option">
          <input type="checkbox" name="relay_model__${index}" value="${escapeHtml(model)}"${selected.includes(model) ? ' checked' : ''}>
          <span class="guest-option-name">${escapeHtml(model)}</span>${relayModels.includes(model) ? '' : ' <span class="pill out" data-i18n="guest-relay-gone">no longer enabled</span>'}
        </label>`).join('');
  const relayPicker = (selected = []) => {
    if (!relayModels.length && !selected.length) return '<p class="muted tiny" data-i18n="guest-relay-none">No third-party model is enabled on this console.</p>';
    return `<details class="guest-multi" data-guest-multi>
        <summary class="guest-multi-trigger">
          <span class="guest-multi-placeholder" data-i18n="guest-relay-pick"${selected.length ? ' hidden' : ''}>Choose third-party models</span>
          <span class="guest-multi-chips" data-guest-multi-chips>${selected.map((model) => `<span class="guest-chip">${escapeHtml(model)}</span>`).join('')}</span>
        </summary>
        <div class="guest-multi-panel">${relayOptions(selected)}</div>
      </details>`;
  };
  const alias = (id) => byId.get(id)?.alias ?? '—';
  const pool = accounts.filter((account) => account.guest_pool);
  const activeKeys = keys.filter((key) => !key.revoked_at);
  const keysOn = (accountId) => activeKeys.filter((key) => Object.values(key.devices)
    .some((device) => !device.revoked && (device.home_account_id === accountId || device.account_id === accountId))).length;

  const poolRows = accounts.map((account) => {
    const chain = account.failover?.enabled && account.failover.backup_account_ids.length
      ? account.failover.backup_account_ids.map((id) => escapeHtml(alias(id))).join(' → ')
      : '<span class="muted" data-i18n="guest-pool-no-chain">no backups</span>';
    const visibility = !account.guest_pool
      ? '<span class="muted">—</span>'
      : account.restriction?.enabled
        ? '<span class="pill ok" data-i18n="guest-pool-private">Guests only</span>'
        : '<span class="pill low" data-i18n="guest-pool-shared">Shared with members</span>';
    return `<tr>
      <td><strong>${escapeHtml(account.alias)}</strong><div class="muted tiny">${escapeHtml(GUEST_PROVIDER_LABELS[account.provider] ?? account.provider)} · ${statusBadge(account.status)}</div></td>
      <td>${account.guest_pool ? '<span class="pill ok" data-i18n="guest-pool-open">Open to guests</span>' : '<span class="pill" data-i18n="guest-pool-closed">Closed</span>'}</td>
      <td>${visibility}</td>
      <td class="tiny">${chain}</td>
      <td>${keysOn(account.id)}</td>
      <td><form method="post" action="/guests/pool" class="inline">
        <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
        <input type="hidden" name="account_id" value="${escapeHtml(account.id)}">
        <input type="hidden" name="enabled" value="${account.guest_pool ? '0' : '1'}">
        <button type="submit" class="${account.guest_pool ? 'danger' : 'secondary'} guest-small" data-i18n="${account.guest_pool ? 'guest-pool-close' : 'guest-pool-add'}">${account.guest_pool ? 'Close to guests' : 'Open to guests'}</button>
      </form></td>
    </tr>`;
  }).join('');

  const accountSelect = (provider) => {
    const options = pool.filter((account) => account.provider === provider);
    return `<label><span>${GUEST_PROVIDER_LABELS[provider]} <span data-i18n="guest-create-account">account</span></span>
      <select name="${provider}_account_id"${options.length ? '' : ' disabled'}>
        <option value="" data-i18n="guest-create-no-provider">Not available on this key</option>
        ${options.map((account) => `<option value="${escapeHtml(account.id)}">${escapeHtml(account.alias)}</option>`).join('')}
      </select>
    </label>`;
  };

  const keyRows = keys.map((key) => {
    const revoked = Boolean(key.revoked_at);
    const remaining = key.budget_micro_usd - key.spent_micro_usd;
    const exhausted = !revoked && remaining <= 0;
    const status = revoked
      ? '<span class="pill out" data-i18n="guest-status-revoked">Revoked</span>'
      : exhausted
        ? '<span class="pill out" data-i18n="guest-status-exhausted">Allowance used up</span>'
        : '<span class="pill ok" data-i18n="guest-status-active">Active</span>';
    const publicPill = key.public_access
      ? ' <span class="pill moved" data-i18n="guest-public-on">Public</span>'
      : '';
    const publicToggle = `<form method="post" action="/guests/${encodeURIComponent(key.id)}/public" class="inline">
        <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
        <input type="hidden" name="enabled" value="${key.public_access ? '0' : '1'}">
        <button type="submit" class="secondary guest-small" data-i18n="${key.public_access ? 'guest-public-close' : 'guest-public-open'}">${key.public_access ? 'Tailnet only' : 'Allow public use'}</button>
      </form>`;
    const routes = GUEST_PROVIDERS.filter((provider) => key.devices[provider]).map((provider) => {
      const device = key.devices[provider];
      const moved = device.account_id && device.account_id !== device.home_account_id
        ? ` → ${escapeHtml(alias(device.account_id))} <span class="pill moved" data-i18n="guest-on-backup">on a backup</span>`
        : '';
      return `<div class="tiny">${GUEST_PROVIDER_LABELS[provider]}: ${escapeHtml(alias(device.home_account_id))}${moved}${device.revoked && !revoked ? ' <span class="pill out" data-i18n="guest-device-revoked">device revoked</span>' : ''}</div>`;
    }).join('');
    const relayList = key.relay_models ?? [];
    const relayRow = relayList.length
      ? `<div class="guest-row-models"><span class="muted tiny" data-i18n="guest-relay-short">Third-party</span> ${relayList.map((model) => `<span class="guest-chip">${escapeHtml(model)}</span>`).join(' ')}</div>`
      : '';
    const relayEdit = revoked || (!relayModels.length && !relayList.length) ? '' : `<details class="guest-relay-edit">
        <summary class="guest-link" data-i18n="${relayList.length ? 'guest-relay-edit' : 'guest-relay-add'}">${relayList.length ? 'Change third-party models' : 'Add third-party models'}</summary>
        <form method="post" action="/guests/${encodeURIComponent(key.id)}/relay-models" class="guest-relay-edit-form">
          <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
          <div class="guest-relay-edit-list">${relayOptions(relayList)}</div>
          <button type="submit" class="secondary guest-small" data-i18n="guest-relay-save">Save models</button>
        </form>
      </details>`;
    const lastSeen = Object.values(key.devices)
      .map((device) => device.last_seen_at)
      .filter(Boolean)
      .sort()
      .at(-1) ?? null;
    const confirm = `Revoke guest key ${key.name}? It stops working at once and cannot be restored.`;
    const rotateConfirm = `Give ${key.name} a new key? The current key stops working at once; the allowance, spend and models stay.\n给 ${key.name} 换一个新 Key？当前的 Key 会立即失效，额度、花费和模型保持不变。`;
    const tokenActions = `<div class="guest-token-actions">
        ${key.token_viewable ? `<form method="post" action="/guests/${encodeURIComponent(key.id)}/token" class="inline">
          <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
          <button type="submit" class="guest-small" data-i18n="guest-token-view">View key</button>
        </form>` : ''}
        <form method="post" action="/guests/${encodeURIComponent(key.id)}/rotate" class="inline" data-confirm="${escapeHtml(rotateConfirm)}">
          <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
          <button type="submit" class="secondary guest-small" data-i18n="guest-token-rotate">New key</button>
        </form>
      </div>${key.token_viewable ? '' : '<div class="muted tiny" data-i18n="guest-token-legacy">Issued before keys were kept: it cannot be shown again. “New key” replaces it with one that can.</div>'}`;
    return `<tr${revoked ? ' class="guest-revoked"' : ''}>
      <td><strong>${escapeHtml(key.name)}</strong>${key.note ? `<div class="muted tiny">${escapeHtml(key.note)}</div>` : ''}<div class="muted tiny">${timeHtml(key.created_at)}${key.created_by ? ` · ${escapeHtml(key.created_by)}` : ''}</div></td>
      <td>${routes || (relayList.length ? '' : '—')}${relayRow}${relayEdit}</td>
      <td>${escapeHtml(formatMicroUsd(key.budget_micro_usd))}${key.topups.length ? `<div class="muted tiny">${key.topups.length} <span data-i18n="guest-topups">top-ups</span></div>` : ''}</td>
      <td>${escapeHtml(formatMicroUsd(key.spent_micro_usd))}<div class="muted tiny">Claude ${escapeHtml(formatMicroUsd(key.spent_by_provider.claude))} · Codex ${escapeHtml(formatMicroUsd(key.spent_by_provider.codex))}${key.spent_by_provider.relay || (key.relay_models ?? []).length ? ` · <span data-i18n="guest-relay-short">Third-party</span> ${escapeHtml(formatMicroUsd(key.spent_by_provider.relay))}` : ''}</div></td>
      <td><strong>${escapeHtml(formatMicroUsd(Math.max(0, remaining)))}</strong></td>
      <td>${Number(key.requests).toLocaleString('en-US')}<div class="muted tiny">${timeHtml(key.last_charged_at ?? lastSeen)}</div></td>
      <td>${status}${publicPill}</td>
      <td>${revoked ? `<span class="muted tiny">${timeHtml(key.revoked_at)}${key.revoked_by ? ` · ${escapeHtml(key.revoked_by)}` : ''}</span>` : `<div class="guest-actions">${tokenActions}<form method="post" action="/guests/${encodeURIComponent(key.id)}/top-up" class="inline guest-topup">
        <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
        <input name="amount" required inputmode="decimal" pattern="\\$?[0-9]{1,7}(\\.[0-9]{1,6})?" maxlength="16" autocomplete="off" aria-label="Top-up amount in US dollars" data-placeholder-en="USD" data-placeholder-zh="美元" placeholder="USD">
        <button type="submit" class="secondary guest-small" data-i18n="guest-top-up">Top up</button>
      </form>
      ${publicToggle}
      <form method="post" action="/guests/${encodeURIComponent(key.id)}/revoke" class="inline" data-confirm="${escapeHtml(confirm)}">
        <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
        <button type="submit" class="danger guest-small" data-i18n="guest-revoke">Revoke</button>
      </form></div>`}</td>
    </tr>`;
  }).join('');


  const publicSetup = publicGuest ? publicGuestSetup(publicGuest) : null;
  const publicCard = `<article class="card stack" id="guest-public">
        <div>
          <h2 data-i18n="guest-public-heading">Public guest entrance</h2>
          <p class="muted" data-i18n="guest-public-intro">Guest keys normally work only inside the tailnet. A key marked for public use also works at the address below, from anywhere, but only together with the shared passphrase. Member devices never work there.</p>
        </div>
        ${publicGuest ? `<dl class="guest-public-facts">
          <dt data-i18n="guest-public-address">Address</dt><dd><code>${escapeHtml(publicGuest.url)}</code></dd>
          <dt data-i18n="guest-public-passphrase">Passphrase</dt><dd><code>${escapeHtml(publicGuest.passphrase)}</code> <span class="muted tiny"><span data-i18n="guest-public-header">sent in the header</span> <code>${escapeHtml(PUBLIC_GUEST_PASSPHRASE_HEADER_DISPLAY)}</code></span></dd>
        </dl>
        <details>
          <summary data-i18n="guest-public-template">Settings for a public guest (replace &lt;KEY&gt; with their key)</summary>
          <h3>Claude Code</h3>
          <pre>${escapeHtml(publicSetup.claude)}</pre>
          <h3>Codex · ~/.codex/config.toml</h3>
          <pre>${escapeHtml(publicSetup.codexConfig)}</pre>
          <pre>${escapeHtml(publicSetup.codexEnv)}</pre>
        </details>` : '<p class="notice" data-i18n="guest-public-off">The public entrance is off on this server. It is turned on with CREDENTIAL_CONSOLE_PUBLIC_GUEST_PORT, _URL and _PASSPHRASE.</p>'}
      </article>`;

  return layout('Guest keys', `
    <section class="stack" data-guests-page>
      <style>
      .guest-small{width:auto;min-height:0;padding:6px 14px;font-size:12px;flex:0 0 auto}
      .guest-actions{display:grid;gap:6px;justify-items:start}
      .guest-actions form{margin:0}
      .guest-token-actions{display:flex;flex-wrap:wrap;gap:6px}
      @media (max-width:800px){[data-guests-page] .table-wrap .guest-actions .guest-token-actions{display:grid;grid-template-columns:repeat(auto-fit,minmax(0,1fr))}}
      .guest-topup{display:flex;gap:6px;align-items:center}
      .guest-topup input{width:96px;flex:0 0 auto;min-height:0;margin:0;padding:6px 10px}
      @media (max-width:800px){
        .guest-actions{justify-items:stretch}
        /* Beats the card layout's "every control in the last cell is full
           width", which squeezed the amount box to nothing beside its button. */
        [data-guests-page] .table-wrap .guest-actions .guest-topup{display:grid;grid-template-columns:minmax(0,1fr) auto}
        [data-guests-page] .table-wrap .guest-actions .guest-topup input[name="amount"]{width:100%}
        [data-guests-page] .table-wrap .guest-actions .guest-topup button.guest-small{width:auto}
      }
      .guest-revoked td{opacity:.55}
      .guest-public-facts{display:grid;grid-template-columns:max-content 1fr;gap:6px 14px;margin:0}
      .guest-public-facts dt{color:var(--muted)}
      .guest-public-facts dd{margin:0}
      /* The console styles every input as a full-width text box; a checkbox here is just a checkbox. */
      [data-guests-page] input[type="checkbox"]{width:18px;height:18px;min-height:0;margin:0;padding:0;flex:0 0 18px;border-radius:4px;accent-color:var(--green);cursor:pointer}
      .guest-field{margin-bottom:12px}
      .guest-field-label{display:block;font-weight:700;font-size:13px;margin-bottom:6px}
      .guest-multi{position:relative}
      .guest-multi-trigger{list-style:none;position:relative;display:flex;align-items:center;flex-wrap:wrap;gap:6px;min-height:44px;padding:7px 40px 7px 12px;border:1px solid #c7d0c7;border-radius:10px;background:#fff;cursor:pointer;font-weight:400;font-size:14px}
      .guest-multi-trigger::-webkit-details-marker{display:none}
      .guest-multi-trigger::marker{content:''}
      .guest-multi-trigger::after{content:'';position:absolute;right:16px;top:50%;width:7px;height:7px;border-right:2px solid var(--muted);border-bottom:2px solid var(--muted);transform:translateY(-70%) rotate(45deg);transition:transform .15s}
      .guest-multi[open]>.guest-multi-trigger{border-color:var(--green);box-shadow:0 0 0 3px rgba(31,107,79,.12)}
      .guest-multi[open]>.guest-multi-trigger::after{transform:translateY(-25%) rotate(-135deg)}
      .guest-multi-placeholder{color:var(--muted)}
      .guest-multi-placeholder[hidden]{display:none}
      .guest-multi-chips{display:contents}
      .guest-chip{display:inline-flex;align-items:center;max-width:100%;padding:2px 10px;border-radius:999px;background:var(--member-soft);color:var(--member);font:600 12px/1.6 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;overflow-wrap:anywhere}
      .guest-multi-panel{position:absolute;z-index:30;left:0;right:0;top:calc(100% + 6px);display:grid;gap:2px;padding:6px;max-height:300px;overflow:auto;background:var(--card);border:1px solid var(--line);border-radius:12px;box-shadow:0 16px 36px rgba(22,33,29,.16)}
      .guest-option{display:flex;align-items:center;gap:10px;margin:0;padding:9px 10px;border-radius:8px;font-weight:500;cursor:pointer}
      .guest-option:hover{background:var(--paper)}
      .guest-option:has(input:checked){background:var(--member-soft)}
      .guest-option-name{font:13px/1.4 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;overflow-wrap:anywhere}
      .guest-toggle-row{display:flex;align-items:flex-start;gap:12px;margin:0;padding:12px 14px;border:1px solid var(--line);border-radius:12px;background:var(--paper);cursor:pointer;font-weight:400}
      .guest-toggle-row input[type="checkbox"]{margin-top:2px}
      .guest-toggle-row strong{display:block;font-size:14px}
      .guest-toggle-row small{display:block;margin-top:2px;color:var(--muted);font-size:12px}
      .guest-toggle-row:has(input:checked){border-color:var(--green);background:var(--member-soft)}
      .guest-row-models{display:flex;flex-wrap:wrap;align-items:center;gap:4px;margin-top:4px}
      .guest-relay-edit{margin-top:6px}
      .guest-link{display:inline;min-height:0;color:var(--green);font-size:12px;font-weight:650;cursor:pointer;list-style:none}
      .guest-link::-webkit-details-marker{display:none}
      .guest-link::marker{content:''}
      .guest-relay-edit-form{display:grid;gap:8px;margin-top:6px;padding:8px;border:1px solid var(--line);border-radius:10px;background:var(--card);min-width:240px}
      .guest-relay-edit-list{display:grid;gap:2px}
      .guest-relay-edit-form .guest-option{padding:6px 8px;font-size:13px}
      .guest-relay-edit-form .guest-small{justify-self:start}
      .guest-create{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px 14px}
      .guest-create .wide{grid-column:1 / -1}
      .guest-create input:not([type="checkbox"]),.guest-create select{width:100%}
      @media (max-width:720px){.guest-create{grid-template-columns:minmax(0,1fr)}}
      </style>
      <header class="metrics-page-hero">
        <div>
        <h1 data-i18n="guest-heading">Guest keys</h1>
        <p class="muted" data-i18n="guest-intro">A gateway key for somebody outside the team. Instead of a seat it carries an allowance in US dollars: every answered request is priced at the public API list price, and once the allowance is spent the key is refused until you top it up. One key works for both Claude Code and Codex.</p>
        </div>
      </header>
      ${error ? `<div class="notice error" role="alert">${escapeHtml(error)}</div>` : ''}
      ${publicCard}
      <article class="card stack" id="guest-pool">
        <div>
          <h2 data-i18n="guest-pool-heading">Guest account pool</h2>
          <p class="muted" data-i18n="guest-pool-intro">Guest keys can only be issued on the accounts opened here. When an account runs out of quota a guest follows that account's own backup chain, exactly as a member's device does.</p>
          <p class="muted tiny" data-i18n="guest-pool-private-hint">To keep an account for guests alone, also make it private on the Overview tab: a private account in the pool admits guest keys and the machines you ticked, nobody else. An account left open is shared between guests and members.</p>
        </div>
        ${accounts.length ? `<div class="table-wrap"><table>
          <thead><tr>
            <th scope="col" data-i18n="guest-col-account">Account</th>
            <th scope="col" data-i18n="guest-col-pool">Guest pool</th>
            <th scope="col" data-i18n="guest-col-visibility">Who else uses it</th>
            <th scope="col" data-i18n="guest-col-chain">Backup chain</th>
            <th scope="col" data-i18n="guest-col-keys">Active keys</th>
            <th scope="col"></th>
          </tr></thead>
          <tbody>${poolRows}</tbody>
        </table></div>` : '<p class="empty muted" data-i18n="guest-pool-none">No Claude or Codex subscription accounts are registered.</p>'}
      </article>
      <article class="card stack" id="guest-create">
        <div>
          <h2 data-i18n="guest-create-heading">Issue a guest key</h2>
          <p class="muted tiny" data-i18n="guest-create-intro">The next page shows the key with the settings the guest needs; “View key” under Issued keys shows it again. The allowance is a one-off total; it does not renew.</p>
        </div>
        ${pool.length ? `<form method="post" action="/guests" class="guest-create">
          <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
          <label><span data-i18n="guest-create-name">Name</span>
            <input name="name" required pattern="[A-Za-z0-9][A-Za-z0-9._\\-]{0,63}" maxlength="64" autocomplete="off" data-placeholder-en="who it is for, e.g. alice-acme" data-placeholder-zh="给谁用，例如 alice-acme" placeholder="who it is for, e.g. alice-acme">
          </label>
          <label><span data-i18n="guest-create-budget">Allowance (US dollars)</span>
            <input name="budget" required inputmode="decimal" pattern="\\$?[0-9]{1,7}(\\.[0-9]{1,6})?" maxlength="16" autocomplete="off" placeholder="20">
          </label>
          ${accountSelect('claude')}
          ${accountSelect('codex')}
          <div class="wide guest-field"><span class="guest-field-label" data-i18n="guest-create-relay">Third-party models (optional)</span>
            ${relayPicker()}
          </div>
          <label class="wide"><span data-i18n="guest-create-note">Note (optional)</span>
            <input name="note" maxlength="${GUEST_KEY_MAX_NOTE}" autocomplete="off">
          </label>
          <label class="wide guest-toggle-row"><input type="checkbox" name="public_access" value="1">
            <span><strong data-i18n="guest-create-public">Also usable from the public internet</strong><small data-i18n="guest-create-public-hint">A guest outside the tailnet uses it at the public address, with the passphrase as well.</small></span>
          </label>
          <div class="wide"><button type="submit" data-i18n="guest-create-submit">Issue guest key</button></div>
        </form>` : '<p class="empty muted" data-i18n="guest-create-no-pool">Open at least one account to guests above first.</p>'}
      </article>
      <article class="card stack" id="guest-keys">
        <div>
          <h2 data-i18n="guest-keys-heading">Issued keys</h2>
          <p class="muted tiny" data-i18n="guest-keys-intro">Spend is an estimate at list price: requests already under way when the allowance runs out still finish, and a Codex turn cut off before it reports usage is not counted.</p>
        </div>
        ${keys.length ? `<div class="table-wrap"><table>
          <thead><tr>
            <th scope="col" data-i18n="guest-col-key">Key</th>
            <th scope="col" data-i18n="guest-col-accounts">Accounts</th>
            <th scope="col" data-i18n="guest-col-budget">Allowance</th>
            <th scope="col" data-i18n="guest-col-spent">Spent</th>
            <th scope="col" data-i18n="guest-col-remaining">Remaining</th>
            <th scope="col" data-i18n="guest-col-requests">Requests · last used</th>
            <th scope="col" data-i18n="guest-col-status">Status</th>
            <th scope="col"></th>
          </tr></thead>
          <tbody>${keyRows}</tbody>
        </table></div>` : '<p class="empty muted" data-i18n="guest-keys-none">No guest keys have been issued.</p>'}
      </article>
    </section>
  `, { openMode, activeTab: 'guests' });
}

/**
 * The page that shows a guest key's secret, with how to use it: right after it
 * is issued (`created`), when an administrator looks again (`viewed`), and
 * after it is replaced (`rotated`).
 */
export function guestKeyCreatedView({
  key,
  token,
  claudeGatewayUrl = null,
  codexGatewayUrl = null,
  publicGuest = null,
  mode = 'created',
  openMode = false,
}) {
  // A key with third-party models reaches both routes even without an
  // account there; without one, its settings make the first model the default.
  const relayModels = key.relay_models ?? [];
  const usable = (provider) => Boolean(key.devices[provider]) || relayModels.length > 0;
  const defaultModel = (provider) => (key.devices[provider] ? null : relayModels[0] ?? null);
  const tailnet = (provider) => guestClientSetup({
    claudeUrl: provider === 'claude' && usable('claude') ? claudeGatewayUrl : null,
    codexUrl: provider === 'codex' && usable('codex') ? codexGatewayUrl : null,
    token,
    model: defaultModel(provider),
  });
  const claude = tailnet('claude').claude;
  const { codexConfig, codexEnv } = tailnet('codex');
  const publicSetup = key.public_access && publicGuest
    ? {
      claude: publicGuestSetup({ ...publicGuest, token, providers: usable('claude') ? ['claude'] : [], model: defaultModel('claude') }).claude,
      ...(() => {
        const codex = publicGuestSetup({ ...publicGuest, token, providers: usable('codex') ? ['codex'] : [], model: defaultModel('codex') });
        return { codexConfig: codex.codexConfig, codexEnv: codex.codexEnv };
      })(),
    }
    : null;
  const relayNote = relayModels.length
    ? `<div class="notice"><span data-i18n="guest-created-relay">Third-party models on this key</span>: <strong>${relayModels.map(escapeHtml).join(', ')}</strong>.
      <span data-i18n="${key.devices.claude || key.devices.codex ? 'guest-created-relay-switch' : 'guest-created-relay-only'}">${key.devices.claude || key.devices.codex
    ? 'To use one, set it as the model (in Claude Code: /model followed by its name).'
    : 'This key has no Claude or Codex account, so the settings below already make the first of them the model.'}</span></div>`
    : '';
  const block = (id, text) => `<pre id="${id}">${escapeHtml(text)}</pre>
      <div class="setup-actions"><button type="button" class="secondary" data-copy-target="${id}" data-i18n="guest-copy">Copy</button></div>`;
  const shellQuote = (value) => `'${String(value).replaceAll("'", "'\\''")}'`;
  const infoBase = claudeGatewayUrl ?? codexGatewayUrl ?? null;
  const tailnetInfo = infoBase
    ? `curl -s -H ${shellQuote(`Authorization: Bearer ${token}`)} ${shellQuote(`${infoBase}/key-info`)}`
    : null;
  const publicInfo = key.public_access && publicGuest
    ? `curl -s -H ${shellQuote(`Authorization: Bearer ${token}`)} \\\n  -H ${shellQuote(`${PUBLIC_GUEST_PASSPHRASE_HEADER_DISPLAY}: ${publicGuest.passphrase}`)} \\\n  ${shellQuote(`${publicGuest.url}/claude/key-info`)}`
    : null;
  const notice = {
    created: ['guest-created-notice', 'Guest key issued'],
    viewed: ['guest-viewed-notice', 'Guest key'],
    rotated: ['guest-rotated-notice', 'New key issued; the previous one has stopped working'],
  }[mode] ?? ['guest-created-notice', 'Guest key issued'];
  return layout(mode === 'created' ? 'Guest key issued' : 'Guest key', `
    <section class="card stack">
      <style>.guest-created-section{margin:18px 0 0;padding-top:18px;border-top:1px solid var(--line)}</style>
      <div class="notice success"><span data-i18n="${notice[0]}">${notice[1]}</span>: <strong>${escapeHtml(key.name)}</strong> · ${escapeHtml(formatMicroUsd(key.budget_micro_usd))}${mode === 'created' ? '' : ` · <span data-i18n="guest-col-remaining">Remaining</span> ${escapeHtml(formatMicroUsd(Math.max(0, key.budget_micro_usd - key.spent_micro_usd)))}`}</div>
      <h1 data-i18n="guest-created-heading">Copy this key</h1>
      <p class="muted" data-i18n="${publicSetup ? 'guest-created-intro-public' : 'guest-created-intro'}">${publicSetup
    ? 'Send it to the guest over a private channel. The first settings work inside the tailnet; those under “From the public internet” work from anywhere.'
    : 'Send it to the guest over a private channel. The gateway address is only reachable from inside the tailnet.'}</p>
      ${block('guest-key-token', token)}
      ${relayNote}
      ${publicSetup && (claude || codexConfig) ? '<h2 class="guest-created-section" data-i18n="guest-created-tailnet-heading">Inside the tailnet</h2>' : ''}
      ${claude ? `<h3 data-i18n="guest-created-claude">Claude Code</h3>
      <p class="muted tiny" data-i18n="guest-created-claude-hint">Run in the shell that starts Claude Code, or put the two exports in the shell profile.</p>
      ${block('guest-key-claude', claude)}` : ''}
      ${codexConfig ? `<h3 data-i18n="guest-created-codex">Codex</h3>
      <p class="muted tiny" data-i18n="guest-created-codex-config">Add to ~/.codex/config.toml (the first line goes above any [section]):</p>
      ${block('guest-key-codex-config', codexConfig)}
      <p class="muted tiny" data-i18n="guest-created-codex-env">Then start Codex with the key in the environment:</p>
      ${block('guest-key-codex-env', codexEnv)}` : ''}
      ${publicSetup ? `<h2 class="guest-created-section" data-i18n="guest-created-public-heading">From the public internet</h2>
      <p class="muted tiny" data-i18n="guest-created-public-hint">For a guest outside the tailnet. These settings carry the passphrase as well as the key.</p>
      ${publicSetup.claude ? `<h3 data-i18n="guest-created-claude">Claude Code</h3>
      ${block('guest-key-public-claude', publicSetup.claude)}` : ''}
      ${publicSetup.codexConfig ? `<h3 data-i18n="guest-created-codex">Codex</h3>
      <p class="muted tiny" data-i18n="guest-created-codex-config">Add to ~/.codex/config.toml (the first line goes above any [section]):</p>
      ${block('guest-key-public-codex-config', publicSetup.codexConfig)}
      <p class="muted tiny" data-i18n="guest-created-codex-env">Then start Codex with the key in the environment:</p>
      ${block('guest-key-public-codex-env', publicSetup.codexEnv)}` : ''}` : ''}
      <h2 class="guest-created-section" data-i18n="guest-created-info-heading">Remaining allowance and models</h2>
      <p class="muted tiny" data-i18n="guest-created-info-hint">The guest can ask the gateway what is left on the key and which models it can use (with list prices):</p>
      ${tailnetInfo ? `${publicInfo ? '<p class="muted tiny" data-i18n="guest-created-tailnet-heading">Inside the tailnet</p>' : ''}${block('guest-key-info', tailnetInfo)}` : ''}
      ${publicInfo ? `<p class="muted tiny" data-i18n="guest-created-public-heading">From the public internet</p>${block('guest-key-public-info', publicInfo)}
      <p class="muted tiny"><span data-i18n="guest-created-public-page">The public page explains all of this, and shows the same answer after the passphrase and key are entered:</span> <a href="${escapeHtml(publicGuest.url)}/" target="_blank" rel="noopener noreferrer">${escapeHtml(publicGuest.url)}/</a></p>` : ''}
      <div class="notice" data-i18n="guest-created-closing">You can show this key again later with “View key” under Issued keys. If it leaks, use “New key” there to replace it.</div>
      <a class="button secondary" href="/guests" data-i18n="guest-created-back">Back to guest keys</a>
    </section>
  `, { openMode, activeTab: 'guests' });
}
