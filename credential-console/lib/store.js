import { normalizeGeminiGuard, parseGeminiGuardInput } from './gemini-guard.js';
import { createHmac, randomBytes } from 'node:crypto';
import {
  chmod,
  link,
  mkdir,
  open,
  readFile,
  rename,
  unlink,
} from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import {
  decryptJson,
  encryptJson,
  randomToken,
  secretMatches,
  sha256,
} from './security.js';
import { credentialSwitchBlock, externalAccountStatus } from './external-account-status.js';
import { normalizeCodexGuard, parseCodexGuardInput } from './codex-model-guard.js';
import { normalizeCodexCreditGuard } from './codex-credit-guard.js';
import { normalizeClaudeReserve, parseClaudeReserveInput } from './claude-reserve.js';
import { FAILOVER_MAX_BACKUPS, normalizeAccountFailover } from './account-failover.js';
import { normalizeExpiringQuota, parseExpiringQuotaInput } from './expiring-quota.js';
import { CODEX_API_KEY_AUTH, isCodexApiKeyAccount } from './codex-api-key.js';
import { normalizeRelay, RELAY_MAX_ALLOWED_MODELS, relayBaseUrl, relayModelName } from './relay.js';
import {
  normalizeRelayChains,
  parseRelayChainInput,
  parseRelaySourceInput,
  publicRelayChain,
  RELAY_MAX_CHAINS,
  RELAY_MAX_SOURCES,
} from './relay-chain.js';
import { normalizeBedrockModelPin } from './bedrock-models.js';
import {
  accountUsableByDevice,
  isRestrictedAccount,
  normalizeAccountRestriction,
  RESTRICTION_MAX_MACHINES,
} from './account-restriction.js';
import {
  assertAdminPassword,
  assertAdminUsername,
  hashAdminPassword,
  verifyAdminPassword,
} from './admin-users.js';
import {
  MODEL_BLOCK_MAX_RULES,
  normalizeModelBlockRules,
  parseModelBlockRuleInput,
} from './model-block-rules.js';
import {
  CODEX_MODEL_POLICY_MAX_PREFERENCES,
  CODEX_MODEL_POLICY_MAX_RULES,
  normalizeCodexModelPreferences,
  normalizeCodexModelRules,
  parseCodexModelPreferenceInput,
  parseCodexModelRuleInput,
} from './codex-model-policy.js';
import {
  GUEST_BUDGET_MAX_MICRO_USD,
  GUEST_KEY_MAX_ACTIVE,
  GUEST_KEY_MAX_NOTE,
  GUEST_KEY_MAX_TOPUPS,
  GUEST_KEY_NAME_PATTERN,
  GUEST_CHARGE_BUCKETS,
  GUEST_PROVIDERS,
  guestMachineId,
  guestRelayModelList,
  guestRelayOnlyDevice,
  isGuestDevice,
  isGuestPoolAccount,
  normalizeGuestRelayModels,
} from './guest-keys.js';

const STATE_VERSION = 1;
const MAX_AUDIT_EVENTS = 2_000;
/**
 * How long a guest key's spend may sit in memory before it is written. Every
 * charged request would otherwise rewrite the whole state file.
 */
const GUEST_SPEND_PERSIST_MS = 1_000;
const GUEST_SPEND_RETRY_MS = 30_000;
/**
 * How long a browser an administrator signed in on stays signed in, across
 * gateway restarts and expired console sessions, before the password is asked
 * for again.
 */
export const ADMIN_REMEMBER_TTL_MS = 30 * 24 * 60 * 60_000;
// Remembered browsers kept at most, all administrators together; the oldest
// goes first.
const ADMIN_REMEMBER_MAX = 64;
// The failure a usage read records when the upstream rejects the credential;
// see recordUsageCredentialAnswer.
export const USAGE_CREDENTIAL_REJECTED = 'usage read rejected the credential (401)';

/**
 * The opaque handle a client reports for the machine it runs on.
 *
 * Same rule as the token dispenser's copy (token-dispenser/server.js), duplicated
 * rather than shared because the two are separate processes with separate trust
 * boundaries and neither should be able to widen the other's validation.
 *
 * It identifies a machine and nothing more. This deployment authenticates nobody
 * and the member label beside it is self-asserted, so the handle is the only
 * identifier here a user cannot trivially forge — which still says nothing about
 * who that user is.
 */
export const MACHINE_ID_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

// Claude Code reports this value as a transport correlation handle.  It is
// accepted only as a strict ASCII token and is never persisted or emitted.
export const CLAUDE_SESSION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/;
export const THREAD_KEY_VERSION = 1;
export const CLAUDE_PROMPT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const PROMPT_KEY_VERSION = 1;
const DEVICE_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

/**
 * Every provider a device credential can be issued against.
 *
 * One list rather than the seven copies of `['claude', 'codex']` this replaces.
 * Those copies were spread over the store and the views, and each one is a
 * place where an unlisted provider silently becomes invisible rather than
 * loudly unsupported — a device whose account is not in the list is rendered as
 * misconfigured, and the remedy offered is the one action that would be
 * refused. Adding the third provider by editing seven literals was how that
 * would have happened.
 */
export const GATEWAY_PROVIDERS = Object.freeze(['claude', 'codex', 'bedrock', 'gemini']);

/**
 * A Bedrock account is pinned to one region and a list of models.
 *
 * Not a convenience: the API key the console holds is an account-wide bearer,
 * so the pin is the only thing standing between a device token and every model
 * in the account. The proxy refuses any other model rather than forwarding it.
 * The list's shape is in bedrock-models.js.
 */
const BEDROCK_REGION_PATTERN = /^[a-z]{2}(?:-[a-z]+)+-\d{1,2}$/;

function nowIso() {
  return new Date().toISOString();
}

function storeError(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

// A state.json written before the administrator-password mode was removed still
// carries an `admin` record. Nothing reads it any more; it is left untouched
// rather than migrated away, so a rollback finds the file it wrote.
function auditActor(actor) {
  return typeof actor === 'string' && actor ? actor.slice(0, 160) : null;
}

function newState() {
  return {
    version: STATE_VERSION,
    accounts: [],
    oauth_flows: [],
    enrollments: [],
    devices: [],
    audit: [],
  };
}

/**
 * Nothing, or a validated handle. An absent handle is the normal shape for every
 * row written before machines existed here and for every caller that has none to
 * offer, so it is not an error; a malformed one is, because it would be stored
 * verbatim and read later as if it meant something.
 */
function normalizedMachineId(machineId) {
  if (machineId === null || machineId === undefined || machineId === '') return null;
  if (typeof machineId !== 'string' || !MACHINE_ID_PATTERN.test(machineId)) {
    throw new Error('machine id must match [A-Za-z0-9_-]{16,64}');
  }
  return machineId;
}

function buildDevice({ account, memberLabel, deviceName, machineId = null }) {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(deviceName)) {
    throw new Error('device name must match [A-Za-z0-9][A-Za-z0-9._-]{0,63}');
  }
  const machine = normalizedMachineId(machineId);
  const token = `sk-ant-api03-${randomToken(32)}`;
  return {
    token,
    device: {
      id: randomToken(12),
      account_id: account.id,
      // P3 policy fields are additive. Rows written before P3 have neither
      // field and are intentionally handled as legacy by the resolver.
      allowed_account_ids: [account.id],
      selected_account_id: account.id,
      member_label: String(memberLabel ?? '').slice(0, 160),
      name: deviceName,
      // Optional and written only when the caller has one. A row without it is
      // legacy: one credential issuance that cannot be attributed to a machine.
      // Absence is read as "unknown" at every point of use; no row is ever
      // rewritten to acquire one.
      ...(machine ? { machine_id: machine } : {}),
      token_sha256: sha256(token),
      created_at: nowIso(),
      last_seen_at: null,
      revoked_at: null,
    },
  };
}

async function writeAtomic(path, content, mode = 0o600) {
  const tmp = `${path}.${randomBytes(6).toString('hex')}.tmp`;
  let created = false;
  let renamed = false;
  try {
    const handle = await open(tmp, 'wx', mode);
    created = true;
    try {
      await handle.writeFile(content);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(tmp, path);
    renamed = true;
    await chmod(path, mode);
    try {
      const directory = await open(dirname(path), 'r');
      try {
        await directory.sync();
      } finally {
        await directory.close();
      }
    } catch (error) {
      if (process.platform !== 'win32') throw error;
    }
  } finally {
    if (created && !renamed) await unlink(tmp).catch(() => {});
  }
}

async function writeExclusiveAtomic(path, content, mode = 0o600) {
  const tmp = `${path}.${randomBytes(6).toString('hex')}.tmp`;
  let created = false;
  try {
    const handle = await open(tmp, 'wx', mode);
    created = true;
    try {
      await handle.writeFile(content);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await link(tmp, path);
    await chmod(path, mode);
    try {
      const directory = await open(dirname(path), 'r');
      try {
        await directory.sync();
      } finally {
        await directory.close();
      }
    } catch (error) {
      if (process.platform !== 'win32') throw error;
    }
  } finally {
    if (created) await unlink(tmp).catch(() => {});
  }
}

export class CredentialStore {
  constructor(home, { allowKeyInit = false } = {}) {
    this.home = home;
    this.allowKeyInit = allowKeyInit;
    this.statePath = join(home, 'state.json');
    this.masterKeyPath = join(home, 'master.key');
    this.state = null;
    this.masterKey = null;
    this.queue = Promise.resolve();
    this.pendingDeviceAccountFields = new Map();
    this.relayChainCache = null;
    this.guestSpendTimer = null;
  }

  async init() {
    await mkdir(this.home, { recursive: true, mode: 0o700 });
    await chmod(this.home, 0o700);

    try {
      this.masterKey = Buffer.from((await readFile(this.masterKeyPath, 'utf8')).trim(), 'base64url');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      if (!this.allowKeyInit) {
        throw new Error(
          `master key is missing at ${resolve(this.masterKeyPath)}; restore it from backup or run the explicit init-key command`,
        );
      }
      this.masterKey = randomBytes(32);
      await writeExclusiveAtomic(this.masterKeyPath, `${this.masterKey.toString('base64url')}\n`);
    }
    if (this.masterKey.length !== 32) throw new Error('master key must be exactly 32 bytes');

    try {
      this.state = JSON.parse(await readFile(this.statePath, 'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      this.state = newState();
      await this.persist();
    }
    if (this.state.version !== STATE_VERSION) {
      throw new Error(`unsupported state version ${this.state.version}`);
    }
    if (!Array.isArray(this.state.oauth_flows)) this.state.oauth_flows = [];
    return this;
  }

  async serialized(fn) {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => {});
    return run;
  }

  async persist() {
    await writeAtomic(this.statePath, `${JSON.stringify(this.state, null, 2)}\n`);
  }

  audit(event, detail = {}) {
    this.state.audit.push({ at: nowIso(), event, ...detail });
    if (this.state.audit.length > MAX_AUDIT_EVENTS) {
      this.state.audit.splice(0, this.state.audit.length - MAX_AUDIT_EVENTS);
    }
  }

  publicAccounts() {
    return this.state.accounts.map((account) => ({
      id: account.id,
      provider: account.provider,
      alias: account.alias,
      email_label: account.email_label,
      status: account.status,
      created_at: account.created_at,
      expires_at: account.expires_at ?? null,
      last_success_at: account.last_success_at ?? null,
      last_failure_at: account.last_failure_at ?? null,
      last_failure: account.last_failure ?? null,
      external: account.external ? { kind: account.external.kind } : null,
      codex_auth: account.codex_auth ?? null,
      bedrock: account.bedrock ? { ...account.bedrock } : null,
      gemini: account.gemini ? { ...account.gemini } : null,
      gemini_guard: account.provider === 'gemini' ? normalizeGeminiGuard(account.gemini_guard) : null,
      codex_guard: account.codex_guard ? { ...account.codex_guard } : null,
      codex_credit_guard: account.codex_credit_guard ? { ...account.codex_credit_guard } : null,
      claude_reserve: account.claude_reserve
        ? { ...account.claude_reserve, ...normalizeClaudeReserve(account.claude_reserve) }
        : null,
      failover: account.failover
        ? { ...account.failover, backup_account_ids: [...normalizeAccountFailover(account.failover).backup_account_ids] }
        : null,
      restriction: account.restriction
        ? { ...account.restriction, ...normalizeAccountRestriction(account.restriction) }
        : null,
      guest_pool: isGuestPoolAccount(account),
      active_devices: this.state.devices.filter((device) => {
        if (device.revoked_at) return false;
        try {
          return this.#deviceAccountPolicy(device).selectedAccountId === account.id;
        } catch {
          // A malformed explicit policy has no trustworthy effective account;
          // the dashboard surfaces that row as invalid instead of counting it
          // under an account it may not use.
          return false;
        }
      }).length,
    }));
  }

  accountById(id) {
    return this.state.accounts.find((account) => account.id === id) ?? null;
  }

  accountCredential(id) {
    const account = this.accountById(id);
    if (!account?.credential) return null;
    return decryptJson(this.masterKey, account.credential, `account:${id}:credential:v1`);
  }

  /**
   * Derive a stable, non-reversible conversation thread handle.  The raw
   * Claude Code session id is deliberately never stored, audited, returned,
   * or included in an error message.  NUL separators are safe here because
   * both identifiers are restricted to the ASCII patterns above.
   */
  threadKeyForSession({
    version = THREAD_KEY_VERSION,
    deviceId,
    sessionId,
  } = {}) {
    if (!this.masterKey || this.masterKey.length !== 32) {
      throw new Error('master key is unavailable');
    }
    if (!Number.isSafeInteger(version) || version < 1 || version > 255) {
      throw new Error('thread key version is invalid');
    }
    if (typeof deviceId !== 'string' || !DEVICE_ID_PATTERN.test(deviceId)) {
      throw new Error('thread key device id is invalid');
    }
    if (typeof sessionId !== 'string' || !CLAUDE_SESSION_ID_PATTERN.test(sessionId)) {
      throw new Error('thread key session id is invalid');
    }
    return createHmac('sha256', this.masterKey)
      .update(`${version}\u0000${deviceId}\u0000${sessionId}`, 'utf8')
      .digest('hex');
  }

  // Descriptive alias for callers that use the conversation terminology.
  conversationThreadKey(input) {
    return this.threadKeyForSession(input);
  }

  /**
   * Derive a stable opaque hook-turn handle without persisting Claude Code's
   * raw prompt UUID. Device and session are included so UUID reuse cannot
   * merge turns across credential boundaries.
   */
  promptKeyForHook({
    version = PROMPT_KEY_VERSION,
    deviceId,
    sessionId,
    promptId,
  } = {}) {
    if (!this.masterKey || this.masterKey.length !== 32) {
      throw new Error('master key is unavailable');
    }
    if (!Number.isSafeInteger(version) || version < 1 || version > 255) {
      throw new Error('prompt key version is invalid');
    }
    if (typeof deviceId !== 'string' || !DEVICE_ID_PATTERN.test(deviceId)) {
      throw new Error('prompt key device id is invalid');
    }
    if (typeof sessionId !== 'string' || !CLAUDE_SESSION_ID_PATTERN.test(sessionId)) {
      throw new Error('prompt key session id is invalid');
    }
    if (typeof promptId !== 'string' || !CLAUDE_PROMPT_ID_PATTERN.test(promptId)) {
      throw new Error('prompt key prompt id is invalid');
    }
    return createHmac('sha256', this.masterKey)
      .update(`${version}\u0000${deviceId}\u0000${sessionId}\u0000${promptId.toLowerCase()}`, 'utf8')
      .digest('hex');
  }

  #deviceRecord(deviceOrId) {
    const id = typeof deviceOrId === 'string' ? deviceOrId : deviceOrId?.id;
    if (typeof id !== 'string' || !id) {
      throw storeError('device id is required', 'DEVICE_CONFIGURATION_INVALID');
    }
    const device = this.state.devices.find((entry) => entry.id === id);
    if (!device) throw storeError('device not found', 'DEVICE_CONFIGURATION_INVALID');
    return device;
  }

  #deviceAccountPolicy(device) {
    const pending = this.pendingDeviceAccountFields.get(device.id);
    if (pending) {
      device = { ...device };
      if (pending.hasAllowed) device.allowed_account_ids = pending.allowedAccountIds;
      else delete device.allowed_account_ids;
      if (pending.hasSelected) device.selected_account_id = pending.selectedAccountId;
      else delete device.selected_account_id;
    }
    const hasAllowed = Object.hasOwn(device, 'allowed_account_ids');
    const hasSelected = Object.hasOwn(device, 'selected_account_id');
    if (!hasAllowed && !hasSelected) {
      return {
        legacy: true,
        allowedAccountIds: [device.account_id],
        selectedAccountId: device.account_id,
      };
    }
    if (!hasAllowed || !hasSelected) {
      throw storeError('device account policy is incomplete', 'DEVICE_CONFIGURATION_INVALID');
    }
    if (!Array.isArray(device.allowed_account_ids) || device.allowed_account_ids.length === 0) {
      throw storeError('device account policy allowlist is invalid', 'DEVICE_CONFIGURATION_INVALID');
    }
    const allowedAccountIds = device.allowed_account_ids.map((id) => {
      if (typeof id !== 'string' || !id || id.length > 128) {
        throw storeError(
          'device account policy contains an invalid account id',
          'DEVICE_CONFIGURATION_INVALID',
        );
      }
      const account = this.accountById(id);
      if (!account) {
        throw storeError(
          `device account policy account ${id} was not found`,
          'DEVICE_CONFIGURATION_INVALID',
        );
      }
      if (!GATEWAY_PROVIDERS.includes(account.provider)) {
        throw storeError(
          `device account policy account ${id} is not a gateway account`,
          'DEVICE_CONFIGURATION_INVALID',
        );
      }
      return id;
    });
    // Homogeneous by provider. A device is configured for one client — Claude
    // Code reads ANTHROPIC_BASE_URL, the Codex CLI reads a model_providers
    // block — so an allowlist spanning both could only ever offer it an account
    // it cannot use. Previously this was enforced by admitting Claude alone;
    // the rule is now stated directly so a Codex-only device is equally valid.
    const providers = new Set(allowedAccountIds.map((id) => this.accountById(id).provider));
    if (providers.size > 1) {
      throw storeError(
        'device account policy mixes providers',
        'DEVICE_CONFIGURATION_INVALID',
      );
    }
    if (new Set(allowedAccountIds).size !== allowedAccountIds.length) {
      throw storeError(
        'device account policy allowlist contains duplicates',
        'DEVICE_CONFIGURATION_INVALID',
      );
    }
    if (!allowedAccountIds.includes(device.account_id)) {
      throw storeError(
        'device account policy must retain the original account',
        'DEVICE_CONFIGURATION_INVALID',
      );
    }
    if (typeof device.selected_account_id !== 'string' || !device.selected_account_id) {
      throw storeError(
        'device account policy selected account is invalid',
        'DEVICE_CONFIGURATION_INVALID',
      );
    }
    if (!allowedAccountIds.includes(device.selected_account_id)) {
      throw storeError(
        'device account policy selected account is not allowed',
        'DEVICE_CONFIGURATION_INVALID',
      );
    }
    return {
      legacy: false,
      allowedAccountIds,
      selectedAccountId: device.selected_account_id,
    };
  }

  #captureDeviceAccountFields(device) {
    return {
      hasAllowed: Object.hasOwn(device, 'allowed_account_ids'),
      hasSelected: Object.hasOwn(device, 'selected_account_id'),
      allowedAccountIds: Array.isArray(device.allowed_account_ids)
        ? [...device.allowed_account_ids]
        : device.allowed_account_ids,
      selectedAccountId: device.selected_account_id,
      accountFailover: device.account_failover ? { ...device.account_failover } : null,
      accountChosenAt: device.account_chosen_at,
      audit: [...this.state.audit],
    };
  }

  #restoreDeviceAccountFields(device, before) {
    if (before.hasAllowed) device.allowed_account_ids = before.allowedAccountIds;
    else delete device.allowed_account_ids;
    if (before.hasSelected) device.selected_account_id = before.selectedAccountId;
    else delete device.selected_account_id;
    if (before.accountFailover) device.account_failover = before.accountFailover;
    else delete device.account_failover;
    if (before.accountChosenAt === undefined) delete device.account_chosen_at;
    else device.account_chosen_at = before.accountChosenAt;
    this.state.audit = before.audit;
  }

  #auditActor({ actor = null, actorType = 'console', actorDeviceId = null }) {
    const actorKind = actorType === 'device_token' ? 'device_token' : 'console';
    const fallback = actorKind === 'device_token'
      ? `device:${actorDeviceId ?? 'unknown'}`
      : 'administrator';
    return {
      actor_kind: actorKind,
      actor: String(actor ?? fallback).slice(0, 160),
      actor_device_id: actorDeviceId ?? null,
    };
  }

  #deviceAccountAudit({
    device = null,
    previousAccountId = null,
    nextAccountId = null,
    outcome,
    reason = null,
    allowedAdded = null,
    actor = null,
    actorType = 'console',
    actorDeviceId = null,
  }) {
    return {
      ...this.#auditActor({ actor, actorType, actorDeviceId }),
      device_id: device?.id ?? null,
      machine_id: device?.machine_id ?? null,
      previous_account_id: previousAccountId,
      next_account_id: nextAccountId,
      outcome,
      reason: reason ? String(reason).slice(0, 240) : null,
      allowed_added: allowedAdded ?? null,
    };
  }

  async #persistDeviceAccountFailure({
    device,
    previousAccountId,
    nextAccountId,
    error,
    event,
    actor,
    actorType,
    actorDeviceId,
  }) {
    const auditBefore = [...this.state.audit];
    this.audit(event, this.#deviceAccountAudit({
      device,
      previousAccountId,
      nextAccountId,
      outcome: 'failure',
      reason: error.message,
      actor,
      actorType,
      actorDeviceId,
    }));
    try {
      await this.persist();
    } catch {
      this.state.audit = auditBefore;
    }
  }

  #assertDeviceMutable(device) {
    if (device.revoked_at) throw storeError('device is revoked', 'DEVICE_CONFIGURATION_INVALID');
  }

  #assertAccountUsableByDevice(account, device) {
    if (!accountUsableByDevice(account, device)) {
      throw storeError('account is reserved for other machines', 'ACCOUNT_RESTRICTED');
    }
  }

  #assertSwitchableAccount(account) {
    if (!account) throw storeError('target account not found', 'DEVICE_CONFIGURATION_INVALID');
    if (!GATEWAY_PROVIDERS.includes(account.provider)) {
      throw storeError('target account is not a gateway account', 'DEVICE_CONFIGURATION_INVALID');
    }
    if (account.status === 'disabled') throw storeError('target account is disabled', 'ACCOUNT_UNAVAILABLE');
    if (account.expires_at && Date.parse(account.expires_at) <= Date.now()) {
      throw storeError('target account credential is expired', 'ACCOUNT_UNAVAILABLE');
    }
    if (account.provider === 'codex') {
      if (isCodexApiKeyAccount(account)) {
        if (!account.credential) throw storeError('target account has no stored API key', 'ACCOUNT_UNAVAILABLE');
        return;
      }
      if (account.external?.kind !== 'codex-credential' || !account.external.home) {
        throw storeError('target account has no managed credential home', 'ACCOUNT_UNAVAILABLE');
      }
      return;
    }
    // Bedrock holds a static key here, like Claude, but under its own field and
    // with the region/model pin the proxy enforces. A row missing the pin is
    // unusable in a way the proxy could not report legibly, so it is refused
    // here instead.
    const credentialField = account.provider === 'bedrock'
      ? 'api_key'
      : account.provider === 'gemini' ? 'refresh_token' : 'oauth_token';
    if (account.provider === 'bedrock'
      && (!account.bedrock?.region || !account.bedrock?.model_id)) {
      throw storeError('target account has no region and model pin', 'ACCOUNT_UNAVAILABLE');
    }
    if (!account.credential) throw storeError('target account has no stored credential', 'ACCOUNT_UNAVAILABLE');
    try {
      if (!this.accountCredential(account.id)?.[credentialField]) {
        throw storeError('target account has no stored credential', 'ACCOUNT_UNAVAILABLE');
      }
    } catch (error) {
      if (error.code === 'ACCOUNT_UNAVAILABLE') throw error;
      throw storeError('target account credential is unavailable', 'ACCOUNT_UNAVAILABLE');
    }
  }

  /**
   * The half of the switch guard that has to touch the filesystem.
   *
   * `#assertSwitchableAccount` can only see the stored row, and the stored row
   * is a lagging indicator: `expires_at` says whether the credential has
   * already died, never whether anything is still able to renew it. A Codex
   * account whose refresh has been quarantined keeps a future `expires_at`
   * right up until the moment it lapses, so the synchronous guard waves it
   * through and the device it was just pointed at starts 503-ing a few hours
   * later, with nothing in the store to explain why.
   *
   * The refresh centre already publishes that missing fact in health.json, and
   * the dashboard already renders it. This reads the same file through the same
   * sanitizer so a switch cannot be made into a state the dashboard is
   * simultaneously flagging as critical.
   *
   * Read failures are deliberately not fatal: `externalAccountStatus` reports
   * them as categories rather than throwing, and `credentialSwitchBlock`
   * treats "cannot read" as "no opinion". A home the console cannot see must
   * stay switchable, because the alternative is an account nobody can select.
   */
  async #assertSwitchableCredentialHealth(account) {
    let block = null;
    try {
      block = credentialSwitchBlock(account, await externalAccountStatus(account));
    } catch {
      // Defence in depth. Neither call is expected to throw, and a fault in
      // observability code must not be able to freeze account switching.
      return;
    }
    if (!block) return;
    // `block.code` comes from the classifier's fixed vocabulary, so this
    // message can never carry a path, an exception, or a credential.
    throw storeError(
      `target account credential is not usable (${block.code})`,
      'ACCOUNT_UNAVAILABLE',
    );
  }

  /**
   * Resolve the exact device row's account policy. A legacy row is the only
   * case where missing fields fall back silently; partial or malformed P3
   * fields are explicit state errors so a bad migration cannot route traffic
   * to an arbitrary account.
   */
  resolveDeviceAccount(deviceOrId) {
    const device = this.#deviceRecord(deviceOrId);
    if (device.revoked_at) throw storeError('device is revoked', 'DEVICE_CONFIGURATION_INVALID');
    const policy = this.#deviceAccountPolicy(device);
    const account = this.accountById(policy.selectedAccountId);
    if (!account) {
      throw storeError(
        `selected account ${policy.selectedAccountId} was not found`,
        'DEVICE_CONFIGURATION_INVALID',
      );
    }
    // The last line of the private-account rule: whatever moved this device
    // here, nothing is forwarded for an account reserved for other machines.
    this.#assertAccountUsableByDevice(account, device);
    return {
      device,
      account,
      original_account_id: device.account_id,
      allowed_account_ids: [...policy.allowedAccountIds],
      selected_account_id: policy.selectedAccountId,
      effective_account_id: account.id,
      source: policy.legacy ? 'legacy' : 'selected',
    };
  }

  deviceAccountSummary(deviceId) {
    const resolved = this.resolveDeviceAccount(deviceId);
    const { account } = resolved;
    return {
      device_id: resolved.device.id,
      machine_id: resolved.device.machine_id ?? null,
      member_label: resolved.device.member_label,
      device_name: resolved.device.name,
      original_account_id: resolved.original_account_id,
      // A private account this machine is not listed on stays in the policy
      // when it is the original account, but is not offered as a choice.
      allowed_account_ids: resolved.allowed_account_ids.filter(
        (id) => accountUsableByDevice(this.accountById(id), resolved.device),
      ),
      selected_account_id: resolved.selected_account_id,
      effective_account_id: resolved.effective_account_id,
      source: resolved.source,
      account: {
        id: account.id,
        alias: account.alias,
        provider: account.provider,
        status: account.status,
        expires_at: account.expires_at ?? null,
        has_credential: account.provider === 'codex' && !isCodexApiKeyAccount(account)
          ? account.external?.kind === 'codex-credential' && Boolean(account.external.home)
          : Boolean(account.credential),
      },
    };
  }

  /**
   * `deviceAccountSummary` plus the credential's real condition.
   *
   * The synchronous summary reports `account.status`, which the proxy only
   * updates on requests that actually reach upstream. A credential the gateway
   * rejects at the door never gets that far, so a device pointed at a dead
   * account is told `healthy` indefinitely — the machine-facing status endpoint
   * was the last place still saying so while every request 503'd.
   *
   * Kept separate from the synchronous method rather than replacing it: that
   * one is called from non-async paths and is part of the existing surface.
   * `account_status` is promoted to the top level because that is the first key
   * machine-control's projection reads.
   */
  async deviceAccountSummaryWithHealth(deviceId) {
    const summary = this.deviceAccountSummary(deviceId);
    const account = this.accountById(summary.account.id);
    if (!account) return summary;
    let external = {};
    try {
      external = await externalAccountStatus(account);
    } catch {
      // Observability must not be able to break a status read.
      return summary;
    }
    if (typeof external.status !== 'string') return summary;
    return {
      ...summary,
      account_status: external.status,
      account: {
        ...summary.account,
        status: external.status,
        cached_status: summary.account.status,
        expires_at: external.expires_at ?? summary.account.expires_at,
        refresh_health_status: external.refresh_health_status ?? null,
        quarantined: external.refresh_health?.quarantine?.present ?? null,
      },
    };
  }

  async configureDeviceAccount({
    deviceId,
    selectedAccountId,
    actor = null,
    actorType = 'console',
  }) {
    return this.serialized(async () => {
      let device = null;
      let before = null;
      try {
        device = this.#deviceRecord(deviceId);
        before = this.#captureDeviceAccountFields(device);
        this.pendingDeviceAccountFields.set(device.id, before);
        this.#assertDeviceMutable(device);
        if (actorType !== 'console') throw storeError('console policy is required', 'DEVICE_CONFIGURATION_INVALID');
        if (typeof selectedAccountId !== 'string' || !selectedAccountId) {
          throw storeError('selected account id is required', 'DEVICE_CONFIGURATION_INVALID');
        }
        const account = this.accountById(selectedAccountId);
        if (!account) throw storeError('target account not found', 'DEVICE_CONFIGURATION_INVALID');
        if (!GATEWAY_PROVIDERS.includes(account.provider)) {
          throw storeError('target account is not a gateway account', 'DEVICE_CONFIGURATION_INVALID');
        }
        this.#assertAccountUsableByDevice(account, device);
        // Unlike Claude, an unbound Codex or Bedrock row has nothing in this
        // store that could become usable later on the same route. Selecting one
        // would cut the device over to a guaranteed 503, so refuse before the
        // policy changes. Claude keeps its historical pre-authorization policy
        // workflow unchanged.
        if (account.provider !== 'claude') {
          this.#assertSwitchableAccount(account);
          await this.#assertSwitchableCredentialHealth(account);
        }
        const policy = this.#deviceAccountPolicy(device);
        // Refuse before touching the row, not after. Appending another provider
        // to this device's allowlist makes it mixed, and the mutation below
        // is persisted before anything revalidates it: a crash between that
        // write and the rollback would leave a device that no longer resolves
        // and that this very method can no longer repair, since it reads the
        // policy on entry. Hand-editing state.json would be the only way back.
        const currentProvider = this.accountById(policy.selectedAccountId)?.provider;
        if (currentProvider && currentProvider !== account.provider) {
          throw storeError(
            'device is configured for a different provider',
            'DEVICE_CONFIGURATION_INVALID',
          );
        }
        const allowed = [...policy.allowedAccountIds];
        const allowedAdded = allowed.includes(selectedAccountId) ? [] : [selectedAccountId];
        allowed.push(...allowedAdded);
        device.allowed_account_ids = allowed;
        device.selected_account_id = selectedAccountId;
        // A person choosing the account outranks the gateway's temporary move:
        // without this the device would be switched back on its own later.
        delete device.account_failover;
        device.account_chosen_at = nowIso();
        const outcome = policy.selectedAccountId === selectedAccountId && allowedAdded.length === 0
          ? 'noop'
          : 'success';
        this.audit('device_account_configured', this.#deviceAccountAudit({
          device,
          previousAccountId: policy.selectedAccountId,
          nextAccountId: selectedAccountId,
          outcome,
          allowedAdded,
          actor,
          actorType,
        }));
        try {
          await this.persist();
        } catch (error) {
          this.#restoreDeviceAccountFields(device, before);
          throw error;
        }
        this.pendingDeviceAccountFields.delete(device.id);
        return this.deviceAccountSummary(device.id);
      } catch (error) {
        if (device && before) {
          this.#restoreDeviceAccountFields(device, before);
          this.pendingDeviceAccountFields.delete(device.id);
          await this.#persistDeviceAccountFailure({
            device,
            previousAccountId: typeof device.selected_account_id === 'string'
              ? device.selected_account_id
              : device.account_id,
            nextAccountId: selectedAccountId,
            error,
            event: 'device_account_configure_failed',
            actor,
            actorType,
          });
        }
        throw error;
      }
    });
  }

  async switchDeviceAccount({ deviceId, selectedAccountId, actorDeviceId }) {
    return this.serialized(async () => {
      let device = null;
      let before = null;
      try {
        device = this.#deviceRecord(deviceId);
        before = this.#captureDeviceAccountFields(device);
        this.pendingDeviceAccountFields.set(device.id, before);
        this.#assertDeviceMutable(device);
        if (actorDeviceId !== device.id) {
          throw storeError(
            'device token may only operate its own device',
            'DEVICE_SCOPE',
          );
        }
        if (typeof selectedAccountId !== 'string' || !selectedAccountId) {
          throw storeError('selected account id is required', 'DEVICE_CONFIGURATION_INVALID');
        }
        const policy = this.#deviceAccountPolicy(device);
        if (!policy.allowedAccountIds.includes(selectedAccountId)) {
          throw storeError('target account is not allowed for this device', 'ACCOUNT_NOT_ALLOWED');
        }
        const account = this.accountById(selectedAccountId);
        this.#assertSwitchableAccount(account);
        this.#assertAccountUsableByDevice(account, device);
        await this.#assertSwitchableCredentialHealth(account);
        const outcome = policy.selectedAccountId === selectedAccountId ? 'noop' : 'success';
        device.allowed_account_ids = [...policy.allowedAccountIds];
        device.selected_account_id = selectedAccountId;
        delete device.account_failover;
        device.account_chosen_at = nowIso();
        this.audit('device_account_switched', this.#deviceAccountAudit({
          device,
          previousAccountId: policy.selectedAccountId,
          nextAccountId: selectedAccountId,
          outcome,
          allowedAdded: [],
          actor: `device:${actorDeviceId}`,
          actorType: 'device_token',
          actorDeviceId,
        }));
        try {
          await this.persist();
        } catch (error) {
          this.#restoreDeviceAccountFields(device, before);
          throw error;
        }
        this.pendingDeviceAccountFields.delete(device.id);
        return this.deviceAccountSummary(device.id);
      } catch (error) {
        if (device && before) {
          this.#restoreDeviceAccountFields(device, before);
          this.pendingDeviceAccountFields.delete(device.id);
          await this.#persistDeviceAccountFailure({
            device,
            previousAccountId: typeof device.selected_account_id === 'string'
              ? device.selected_account_id
              : device.account_id,
            nextAccountId: selectedAccountId,
            error,
            event: 'device_account_switch_failed',
            actor: `device:${actorDeviceId ?? 'unknown'}`,
            actorType: 'device_token',
            actorDeviceId,
          });
        }
        throw error;
      }
    });
  }

  async addAccount({
    provider,
    alias,
    emailLabel,
    credential = null,
    expiresAt = null,
    external = null,
    bedrock = null,
    codexApiKey = null,
    // Who registered the row: `{ role: 'admin' | 'member', identity, admin_user }`.
    // A member may only authorize rows they registered themselves, so this is
    // what that check reads. Rows from before it existed carry nothing and are
    // therefore administrator-only, which is what they always were.
    createdBy = null,
  }) {
    return this.serialized(async () => {
      if (!GATEWAY_PROVIDERS.includes(provider)) throw new Error('unsupported provider');
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]{1,63}$/.test(alias)) {
        throw new Error('alias must match [A-Za-z0-9][A-Za-z0-9._-]{1,63}');
      }
      if (this.state.accounts.some((entry) => entry.alias === alias)) {
        throw new Error('account alias already exists');
      }
      // Validated here rather than at the proxy: the pin is what bounds an
      // account-wide bearer key to one model, and a row that reaches the proxy
      // without it has already been offered to members as a usable account.
      let bedrockPin = null;
      if (provider === 'bedrock') {
        const region = String(bedrock?.region ?? '').trim();
        const modelId = normalizeBedrockModelPin(bedrock?.modelId ?? bedrock?.model_id);
        if (!BEDROCK_REGION_PATTERN.test(region)) throw new Error('a valid AWS region is required');
        if (!modelId) throw new Error('a valid Bedrock model id or model list is required');
        if (!credential?.api_key) throw new Error('a Bedrock API key is required');
        bedrockPin = { region, model_id: modelId };
      } else if (bedrock) {
        throw new Error('region and model pin are only meaningful for a Bedrock account');
      }
      if (codexApiKey !== null) {
        if (provider !== 'codex') throw new Error('an OpenAI API key is only meaningful for a Codex account');
        if (external) throw new Error('a Codex account uses either a credential home or an API key, not both');
        if (!/^sk-[A-Za-z0-9_-]{20,}$/.test(String(codexApiKey))) {
          throw new Error('a valid OpenAI API key (sk-...) is required');
        }
        credential = { api_key: String(codexApiKey) };
      }
      const id = randomToken(12);
      const account = {
        id,
        provider,
        alias,
        email_label: String(emailLabel ?? '').slice(0, 160),
        status: credential || external ? 'stored' : 'login_required',
        created_at: nowIso(),
        expires_at: expiresAt || null,
        ...(credential
          ? { credential: encryptJson(this.masterKey, credential, `account:${id}:credential:v1`) }
          : {}),
        ...(external ? { external } : {}),
        ...(codexApiKey !== null ? { codex_auth: CODEX_API_KEY_AUTH } : {}),
        // Region and model id are not secret and must stay readable without the
        // master key: the proxy compares the requested model against them on
        // every turn, and an operator has to be able to see what a row is
        // pinned to. Only the key itself goes through encryptJson above.
        ...(bedrockPin ? { bedrock: bedrockPin } : {}),
        ...(createdBy ? {
          created_by: {
            role: createdBy.role === 'admin' ? 'admin' : 'member',
            identity: createdBy.identity ? String(createdBy.identity).slice(0, 320) : null,
            ...(createdBy.admin_user ? { admin_user: String(createdBy.admin_user).slice(0, 64) } : {}),
          },
        } : {}),
      };
      this.state.accounts.push(account);
      this.audit('account_added', {
        account_id: id,
        provider,
        alias,
        ...(account.created_by ? { created_by_role: account.created_by.role, created_by: account.created_by.identity } : {}),
      });
      await this.persist();
      return account;
    });
  }

  /**
   * What deleting this account would do to everything that points at it,
   * without doing any of it. The confirmation page shows this, and
   * `deleteAccount` applies exactly this plan, so the operator confirms the
   * same effects that then happen.
   *
   * A device on a temporary backup can return to its authorized home.
   * Never pick a new billing account for a device during deletion.
   */
  accountDeletionPlan(id) {
    const account = this.accountById(id);
    if (!account) throw new Error('account not found');
    const devicesRevoked = [];
    const devicesRebound = [];
    for (const device of this.state.devices) {
      if (device.revoked_at) continue;
      let policy;
      try {
        policy = this.#deviceAccountPolicy(device);
      } catch {
        // A device with a broken policy cannot be routed anywhere; if it
        // names this account at all, revoking it loses nothing.
        policy = { allowedAccountIds: [device.account_id], selectedAccountId: device.account_id };
      }
      const touches = device.account_id === id
        || policy.selectedAccountId === id
        || policy.allowedAccountIds.includes(id)
        || device.account_failover?.home_account_id === id
        || device.account_failover?.account_id === id;
      if (!touches) continue;
      const summary = { id: device.id, name: device.name, member_label: device.member_label };
      const home = policy.selectedAccountId === id && this.#failbackHome(device, policy);
      if (home) {
        devicesRebound.push({ ...summary, selected_account_id: home.id, failback: true });
      } else if (policy.selectedAccountId === id || !this.accountById(policy.selectedAccountId)) {
        devicesRevoked.push(summary);
      } else {
        devicesRebound.push({ ...summary, selected_account_id: policy.selectedAccountId });
      }
    }
    const failoverPruned = [];
    for (const other of this.state.accounts) {
      if (other.id === id) continue;
      const policy = normalizeAccountFailover(other.failover);
      if (!policy.backup_account_ids.includes(id)) continue;
      const remaining = policy.backup_account_ids.filter((backupId) => backupId !== id);
      failoverPruned.push({
        id: other.id,
        alias: other.alias,
        // An enabled chain with nothing left in it would be refused by
        // setAccountFailover; turn it off the same way an emptied chain is.
        disabled: policy.enabled && remaining.length === 0,
      });
    }
    return {
      account: {
        id: account.id,
        provider: account.provider,
        alias: account.alias,
        email_label: account.email_label,
        holds_credential: Boolean(account.credential),
        external: account.external ? { kind: account.external.kind } : null,
      },
      devices_revoked: devicesRevoked,
      devices_rebound: devicesRebound,
      failover_pruned: failoverPruned,
    };
  }

  /**
   * Remove an account, including one that holds a working or dead credential.
   *
   * Destructive in a way the operator may not be able to undo — a Claude OAuth
   * token needs the account owner to authorize again — so the caller must
   * repeat the alias back. Checked here rather than only in the route, because
   * two copies of a "safe to delete" test drift apart.
   *
   * Applies `accountDeletionPlan`: temporary traffic returns home when safe,
   * remaining devices on the account are revoked, devices
   * that merely list it lose it from their allowlist, and failover chains drop
   * it. An imported codex home is left on disk; the row was only a pointer to
   * it and its refresh timer belongs to the host, not to this store.
   */
  async deleteAccount(id, { confirmAlias, actor = null } = {}) {
    return this.serialized(async () => {
      const account = this.accountById(id);
      if (!account) throw new Error('account not found');
      if (typeof confirmAlias !== 'string' || confirmAlias.trim() !== account.alias) {
        throw new Error('type the account alias exactly to confirm deletion (请准确输入账号别名以确认删除)');
      }
      const plan = this.accountDeletionPlan(id);
      const revokedIds = new Set(plan.devices_revoked.map((device) => device.id));
      const returns = new Map(plan.devices_rebound.filter((row) => row.failback)
        .map((row) => [row.id, row.selected_account_id]));
      const actorLabel = typeof actor === 'string' && actor ? actor.slice(0, 160) : null;
      const stateBefore = structuredClone(this.state);
      try {
        const prunedPolicies = [];
        const at = nowIso();
        for (const device of this.state.devices) {
          if (returns.has(device.id)) {
            this.#applyFailback(device, this.#deviceAccountPolicy(device),
              this.accountById(returns.get(device.id)), 'account_deleted', actorLabel);
            prunedPolicies.push(device.id);
          }
          if (revokedIds.has(device.id)) {
            device.revoked_at = at;
            delete device.account_failover;
            this.audit('device_revoked', {
              device_id: device.id,
              account_id: device.account_id,
              name: device.name,
              reason: 'account_deleted',
              deleted_account_id: id,
              actor: actorLabel,
            });
          }
          const hasAllowed = Object.hasOwn(device, 'allowed_account_ids');
          const hasSelected = Object.hasOwn(device, 'selected_account_id');
          if (!device.revoked_at && device.account_id === id) {
            // The account a device was issued on is shown on every page that
            // lists it; point it at where the device actually goes now.
            device.account_id = device.selected_account_id;
            if (!prunedPolicies.includes(device.id)) prunedPolicies.push(device.id);
          }
          if (device.account_failover && !device.revoked_at) {
            const marker = device.account_failover;
            if (marker.home_account_id === id || marker.account_id === id) {
              delete device.account_failover;
            } else if (Array.isArray(marker.allowed_added) && marker.allowed_added.includes(id)) {
              marker.allowed_added = marker.allowed_added.filter((accountId) => accountId !== id);
            }
          }
          if (!hasAllowed && !hasSelected) continue;
          if (device.selected_account_id === id) {
            // Only a revoked device can still be here: an active one was in the plan.
            delete device.allowed_account_ids;
            delete device.selected_account_id;
            if (!prunedPolicies.includes(device.id)) prunedPolicies.push(device.id);
            continue;
          }
          if (Array.isArray(device.allowed_account_ids)
            && device.allowed_account_ids.includes(id)) {
            const allowed = device.allowed_account_ids.filter((accountId) => accountId !== id);
            if (allowed.length > 0 && hasSelected) device.allowed_account_ids = allowed;
            else {
              delete device.allowed_account_ids;
              delete device.selected_account_id;
            }
            if (!prunedPolicies.includes(device.id)) prunedPolicies.push(device.id);
          }
        }
        for (const pruned of plan.failover_pruned) {
          const other = this.accountById(pruned.id);
          const previous = normalizeAccountFailover(other.failover);
          const backups = previous.backup_account_ids.filter((backupId) => backupId !== id);
          other.failover = {
            enabled: previous.enabled && backups.length > 0,
            backup_account_ids: backups,
            updated_at: at,
            updated_by: actorLabel,
          };
          this.audit('account_failover_updated', {
            account_id: other.id,
            enabled: other.failover.enabled,
            backup_account_ids: [...backups],
            previous_enabled: previous.enabled,
            previous_backup_account_ids: previous.backup_account_ids,
            actor: actorLabel,
            reason: 'account_deleted',
          });
        }
        this.state.accounts = this.state.accounts.filter((entry) => entry.id !== id);
        // Half-finished authorization sessions and unredeemed enrollment links for a
        // deleted account are unusable; leaving them would let a stale link resolve
        // against a missing row.
        this.state.oauth_flows = this.state.oauth_flows.filter((flow) => flow.account_id !== id);
        this.state.enrollments = this.state.enrollments.filter((entry) => entry.account_id !== id);
        this.audit('account_deleted', {
          account_id: id,
          provider: account.provider,
          alias: account.alias,
          held_credential: Boolean(account.credential),
          external_home: account.external?.home ?? null,
          devices_revoked: [...revokedIds],
          device_account_policies_pruned: prunedPolicies,
          failover_pruned: plan.failover_pruned.map((entry) => entry.id),
          actor: actorLabel,
        });
        await this.persist();
        return account;
      } catch (error) {
        this.state = stateBefore;
        throw error;
      }
    });
  }

  async updateAccountHealth(id, { success, error = null }) {
    return this.serialized(async () => {
      const account = this.accountById(id);
      if (!account) return;
      if (success) {
        const previousSuccess = account.last_success_at ? Date.parse(account.last_success_at) : 0;
        if (account.status === 'healthy' && Date.now() - previousSuccess < 5 * 60_000) return;
        account.status = 'healthy';
        account.last_success_at = nowIso();
        delete account.last_failure;
      } else {
        account.status = 'unhealthy';
        account.last_failure_at = nowIso();
        account.last_failure = String(error ?? 'unknown failure').slice(0, 240);
      }
      await this.persist();
    });
  }

  /**
   * Record what a usage read said about an account's credential. Returns
   * whether the account's status changed.
   *
   * A rejected credential marks a healthy account unhealthy, so failover
   * neither returns a device to it nor moves one onto it. An account already
   * unhealthy keeps the reason it has. Only an unhealthy mark this read made
   * is cleared by a later read that gets through: one the proxy made after a
   * refused request stands until a request succeeds, since a usage read can
   * pass where inference does not.
   */
  async recordUsageCredentialAnswer(id, { rejected }) {
    return this.serialized(async () => {
      const account = this.accountById(id);
      if (!account) return false;
      if (rejected) {
        if (!['healthy', 'stored'].includes(account.status)) return false;
        account.status = 'unhealthy';
        account.last_failure_at = nowIso();
        account.last_failure = USAGE_CREDENTIAL_REJECTED;
      } else {
        if (account.status !== 'unhealthy' || account.last_failure !== USAGE_CREDENTIAL_REJECTED) return false;
        account.status = 'healthy';
        delete account.last_failure;
      }
      await this.persist();
      return true;
    });
  }

  /**
   * Append an audit entry for something that happened outside this store.
   *
   * Spending a reset credit changes nothing here — the credit lives upstream —
   * but it is irreversible and worth the same durable record as a credential
   * rotation. Written through `serialized` so it cannot interleave with a
   * mutation mid-persist.
   */
  async recordExternalAudit(event, detail = {}) {
    return this.serialized(async () => {
      this.audit(String(event), detail);
      await this.persist();
      return true;
    });
  }

  async updateExternalAccountExpiry(id, expiresAt) {
    return this.serialized(async () => {
      const account = this.accountById(id);
      if (!account || account.provider !== 'codex'
        || account.external?.kind !== 'codex-credential') {
        throw new Error('Codex external account was not found');
      }
      const parsed = Date.parse(String(expiresAt ?? ''));
      if (!Number.isFinite(parsed)) throw new Error('Codex external account expiry is invalid');
      const normalized = new Date(parsed).toISOString();
      if (account.expires_at === normalized) return false;
      account.expires_at = normalized;
      await this.persist();
      return true;
    });
  }

  async updateAccountEmailLabel(id, emailLabel) {
    return this.serialized(async () => {
      const account = this.accountById(id);
      if (!account) throw new Error('account not found');
      if (account.provider !== 'claude') throw new Error('account is not a Claude account');
      const normalized = String(emailLabel ?? '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
        throw new Error('a valid account owner email is required');
      }
      account.email_label = normalized.slice(0, 160);
      this.audit('account_email_updated', { account_id: id });
      await this.persist();
      return account;
    });
  }

  /**
   * Turn the low-quota model guard on or off for one Codex account.
   *
   * Anyone who can reach the console can change this, which is the deployment's
   * own choice — so the audit records who, and what the setting was before. A
   * switch everybody shares is only manageable if turning it off leaves a
   * trace.
   */
  async setCodexModelGuard(id, { enabled, thresholdPercent, actor = null }) {
    return this.serialized(async () => {
      const account = this.accountById(id);
      if (!account) throw new Error('account not found');
      if (account.provider !== 'codex') throw new Error('account is not a Codex account');
      const guard = parseCodexGuardInput({ enabled, thresholdPercent });
      const previous = normalizeCodexGuard(account.codex_guard);
      account.codex_guard = {
        ...guard,
        updated_at: nowIso(),
        updated_by: typeof actor === 'string' && actor ? actor.slice(0, 160) : null,
      };
      this.audit('codex_model_guard_updated', {
        account_id: id,
        enabled: guard.enabled,
        threshold_percent: guard.threshold_percent,
        previous_enabled: previous.enabled,
        previous_threshold_percent: previous.threshold_percent,
        actor: account.codex_guard.updated_by,
      });
      await this.persist();
      return account;
    });
  }

  /**
   * Set one Claude account's reserve: the share of its weekly allowance the
   * gateway leaves alone, and the devices that may use the account regardless.
   *
   * An exemption names a machine handle or, for a credential issued before
   * handles existed, a device id. Each has to exist: a list that can hold
   * anything typed into a form would exempt nothing while looking like it did.
   */
  async setClaudeReserve(id, {
    enabled,
    thresholdPercent,
    exemptMachineIds = [],
    exemptDeviceIds = [],
    actor = null,
  }) {
    return this.serialized(async () => {
      const account = this.accountById(id);
      if (!account) throw new Error('account not found');
      if (account.provider !== 'claude') throw new Error('account is not a Claude account');
      const reserve = parseClaudeReserveInput({ enabled, thresholdPercent, exemptMachineIds, exemptDeviceIds });
      const previous = normalizeClaudeReserve(account.claude_reserve);
      // One the account already exempts may be kept even if its device rows
      // are gone; a new one has to be something the console issued.
      const knownMachines = new Set([
        ...previous.exempt_machine_ids,
        ...this.state.devices.map((device) => device.machine_id).filter(Boolean),
      ]);
      const knownDevices = new Set([
        ...previous.exempt_device_ids,
        ...this.state.devices.filter((device) => !device.machine_id).map((device) => device.id),
      ]);
      if (reserve.exempt_machine_ids.some((machineId) => !knownMachines.has(machineId))
        || reserve.exempt_device_ids.some((deviceId) => !knownDevices.has(deviceId))) {
        throw new Error('unknown exempt device');
      }
      account.claude_reserve = {
        ...reserve,
        updated_at: nowIso(),
        updated_by: auditActor(actor),
      };
      this.audit('claude_reserve_updated', {
        account_id: id,
        enabled: reserve.enabled,
        threshold_percent: reserve.threshold_percent,
        exempt_machines: reserve.exempt_machine_ids.length,
        exempt_devices: reserve.exempt_device_ids.length,
        previous_enabled: previous.enabled,
        previous_threshold_percent: previous.threshold_percent,
        previous_exempt_machines: previous.exempt_machine_ids.length,
        previous_exempt_devices: previous.exempt_device_ids.length,
        actor: auditActor(actor),
      });
      await this.persist();
      return account;
    });
  }

  /**
   * Stop (or allow again) the gateway spending one Codex account's credits once
   * its included quota is used up. Audited the same way as the low-quota guard,
   * and for the same reason: it is a shared switch, and credits are money.
   */
  async setCodexCreditGuard(id, { enabled, actor = null }) {
    return this.serialized(async () => {
      const account = this.accountById(id);
      if (!account) throw new Error('account not found');
      if (account.provider !== 'codex') throw new Error('account is not a Codex account');
      const previous = normalizeCodexCreditGuard(account.codex_credit_guard);
      account.codex_credit_guard = {
        enabled: enabled === true,
        updated_at: nowIso(),
        updated_by: typeof actor === 'string' && actor ? actor.slice(0, 160) : null,
      };
      this.audit('codex_credit_guard_updated', {
        account_id: id,
        enabled: account.codex_credit_guard.enabled,
        previous_enabled: previous.enabled,
        actor: account.codex_credit_guard.updated_by,
      });
      await this.persist();
      return account;
    });
  }

  /**
   * Set which accounts the gateway may move this account's devices to once its
   * allowance is used up, in the order they are tried. Audited like the
   * guards: it decides whose allowance other people's traffic spends.
   */
  async setAccountFailover(id, { enabled, backupAccountIds = [], actor = null }) {
    return this.serialized(async () => {
      const account = this.accountById(id);
      if (!account) throw new Error('account not found');
      if (!['claude', 'codex'].includes(account.provider)) {
        throw new Error('quota failover applies to Claude and Codex accounts only');
      }
      const backups = [];
      for (const backupId of Array.isArray(backupAccountIds) ? backupAccountIds : []) {
        if (typeof backupId !== 'string' || !backupId || backups.includes(backupId)) continue;
        if (backupId === id) throw new Error('an account cannot be its own backup');
        const backup = this.accountById(backupId);
        if (!backup) throw new Error('backup account not found');
        if (backup.provider !== account.provider) {
          throw new Error('a backup account must use the same provider');
        }
        // One way only: a private account may borrow from shared ones, a shared
        // account never hands its devices to a private one.
        if (isRestrictedAccount(backup) && !isRestrictedAccount(account)) {
          throw new Error('a private account cannot back up a shared account');
        }
        backups.push(backupId);
      }
      if (backups.length > FAILOVER_MAX_BACKUPS) {
        throw new Error(`at most ${FAILOVER_MAX_BACKUPS} backup accounts`);
      }
      if (enabled === true && backups.length === 0) {
        throw new Error('choose at least one backup account before turning failover on');
      }
      const previous = normalizeAccountFailover(account.failover);
      account.failover = {
        enabled: enabled === true,
        backup_account_ids: backups,
        updated_at: nowIso(),
        updated_by: typeof actor === 'string' && actor ? actor.slice(0, 160) : null,
      };
      this.audit('account_failover_updated', {
        account_id: id,
        enabled: account.failover.enabled,
        backup_account_ids: [...backups],
        previous_enabled: previous.enabled,
        previous_backup_account_ids: previous.backup_account_ids,
        actor: account.failover.updated_by,
      });
      await this.persist();
      return account;
    });
  }

  /**
   * Why an account cannot take failover traffic right now, or null if it can.
   * The same row-level checks a manual switch makes, without throwing: the
   * proxy asks this on the request path and simply skips a backup that fails.
   */
  failoverCandidateProblem(account, device = null) {
    if (device && !accountUsableByDevice(account, device)) return 'ACCOUNT_RESTRICTED';
    try {
      this.#assertSwitchableAccount(account);
      return null;
    } catch (error) {
      return error.code ?? 'ACCOUNT_UNAVAILABLE';
    }
  }

  /**
   * Move a device to a backup account because the account it was on ran out
   * of allowance. Recorded on the device so the move can be undone once the
   * home account resets, and audited as the gateway's doing, not a person's.
   *
   * Only moves a device that is still on `fromAccountId`: if somebody switched
   * it in the meantime, their choice stands and this is a no-op.
   */
  async failoverDeviceAccount({
    deviceId,
    homeAccountId,
    fromAccountId,
    toAccountId,
    returnAfterMs = null,
    reason = null,
    // 'expiring' for a move to an account whose week is about to reset
    // unused: returnAfterMs is then the end of the hold, and resetsAtMs the
    // account's weekly reset. See expiring-quota.js.
    kind = 'quota',
    resetsAtMs = null,
  }) {
    return this.serialized(async () => {
      const device = this.#deviceRecord(deviceId);
      if (device.revoked_at) return { outcome: 'revoked' };
      const policy = this.#deviceAccountPolicy(device);
      if (policy.selectedAccountId !== fromAccountId) return { outcome: 'moved_elsewhere' };
      const from = this.accountById(fromAccountId);
      const target = this.accountById(toAccountId);
      this.#assertSwitchableAccount(target);
      this.#assertAccountUsableByDevice(target, device);
      if (from?.provider !== target.provider) {
        throw storeError('backup account uses a different provider', 'DEVICE_CONFIGURATION_INVALID');
      }
      const before = this.#captureDeviceAccountFields(device);
      const previous = device.account_failover ?? null;
      const allowed = [...policy.allowedAccountIds];
      const allowedAdded = allowed.includes(toAccountId) ? [] : [toAccountId];
      allowed.push(...allowedAdded);
      device.allowed_account_ids = allowed;
      device.selected_account_id = toAccountId;
      device.account_failover = {
        // A second move (backup also ran out) keeps the original home, so the
        // eventual return goes back where the device started.
        home_account_id: previous?.home_account_id ?? homeAccountId ?? fromAccountId,
        account_id: toAccountId,
        // Every account this chain added to the allowlist, so the return can
        // take them back out instead of leaving the device a wider choice.
        allowed_added: [...new Set([...(previous?.allowed_added ?? []), ...allowedAdded])],
        at: nowIso(),
        return_after: Number.isFinite(returnAfterMs) ? new Date(returnAfterMs).toISOString() : null,
        ...(kind === 'expiring'
          ? {
            kind: 'expiring',
            hold_until: Number.isFinite(returnAfterMs) ? new Date(returnAfterMs).toISOString() : null,
            resets_at: Number.isFinite(resetsAtMs) ? new Date(resetsAtMs).toISOString() : null,
            // Where the device was when it was lent to the expiring account:
            // somewhere to go back to if home still cannot take it.
            from_account_id: fromAccountId,
          }
          : {}),
      };
      this.audit('device_account_failover', this.#deviceAccountAudit({
        device,
        previousAccountId: fromAccountId,
        nextAccountId: toAccountId,
        outcome: 'success',
        reason,
        allowedAdded,
        actor: kind === 'expiring' ? 'gateway:expiring-quota' : 'gateway:quota-failover',
      }));
      try {
        await this.persist();
      } catch (error) {
        this.#restoreDeviceAccountFields(device, before);
        throw error;
      }
      return { outcome: 'success' };
    });
  }

  #failbackHome(device, policy) {
    const marker = device.account_failover;
    if (!marker) return null;
    const home = this.accountById(marker.home_account_id);
    return home && home.id !== marker.account_id && home.provider === this.accountById(marker.account_id)?.provider
      && policy.selectedAccountId === marker.account_id
      && policy.allowedAccountIds.includes(home.id)
      && !this.failoverCandidateProblem(home, device) ? home : null;
  }

  #applyFailback(device, policy, home, reason, actor) {
    const marker = device.account_failover;
    delete device.account_failover;
    device.selected_account_id = home.id;
    const added = Array.isArray(marker.allowed_added) ? marker.allowed_added : [];
    const allowed = policy.allowedAccountIds.filter(
      (id) => id === home.id || id === device.account_id || !added.includes(id),
    );
    device.allowed_account_ids = allowed;
    this.audit('device_account_failback', this.#deviceAccountAudit({
      device,
      previousAccountId: policy.selectedAccountId,
      nextAccountId: home.id,
      outcome: 'success',
      reason,
      actor,
    }));
  }

  /**
   * Put a failed-over device back on its home account. A device somebody has
   * since moved by hand has no marker any more and is left alone.
   */
  async failbackDeviceAccount({ deviceId, reason = null, actor = 'gateway:quota-failover' }) {
    return this.serialized(async () => {
      const device = this.#deviceRecord(deviceId);
      const marker = device.account_failover;
      if (!marker || device.revoked_at) return { outcome: 'noop' };
      const before = this.#captureDeviceAccountFields(device);
      const policy = this.#deviceAccountPolicy(device);
      const home = this.#failbackHome(device, policy);
      if (!home) delete device.account_failover;
      if (home && !String(actor).startsWith('gateway:')) device.account_chosen_at = nowIso();
      if (home) this.#applyFailback(device, policy, home, reason, actor);
      try {
        await this.persist();
      } catch (error) {
        this.#restoreDeviceAccountFields(device, before);
        throw error;
      }
      return { outcome: home ? 'success' : 'cleared' };
    });
  }

  /**
   * The console-wide expiring-quota settings, normalized. Read on every
   * request that might fail over; see expiring-quota.js.
   */
  expiringQuotaSettings() {
    return normalizeExpiringQuota(this.state.expiring_quota);
  }

  /** Change the expiring-quota settings from the console's form. */
  async setExpiringQuota({ enabled, windowHours, startPercent, endPercent, holdHours, actor = null }) {
    return this.serialized(async () => {
      const parsed = parseExpiringQuotaInput({ enabled, windowHours, startPercent, endPercent, holdHours });
      const previous = normalizeExpiringQuota(this.state.expiring_quota);
      this.state.expiring_quota = {
        ...previous,
        ...parsed,
        updated_at: nowIso(),
        updated_by: auditActor(actor),
      };
      this.audit('expiring_quota_updated', {
        ...parsed,
        previous_enabled: previous.enabled,
        actor: this.state.expiring_quota.updated_by,
      });
      await this.persist();
      return normalizeExpiringQuota(this.state.expiring_quota);
    });
  }

  /**
   * Leave an account out of expiring quota, or take it back in. An excluded
   * account is never moved to for it; its own devices still move off it.
   */
  async setExpiringQuotaExclusion(accountId, { excluded, actor = null }) {
    return this.serialized(async () => {
      const account = this.accountById(accountId);
      if (!account) throw new Error('account not found');
      const previous = normalizeExpiringQuota(this.state.expiring_quota);
      const ids = previous.excluded_account_ids.filter((id) => id !== accountId && this.accountById(id));
      if (excluded === true) ids.push(accountId);
      this.state.expiring_quota = {
        ...(this.state.expiring_quota ?? {}),
        excluded_account_ids: ids,
        updated_at: nowIso(),
        updated_by: auditActor(actor),
      };
      this.audit('expiring_quota_exclusion_updated', {
        account_id: accountId,
        excluded: excluded === true,
        actor: this.state.expiring_quota.updated_by,
      });
      await this.persist();
      return normalizeExpiringQuota(this.state.expiring_quota);
    });
  }

  /**
   * The console-wide model block rules, normalized, in the order they are
   * checked. Read on every gated request, so it returns what is stored rather
   * than a copy built for editing.
   */
  /** The Codex model policy's rules and preferences (codex-model-policy.js). */
  codexModelRules() {
    return normalizeCodexModelRules(this.state.codex_model_rules);
  }

  codexModelPreferences() {
    return normalizeCodexModelPreferences(this.state.codex_model_preferences);
  }

  modelBlockRules() {
    return normalizeModelBlockRules(this.state.model_block_rules);
  }

  /** The third-party platform's settings, without its key. */
  relaySettings() {
    return { ...normalizeRelay(this.state.relay), has_key: Boolean(this.state.relay?.credential) };
  }

  relayApiKey() {
    const credential = this.state.relay?.credential;
    if (!credential) return null;
    try {
      return decryptJson(this.masterKey, credential, 'relay:credential:v1')?.api_key ?? null;
    } catch {
      return null;
    }
  }

  /**
   * Point the console at a third-party platform. The key is encrypted like an
   * account credential and never rendered back; leaving it empty keeps the one
   * already stored, so the address can be corrected without pasting it again.
   */
  async setRelayPlatform({ name, baseUrl, apiKey = '', actor = null }) {
    return this.serialized(async () => {
      const base = relayBaseUrl(baseUrl);
      if (!base) throw new Error('a valid http(s) platform address is required');
      const label = String(name ?? '').trim().slice(0, 64);
      if (!/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,63}$/.test(label)) {
        throw new Error('a platform name of letters, digits, space, dot, dash or underscore is required');
      }
      const key = String(apiKey ?? '').trim();
      const previous = this.state.relay ?? {};
      if (!key && !previous.credential) throw new Error('a platform API key is required');
      if (key && !/^[\x21-\x7e]{8,512}$/.test(key)) throw new Error('the platform API key looks malformed');
      this.state.relay = {
        ...previous,
        name: label,
        base_url: base,
        credential: key ? encryptJson(this.masterKey, { api_key: key }, 'relay:credential:v1') : previous.credential,
        allowed_models: normalizeRelay(previous).allowed_models,
        updated_at: nowIso(),
        updated_by: auditActor(actor),
      };
      this.audit('relay_platform_updated', {
        name: label,
        base_url: base,
        key_replaced: Boolean(key),
        previous_base_url: previous.base_url ?? null,
        actor: auditActor(actor),
      });
      await this.persist();
      return this.relaySettings();
    });
  }

  /** Allow or stop one platform model. Audited: it decides what the shared key pays for. */
  async setRelayModelAllowed({ model, allowed, actor = null }) {
    return this.serialized(async () => {
      const name = relayModelName(model);
      if (!name) throw new Error('a valid model name is required');
      if (!this.state.relay?.base_url) throw new Error('configure the platform first');
      const current = normalizeRelay(this.state.relay).allowed_models;
      const next = allowed
        ? (current.includes(name) ? current : [...current, name])
        : current.filter((entry) => entry !== name);
      if (next.length > RELAY_MAX_ALLOWED_MODELS) {
        throw new Error(`at most ${RELAY_MAX_ALLOWED_MODELS} models can be allowed`);
      }
      this.state.relay = { ...this.state.relay, allowed_models: next, updated_at: nowIso(), updated_by: auditActor(actor) };
      this.audit(allowed ? 'relay_model_allowed' : 'relay_model_disallowed', {
        model: name,
        allowed_models: [...next],
        actor: auditActor(actor),
      });
      await this.persist();
      return this.relaySettings();
    });
  }

  #storedRelayChains() {
    // Asked on every inference request, to see whether the model named is a
    // chain's; the stored array is replaced, never edited, on a change.
    const stored = this.state.relay_chains;
    if (!this.relayChainCache || this.relayChainCache.stored !== stored) {
      const chains = normalizeRelayChains(stored);
      this.relayChainCache = { stored, chains, shown: chains.map(publicRelayChain) };
    }
    return this.relayChainCache;
  }

  /** The source chains, without any source's key. */
  relayChains() {
    return this.#storedRelayChains().shown;
  }

  relaySourceApiKey(model, sourceId) {
    const source = this.#storedRelayChains().chains
      .find((chain) => chain.model === model)?.sources
      .find((entry) => entry.id === sourceId);
    if (!source?.credential) return null;
    try {
      return decryptJson(this.masterKey, source.credential, `relay:source:${sourceId}:v1`)?.api_key ?? null;
    } catch {
      return null;
    }
  }

  #writeRelayChains(chains) {
    this.state.relay_chains = chains;
  }

  /**
   * Create a chain, or change the names of one. `model` is the name clients
   * use; `previousModel` names the chain being renamed.
   */
  async saveRelayChain({ model, aliases = '', previousModel = null, actor = null }) {
    return this.serialized(async () => {
      const chains = this.#storedRelayChains().chains;
      const existing = previousModel ? chains.find((chain) => chain.model === previousModel) : null;
      if (previousModel && !existing) throw new Error('unknown chain');
      const names = parseRelayChainInput({ model, aliases }, { others: chains.filter((chain) => chain !== existing) });
      if (!existing && chains.length >= RELAY_MAX_CHAINS) throw new Error(`at most ${RELAY_MAX_CHAINS} chains`);
      const next = {
        ...(existing ?? { sources: [] }),
        ...names,
        updated_at: nowIso(),
        updated_by: auditActor(actor),
      };
      this.#writeRelayChains(existing
        ? chains.map((chain) => (chain === existing ? next : chain))
        : [...chains, next]);
      this.audit(existing ? 'relay_chain_updated' : 'relay_chain_created', {
        model: names.model,
        aliases: names.aliases,
        previous_model: existing?.model ?? null,
        previous_aliases: existing?.aliases ?? null,
        actor: auditActor(actor),
      });
      await this.persist();
      return this.relayChains();
    });
  }

  async deleteRelayChain({ model, actor = null }) {
    return this.serialized(async () => {
      const chains = this.#storedRelayChains().chains;
      const existing = chains.find((chain) => chain.model === model);
      if (!existing) throw new Error('unknown chain');
      this.#writeRelayChains(chains.filter((chain) => chain !== existing));
      this.audit('relay_chain_deleted', {
        model: existing.model,
        aliases: existing.aliases,
        sources: existing.sources.map((source) => source.name),
        actor: auditActor(actor),
      });
      await this.persist();
      return this.relayChains();
    });
  }

  #changeRelaySources(model, change) {
    const chains = this.#storedRelayChains().chains;
    const chain = chains.find((entry) => entry.model === model);
    if (!chain) throw new Error('unknown chain');
    const sources = change(chain.sources);
    this.#writeRelayChains(chains.map((entry) => (entry === chain
      ? { ...chain, sources, updated_at: nowIso() }
      : entry)));
    return chain;
  }

  /**
   * Add a source to a chain (at the end), or change one. Its key is encrypted
   * like an account credential and never rendered back; leaving it empty keeps
   * the one already stored.
   */
  async saveRelaySource({ model, sourceId = null, actor = null, ...input }) {
    return this.serialized(async () => {
      const { source, apiKey } = parseRelaySourceInput(input);
      let saved;
      let previous = null;
      this.#changeRelaySources(model, (sources) => {
        previous = sourceId ? sources.find((entry) => entry.id === sourceId) : null;
        if (sourceId && !previous) throw new Error('unknown source');
        if (sources.some((entry) => entry !== previous && entry.name === source.name)) {
          throw new Error(`this chain already has a source named "${source.name}"`);
        }
        if (!previous && sources.length >= RELAY_MAX_SOURCES) throw new Error(`at most ${RELAY_MAX_SOURCES} sources in a chain`);
        const id = previous?.id ?? randomBytes(6).toString('hex');
        saved = {
          ...source,
          // The form that changes a source does not say whether it is switched
          // on; saving it must not switch a rested source back on.
          enabled: input.enabled === undefined && previous ? previous.enabled : source.enabled,
          // Nor forget the balance it was last told it holds.
          ...(previous?.balance_anchor && source.kind === 'endpoint' ? { balance_anchor: previous.balance_anchor } : {}),
          id,
          credential: source.kind !== 'endpoint'
            ? null
            : (apiKey
              ? encryptJson(this.masterKey, { api_key: apiKey }, `relay:source:${id}:v1`)
              : (previous?.credential ?? null)),
        };
        return previous
          ? sources.map((entry) => (entry === previous ? saved : entry))
          : [...sources, saved];
      });
      const { credential, ...shown } = saved;
      const { credential: previousCredential, ...previousShown } = previous ?? {};
      this.audit(previous ? 'relay_source_updated' : 'relay_source_added', {
        model,
        source: shown,
        previous: previous ? previousShown : null,
        key_replaced: Boolean(apiKey),
        actor: auditActor(actor),
      });
      await this.persist();
      return this.relayChains();
    });
  }

  /**
   * Say what a source with its own address holds now, in dollars, or clear
   * it with null. The console's estimate of its balance counts down from here.
   */
  async setRelaySourceBalance({ model, sourceId, usd, actor = null, nowMs = Date.now() }) {
    return this.serialized(async () => {
      let name = null;
      this.#changeRelaySources(model, (sources) => {
        const source = sources.find((entry) => entry.id === sourceId);
        if (!source) throw new Error('unknown source');
        if (source.kind !== 'endpoint') throw new Error('the platform\'s balance is read from the platform itself');
        name = source.name;
        const next = { ...source };
        if (usd === null) delete next.balance_anchor;
        else next.balance_anchor = { usd, at_ms: nowMs, by: auditActor(actor) };
        return sources.map((entry) => (entry === source ? next : entry));
      });
      this.audit('relay_source_balance_set', { model, source: name, usd, actor: auditActor(actor) });
      await this.persist();
      return this.relayChains();
    });
  }

  /** Enable or rest a source without losing its place or its key. */
  async setRelaySourceEnabled({ model, sourceId, enabled, actor = null }) {
    return this.serialized(async () => {
      let name = null;
      this.#changeRelaySources(model, (sources) => {
        const source = sources.find((entry) => entry.id === sourceId);
        if (!source) throw new Error('unknown source');
        name = source.name;
        return sources.map((entry) => (entry === source ? { ...source, enabled: enabled === true } : entry));
      });
      this.audit(enabled === true ? 'relay_source_enabled' : 'relay_source_disabled', {
        model,
        source: name,
        actor: auditActor(actor),
      });
      await this.persist();
      return this.relayChains();
    });
  }

  /** Move a source one place up or down its chain: order is preference. */
  async moveRelaySource({ model, sourceId, direction, actor = null }) {
    return this.serialized(async () => {
      if (!['up', 'down'].includes(direction)) throw new Error('unknown direction');
      let order = null;
      this.#changeRelaySources(model, (sources) => {
        const at = sources.findIndex((entry) => entry.id === sourceId);
        if (at === -1) throw new Error('unknown source');
        const to = direction === 'up' ? at - 1 : at + 1;
        const next = [...sources];
        if (to >= 0 && to < next.length) [next[at], next[to]] = [next[to], next[at]];
        order = next.map((entry) => entry.name);
        return next;
      });
      this.audit('relay_source_moved', { model, order, actor: auditActor(actor) });
      await this.persist();
      return this.relayChains();
    });
  }

  async deleteRelaySource({ model, sourceId, actor = null }) {
    return this.serialized(async () => {
      let name = null;
      this.#changeRelaySources(model, (sources) => {
        const source = sources.find((entry) => entry.id === sourceId);
        if (!source) throw new Error('unknown source');
        name = source.name;
        return sources.filter((entry) => entry !== source);
      });
      this.audit('relay_source_deleted', { model, source: name, actor: auditActor(actor) });
      await this.persist();
      return this.relayChains();
    });
  }

  /**
   * Replace every chain from a description, as `cli.js relay-chain import`
   * reads it. A source that keeps its name within its chain keeps its id and,
   * unless a new key is given, its key.
   */
  async importRelayChains({ chains, actor = null }) {
    return this.serialized(async () => {
      if (!Array.isArray(chains)) throw new Error('chains must be a list');
      if (chains.length > RELAY_MAX_CHAINS) throw new Error(`at most ${RELAY_MAX_CHAINS} chains`);
      const before = this.#storedRelayChains().chains;
      const next = [];
      for (const entry of chains) {
        const names = parseRelayChainInput({ model: entry?.model, aliases: entry?.aliases ?? [] }, { others: next });
        const previous = before.find((chain) => chain.model === names.model);
        const sources = [];
        for (const item of Array.isArray(entry?.sources) ? entry.sources : []) {
          const { source, apiKey } = parseRelaySourceInput({
            ...item,
            input_usd_per_m: item?.price?.input_usd_per_m ?? item?.input_usd_per_m,
            output_usd_per_m: item?.price?.output_usd_per_m ?? item?.output_usd_per_m,
            cached_input_usd_per_m: item?.price?.cached_input_usd_per_m ?? item?.cached_input_usd_per_m,
          });
          if (sources.some((other) => other.name === source.name)) {
            throw new Error(`chain "${names.model}" names source "${source.name}" twice`);
          }
          const kept = previous?.sources.find((other) => other.name === source.name) ?? null;
          const id = kept?.id ?? randomBytes(6).toString('hex');
          sources.push({
            ...source,
            id,
            credential: source.kind !== 'endpoint'
              ? null
              : (apiKey
                ? encryptJson(this.masterKey, { api_key: apiKey }, `relay:source:${id}:v1`)
                : (kept?.kind === 'endpoint' ? kept.credential : null)),
          });
        }
        if (sources.length > RELAY_MAX_SOURCES) throw new Error(`at most ${RELAY_MAX_SOURCES} sources in a chain`);
        next.push({ ...names, sources, updated_at: nowIso(), updated_by: auditActor(actor) });
      }
      this.#writeRelayChains(next);
      this.audit('relay_chains_imported', {
        chains: next.map((chain) => ({
          model: chain.model,
          aliases: chain.aliases,
          sources: chain.sources.map((source) => source.name),
        })),
        actor: auditActor(actor),
      });
      await this.persist();
      return this.relayChains();
    });
  }

  /**
   * Add, change or remove a block rule. Like the low-quota guard, anyone who
   * can reach the console may do this, so every change is audited with who
   * made it and what the rule was before.
   */
  async addModelBlockRule({ patterns, messageZh, messageEn, enabled, actor = null }) {
    return this.serialized(async () => {
      const rule = parseModelBlockRuleInput({ patterns, messageZh, messageEn, enabled });
      const rules = normalizeModelBlockRules(this.state.model_block_rules);
      if (rules.length >= MODEL_BLOCK_MAX_RULES) {
        throw new Error(`the console holds at most ${MODEL_BLOCK_MAX_RULES} block rules`);
      }
      const at = nowIso();
      const stored = {
        id: randomToken(12),
        ...rule,
        created_at: at,
        updated_at: at,
        updated_by: auditActor(actor),
      };
      this.state.model_block_rules = [...rules, stored];
      this.audit('model_block_rule_added', {
        rule_id: stored.id,
        enabled: stored.enabled,
        patterns: stored.patterns,
        actor: stored.updated_by,
      });
      await this.persist();
      return stored;
    });
  }

  async updateModelBlockRule(id, { patterns, messageZh, messageEn, enabled, actor = null }) {
    return this.serialized(async () => {
      const rule = parseModelBlockRuleInput({ patterns, messageZh, messageEn, enabled });
      const rules = normalizeModelBlockRules(this.state.model_block_rules);
      const index = rules.findIndex((candidate) => candidate.id === id);
      if (index < 0) throw new Error('block rule not found');
      const previous = rules[index];
      rules[index] = {
        ...previous,
        ...rule,
        updated_at: nowIso(),
        updated_by: auditActor(actor),
      };
      this.state.model_block_rules = rules;
      this.audit('model_block_rule_updated', {
        rule_id: id,
        enabled: rule.enabled,
        patterns: rule.patterns,
        previous_enabled: previous.enabled,
        previous_patterns: previous.patterns,
        message_changed: previous.message_zh !== rule.message_zh
          || previous.message_en !== rule.message_en,
        actor: rules[index].updated_by,
      });
      await this.persist();
      return rules[index];
    });
  }

  async deleteModelBlockRule(id, { actor = null } = {}) {
    return this.serialized(async () => {
      const rules = normalizeModelBlockRules(this.state.model_block_rules);
      const previous = rules.find((candidate) => candidate.id === id);
      if (!previous) throw new Error('block rule not found');
      this.state.model_block_rules = rules.filter((candidate) => candidate.id !== id);
      this.audit('model_block_rule_deleted', {
        rule_id: id,
        previous_enabled: previous.enabled,
        previous_patterns: previous.patterns,
        actor: auditActor(actor),
      });
      await this.persist();
    });
  }

  /**
   * Add, change or remove a Codex model rule or preference. Audited like a
   * block rule: these decide which account a turn may run on, and "why did my
   * request stop working" has to be answerable from the log.
   */
  async saveCodexModelRule(id, { plan, accountId, patterns, enabled, actor = null }) {
    return this.#savePolicyEntry({
      key: 'codex_model_rules',
      id,
      max: CODEX_MODEL_POLICY_MAX_RULES,
      what: 'model rule',
      normalize: normalizeCodexModelRules,
      parse: () => parseCodexModelRuleInput({ plan, accountId, patterns, enabled }, {
        accountExists: (candidate) => this.accountById(candidate)?.provider === 'codex',
      }),
      summary: (entry) => ({ plan: entry.plan, account_id: entry.account_id, patterns: entry.patterns }),
      actor,
    });
  }

  async deleteCodexModelRule(id, { actor = null } = {}) {
    return this.#deletePolicyEntry({
      key: 'codex_model_rules', id, what: 'model rule', normalize: normalizeCodexModelRules, actor,
    });
  }

  async saveCodexModelPreference(id, { patterns, plans, enabled, actor = null }) {
    return this.#savePolicyEntry({
      key: 'codex_model_preferences',
      id,
      max: CODEX_MODEL_POLICY_MAX_PREFERENCES,
      what: 'model preference',
      normalize: normalizeCodexModelPreferences,
      parse: () => parseCodexModelPreferenceInput({ patterns, plans, enabled }),
      summary: (entry) => ({ patterns: entry.patterns, plans: entry.plans }),
      actor,
    });
  }

  async deleteCodexModelPreference(id, { actor = null } = {}) {
    return this.#deletePolicyEntry({
      key: 'codex_model_preferences', id, what: 'model preference', normalize: normalizeCodexModelPreferences, actor,
    });
  }

  // `id` null adds an entry; otherwise the entry with that id is replaced.
  async #savePolicyEntry({ key, id, max, what, normalize, parse, summary, actor }) {
    return this.serialized(async () => {
      const entry = parse();
      const entries = normalize(this.state[key]);
      const event = `codex_${what.replace(' ', '_')}`;
      const at = nowIso();
      if (id === null) {
        if (entries.length >= max) throw new Error(`the console holds at most ${max} Codex ${what}s`);
        const stored = { id: randomToken(12), ...entry, created_at: at, updated_at: at, updated_by: auditActor(actor) };
        this.state[key] = [...entries, stored];
        this.audit(`${event}_added`, { id: stored.id, enabled: stored.enabled, ...summary(stored), actor: stored.updated_by });
        await this.persist();
        return stored;
      }
      const index = entries.findIndex((candidate) => candidate.id === id);
      if (index < 0) throw new Error(`${what} not found`);
      const previous = entries[index];
      entries[index] = { ...previous, ...entry, updated_at: at, updated_by: auditActor(actor) };
      this.state[key] = entries;
      this.audit(`${event}_updated`, {
        id,
        enabled: entry.enabled,
        ...summary(entries[index]),
        previous_enabled: previous.enabled,
        previous: summary(previous),
        actor: entries[index].updated_by,
      });
      await this.persist();
      return entries[index];
    });
  }

  async #deletePolicyEntry({ key, id, what, normalize, actor }) {
    return this.serialized(async () => {
      const entries = normalize(this.state[key]);
      const previous = entries.find((candidate) => candidate.id === id);
      if (!previous) throw new Error(`${what} not found`);
      this.state[key] = entries.filter((candidate) => candidate.id !== id);
      this.audit(`codex_${what.replace(' ', '_')}_deleted`, {
        id,
        previous_enabled: previous.enabled,
        actor: auditActor(actor),
      });
      await this.persist();
    });
  }

  // Claude and Codex share one oauth_flows collection deliberately: one set of
  // rules for state digests, encrypted verifiers, supersession, and expiry.
  #openAuthorizationFlow({ account, verifier, state, initiatedBy, ttlMinutes, event }) {
    const now = Date.now();
    for (const flow of this.state.oauth_flows) {
      if (flow.account_id === account.id && !flow.used_at && Date.parse(flow.expires_at) > now) {
        flow.superseded_at = nowIso();
      }
    }
    const id = randomToken(12);
    const flow = {
      id,
      account_id: account.id,
      state_sha256: sha256(state),
      verifier: encryptJson(
        this.masterKey,
        { code_verifier: verifier },
        `oauth-flow:${id}:verifier:v1`,
      ),
      initiated_by: String(initiatedBy ?? '').slice(0, 160),
      created_at: nowIso(),
      expires_at: new Date(now + ttlMinutes * 60_000).toISOString(),
      used_at: null,
    };
    this.state.oauth_flows.push(flow);
    if (this.state.oauth_flows.length > 100) {
      this.state.oauth_flows.splice(0, this.state.oauth_flows.length - 100);
    }
    this.audit(event, {
      oauth_flow_id: id,
      account_id: account.id,
      initiated_by: flow.initiated_by,
    });
    return flow;
  }

  #decryptedFlow(flow) {
    const credential = decryptJson(
      this.masterKey,
      flow.verifier,
      `oauth-flow:${flow.id}:verifier:v1`,
    );
    return { ...flow, verifier: credential.code_verifier, state_sha256: undefined };
  }

  #liveFlowById(flowId) {
    const flow = this.state.oauth_flows.find((entry) => entry.id === flowId);
    if (!flow) throw new Error('authorization session was not found');
    if (flow.used_at) throw new Error('authorization session was already used');
    if (flow.superseded_at) throw new Error('authorization session was replaced');
    if (Date.parse(flow.expires_at) <= Date.now()) throw new Error('authorization session expired');
    return flow;
  }

  #flowByState({ accountId, state }) {
    const digest = sha256(state);
    const flow = [...this.state.oauth_flows].reverse().find((entry) => (
      entry.account_id === accountId && entry.state_sha256 === digest
    ));
    if (!flow) throw new Error('authorization session was not found; start again');
    if (flow.used_at) throw new Error('authorization session was already used');
    if (flow.superseded_at) throw new Error('authorization session was replaced; start again');
    if (Date.parse(flow.expires_at) <= Date.now()) {
      throw new Error('authorization session expired; start again');
    }
    return this.#decryptedFlow(flow);
  }

  async beginClaudeAuthorization({ accountId, verifier, state, initiatedBy, ttlMinutes = 15 }) {
    return this.serialized(async () => {
      const account = this.accountById(accountId);
      if (!account) throw new Error('account not found');
      if (account.provider !== 'claude') throw new Error('account is not a Claude account');
      if (!account.email_label) throw new Error('account owner email is required before authorization');
      const flow = this.#openAuthorizationFlow({
        account,
        verifier,
        state,
        initiatedBy,
        ttlMinutes,
        event: 'claude_authorization_started',
      });
      await this.persist();
      return { ...flow, verifier: undefined, state_sha256: undefined };
    });
  }

  async beginCodexAuthorization({
    accountId,
    verifier,
    state,
    initiatedBy,
    seedHome = null,
    ttlMinutes = 15,
  }) {
    return this.serialized(async () => {
      const account = this.accountById(accountId);
      if (!account) throw new Error('account not found');
      if (account.provider !== 'codex') throw new Error('account is not a Codex account');
      const flow = this.#openAuthorizationFlow({
        account,
        verifier,
        state,
        initiatedBy,
        ttlMinutes,
        event: 'codex_authorization_started',
      });
      // Pin the destination to this OAuth session. A service restart or config
      // change between Start and Complete must never redirect a single-use code
      // into a different account's credential home.
      flow.seed_home = seedHome ? resolve(seedHome) : null;
      await this.persist();
      return { ...flow, verifier: undefined, state_sha256: undefined };
    });
  }

  /**
   * A codex-credential home holds exactly one credential, so seeding it for a
   * second account overwrites the first account's — and the refresh token that
   * replaces is single-use, so the loss is permanent. Checked when a session
   * starts, where nothing is spent yet, and again before the write.
   */
  assertCodexSeedHome({ accountId, seedHome }) {
    if (!seedHome) return;
    // Canonicalized on both sides: `cli.js import-codex` stores `resolve(home)`,
    // so a trailing slash or a `/./` in the configured value would otherwise read
    // as a different home and wave through the overwrite this exists to stop.
    const target = resolve(seedHome);
    const account = this.accountById(accountId);
    const boundHome = account?.external?.home;
    if (boundHome && resolve(boundHome) !== target) {
      throw new Error(
        `${account.alias} holds its credential in ${boundHome}, not the configured seed home ${seedHome}`,
      );
    }
    const owner = this.state.accounts.find((entry) => (
      entry.id !== accountId && entry.external?.home && resolve(entry.external.home) === target
    ));
    if (owner) {
      throw new Error(
        `${owner.alias} already holds the credential in ${seedHome}; seeding this account would overwrite it`,
      );
    }
  }

  claudeAuthorizationByState({ accountId, state }) {
    return this.#flowByState({ accountId, state });
  }

  codexAuthorizationByState({ accountId, state }) {
    return this.#flowByState({ accountId, state });
  }

  async beginGeminiAuthorization({ accountId, verifier, state, initiatedBy, ttlMinutes = 15 }) {
    return this.serialized(async () => {
      const account = this.accountById(accountId);
      if (!account) throw new Error('account not found');
      if (account.provider !== 'gemini') throw new Error('account is not a Gemini account');
      const flow = this.#openAuthorizationFlow({
        account,
        verifier,
        state,
        initiatedBy,
        ttlMinutes,
        event: 'gemini_authorization_started',
      });
      await this.persist();
      return { ...flow, verifier: undefined, state_sha256: undefined };
    });
  }

  /** An administrator's limits for one Gemini account (gemini-guard.js). */
  async setGeminiGuard(id, input, { actor = null } = {}) {
    return this.serialized(async () => {
      const account = this.accountById(id);
      if (!account) throw new Error('account not found');
      if (account.provider !== 'gemini') throw new Error('account is not a Gemini account');
      const next = parseGeminiGuardInput(input);
      const previous = normalizeGeminiGuard(account.gemini_guard);
      account.gemini_guard = { ...next, updated_at: nowIso(), updated_by: auditActor(actor) };
      this.audit('gemini_guard_updated', { account_id: id, ...next, previous, actor: auditActor(actor) });
      await this.persist();
      return account;
    });
  }

  geminiAuthorizationByState({ accountId, state }) {
    return this.#flowByState({ accountId, state });
  }

  /**
   * Store a Gemini sign-in. Google's refresh token does not rotate, so unlike
   * Codex it is kept here, encrypted, beside the Cloud Code project it bills
   * to; access tokens are minted from it in memory and never stored.
   */
  async completeGeminiAuthorization({ flowId, refreshToken, email, projectId, plan = null }) {
    return this.serialized(async () => {
      const flow = this.#liveFlowById(flowId);
      const account = this.accountById(flow.account_id);
      if (!account || account.provider !== 'gemini') throw new Error('Gemini account was not found');
      const actualEmail = String(email ?? '').trim().toLowerCase();
      const expectedEmail = String(account.email_label ?? '').trim().toLowerCase();
      if (expectedEmail && actualEmail !== expectedEmail) {
        throw new Error(`authorized account email does not match ${expectedEmail}`);
      }
      if (typeof refreshToken !== 'string' || !refreshToken) throw new Error('Google did not return a refresh token');
      if (typeof projectId !== 'string' || !projectId) throw new Error('the account has no Cloud Code project');
      account.credential = encryptJson(
        this.masterKey,
        { refresh_token: refreshToken, project_id: projectId },
        `account:${account.id}:credential:v1`,
      );
      if (!account.email_label && actualEmail) account.email_label = actualEmail.slice(0, 160);
      account.gemini = { plan: plan ? String(plan).slice(0, 40) : null };
      account.status = 'healthy';
      account.expires_at = null;
      account.last_success_at = nowIso();
      delete account.last_failure;
      delete account.last_failure_at;
      flow.used_at = nowIso();
      delete flow.verifier;
      this.audit('gemini_authorization_completed', {
        oauth_flow_id: flow.id,
        account_id: account.id,
        email: actualEmail,
      });
      await this.persist();
      return account;
    });
  }

  #liveCodexFlow(accountId) {
    return [...this.state.oauth_flows].reverse().find((entry) => (
      entry.account_id === accountId
      && !entry.used_at
      && !entry.superseded_at
      && Date.parse(entry.expires_at) > Date.now()
    )) ?? null;
  }

  /**
   * Whether a pasted code can still be accepted, without decrypting the verifier.
   * The page uses this to keep the paste box on screen after a failed attempt, so
   * a mistyped paste does not force a fresh round trip through OpenAI.
   */
  pendingCodexAuthorization({ accountId }) {
    const flow = this.#liveCodexFlow(accountId);
    return flow ? { id: flow.id, expires_at: flow.expires_at } : null;
  }

  /**
   * A bare pasted code carries no state, so fall back to the account's single
   * live session. Starting a session supersedes the previous one, so there is
   * never more than one to choose between.
   */
  liveCodexAuthorization({ accountId }) {
    const flow = this.#liveCodexFlow(accountId);
    if (!flow) throw new Error('no authorization session is waiting for a code; start again');
    return this.#decryptedFlow(flow);
  }

  /**
   * Retire a completed Codex session. The credential itself is never passed in:
   * it belongs in a codex-credential home or in the operator's hands, never in
   * `state.json` or the audit log.
   */
  async completeCodexAuthorization({ flowId, seededHome = null, expiresAt = null }) {
    return this.serialized(async () => {
      const flow = this.#liveFlowById(flowId);
      const account = this.accountById(flow.account_id);
      if (!account || account.provider !== 'codex') throw new Error('Codex account was not found');
      flow.used_at = nowIso();
      delete flow.verifier;
      if (seededHome) this.#bindCodexSeed(account, seededHome, expiresAt);
      this.audit('codex_authorization_completed', {
        oauth_flow_id: flow.id,
        account_id: account.id,
        seeded_home: seededHome,
      });
      await this.persist();
      return account;
    });
  }

  /**
   * Which provider's client a device row belongs to: the provider of the
   * account it has selected, or of the one it was issued against when the
   * selection no longer resolves. The same rule the dashboard uses to put a row
   * in its Claude or Codex section, so a count taken here and a count taken off
   * that section agree.
   */
  #deviceProvider(device) {
    return this.accountById(device.selected_account_id)?.provider
      ?? this.accountById(device.account_id)?.provider
      ?? null;
  }

  /**
   * Which active Claude devices currently answer to `accountId`.
   *
   * Rows whose policy will not resolve are excluded rather than guessed at: the
   * dashboard already shows them as invalid, and a bulk move must not silently
   * decide what a malformed row meant.
   */
  devicesMatching({ accountId = null, memberLabel = null, group = null, provider = null } = {}) {
    const wantAccount = typeof accountId === 'string' && accountId ? accountId : null;
    const wantMember = typeof memberLabel === 'string' && memberLabel ? memberLabel : null;
    const wantGroup = typeof group === 'string' && group ? group : null;
    const wantProvider = typeof provider === 'string' && provider ? provider : null;
    if (!wantAccount && !wantMember && !wantGroup) return [];
    return this.state.devices.filter((device) => {
      if (device.revoked_at) return false;
      if (wantProvider && this.#deviceProvider(device) !== wantProvider) return false;
      if (wantMember && device.member_label !== wantMember) return false;
      // A machine can be in several groups, so this asks whether it is in this
      // one — not whether this one is its group.
      if (wantGroup && !(Array.isArray(device.groups) && device.groups.includes(wantGroup))) return false;
      if (!wantAccount) return true;
      try {
        return this.#deviceAccountPolicy(device).selectedAccountId === wantAccount;
      } catch {
        return false;
      }
    });
  }

  /**
   * Machine groups.
   *
   * The label lives on the credential row for now, because that is the only
   * thing this console can actually identify: every device on the production
   * host reports no machine handle, so `machine_id` is null across the board and
   * grouping by it would ship a feature nobody could use. When agents do report
   * handles, these move to the machine and the credential rows inherit from it —
   * which is why the registry is kept separate from the assignments, so only the
   * assignment side has to change.
   *
   * The registry exists so a name is typed once. Assigning the tenth machine to
   * a group should be a choice from a list, not the tenth chance to misspell it.
   */
  #groupRegistry() {
    if (!Array.isArray(this.state.device_groups)) this.state.device_groups = [];
    return this.state.device_groups;
  }

  deviceGroups() {
    return [...this.#groupRegistry()].sort((a, b) => a.localeCompare(b));
  }

  #normalizedGroupName(name) {
    const normalized = String(name ?? '').trim();
    if (!normalized) throw new Error('a group name is required');
    if (!/^[A-Za-z0-9][A-Za-z0-9._ -]{0,63}$/.test(normalized)) {
      throw new Error('a group name must start alphanumeric and use letters, digits, space, dot, dash or underscore');
    }
    return normalized;
  }

  async createDeviceGroup(name) {
    return this.serialized(async () => {
      const normalized = this.#normalizedGroupName(name);
      const registry = this.#groupRegistry();
      if (registry.includes(normalized)) throw new Error('that group already exists');
      registry.push(normalized);
      this.audit('device_group_created', { group: normalized });
      await this.persist();
      return normalized;
    });
  }

  async renameDeviceGroup(from, to) {
    return this.serialized(async () => {
      const previous = String(from ?? '').trim();
      const next = this.#normalizedGroupName(to);
      const registry = this.#groupRegistry();
      const index = registry.indexOf(previous);
      if (index === -1) throw new Error('that group does not exist');
      if (previous !== next && registry.includes(next)) throw new Error('that group already exists');
      registry[index] = next;
      // Assignments hold names, so a rename has to rewrite them. Doing it here,
      // in the same transaction, is what keeps a rename from orphaning members.
      for (const device of this.state.devices) {
        if (!Array.isArray(device.groups)) continue;
        device.groups = [...new Set(device.groups.map((g) => (g === previous ? next : g)))];
      }
      this.audit('device_group_renamed', { group: previous, renamed_to: next });
      await this.persist();
      return next;
    });
  }

  async deleteDeviceGroup(name) {
    return this.serialized(async () => {
      const target = String(name ?? '').trim();
      const registry = this.#groupRegistry();
      const index = registry.indexOf(target);
      if (index === -1) throw new Error('that group does not exist');
      registry.splice(index, 1);
      let removed = 0;
      for (const device of this.state.devices) {
        if (!Array.isArray(device.groups) || !device.groups.includes(target)) continue;
        device.groups = device.groups.filter((g) => g !== target);
        if (device.groups.length === 0) delete device.groups;
        removed += 1;
      }
      this.audit('device_group_deleted', { group: target, members_released: removed });
      await this.persist();
      return { group: target, membersReleased: removed };
    });
  }

  /** Replace a credential's groups outright; only registered names are accepted. */
  async setDeviceGroups(deviceId, names) {
    return this.serialized(async () => {
      const device = this.state.devices.find((entry) => entry.id === deviceId);
      if (!device) throw new Error('device not found');
      if (device.revoked_at) throw new Error('device is revoked');
      const registry = this.#groupRegistry();
      const wanted = [...new Set((Array.isArray(names) ? names : [names])
        .map((name) => String(name ?? '').trim())
        .filter(Boolean))];
      const unknown = wanted.filter((name) => !registry.includes(name));
      // Silently dropping an unknown name would look like the assignment worked.
      if (unknown.length) throw new Error(`no such group: ${unknown.join(', ')}`);
      if (wanted.length) device.groups = wanted;
      else delete device.groups;
      this.audit('device_groups_set', { device_id: device.id, groups: wanted });
      await this.persist();
      return wanted;
    });
  }

  /** The single-filter case, kept because it reads better where it is used. */
  devicesOnAccount(accountId) {
    return this.devicesMatching({ accountId });
  }

  /** Every member label currently attached to an active device, sorted. */
  activeMemberLabels() {
    const labels = new Set();
    for (const device of this.state.devices) {
      if (device.revoked_at) continue;
      if (typeof device.member_label === 'string' && device.member_label) {
        labels.add(device.member_label);
      }
    }
    return [...labels].sort((a, b) => a.localeCompare(b));
  }

  /**
   * Move every active device currently on `fromAccountId` to `selectedAccountId`.
   *
   * The device set is recomputed here rather than taken from the caller, so the
   * action is exactly "everything on A goes to B" and cannot be widened by a
   * tampered form. `expectedCount` is the guard against the set having changed
   * since the operator looked at it: switching thirty devices when the screen
   * said three is the mistake worth refusing outright.
   *
   * One `persist()` for the whole batch. Per-device persistence would be slow
   * and, worse, could leave half the fleet moved if it failed midway.
   */
  async bulkConfigureDeviceAccount({
    fromAccountId = null,
    memberLabel = null,
    group = null,
    selectedAccountId,
    expectedCount = null,
    actor = null,
    actorType = 'console',
  }) {
    return this.serialized(async () => {
      if (actorType !== 'console') {
        throw storeError('console policy is required', 'DEVICE_CONFIGURATION_INVALID');
      }
      if (typeof selectedAccountId !== 'string' || !selectedAccountId) {
        throw storeError('target account id is required', 'DEVICE_CONFIGURATION_INVALID');
      }
      if (fromAccountId && fromAccountId === selectedAccountId) {
        throw storeError('the target account is the one being moved from', 'DEVICE_CONFIGURATION_INVALID');
      }
      // Without a filter this would move the entire fleet. That is never what a
      // mis-click meant, so it is refused rather than guarded by the count alone.
      if (!fromAccountId && !memberLabel && !group) {
        throw storeError('a filter is required before moving anything', 'DEVICE_CONFIGURATION_INVALID');
      }
      const target = this.accountById(selectedAccountId);
      this.#assertSwitchableAccount(target);
      const source = fromAccountId ? this.accountById(fromAccountId) : null;
      if (source && source.provider !== target.provider) {
        throw storeError(
          'source and target accounts use different providers',
          'DEVICE_CONFIGURATION_INVALID',
        );
      }

      // Only devices of the target's provider. A machine group or a member can
      // hold both a Claude and a Codex credential, and the Codex one cannot move
      // to a Claude account — so it is not part of the set being moved, and
      // counting it would make every mixed group fail the count check below:
      // the dashboard counts one provider's section, and it would never match.
      const devices = this.devicesMatching({
        accountId: fromAccountId,
        memberLabel,
        group,
        provider: target.provider,
      });
      if (expectedCount !== null && devices.length !== expectedCount) {
        throw storeError(
          `the list changed: ${devices.length} devices match that selection now, not ${expectedCount}.`
          + ' Re-check the filter and try again.',
          'DEVICE_CONFIGURATION_STALE',
        );
      }
      if (devices.length === 0) {
        return { switched: [], skipped: [], targetAccountId: selectedAccountId };
      }

      const applied = [];
      const skipped = [];
      try {
        for (const device of devices) {
          const before = this.#captureDeviceAccountFields(device);
          this.pendingDeviceAccountFields.set(device.id, before);
          try {
            this.#assertDeviceMutable(device);
            const policy = this.#deviceAccountPolicy(device);
            this.#assertAccountUsableByDevice(target, device);
            if (policy.selectedAccountId === selectedAccountId) {
              // Already there. Filtering by member can catch devices spread over
              // several accounts, and counting a no-op as a move would overstate
              // what happened.
              throw storeError('already on the target account', 'DEVICE_CONFIGURATION_NOOP');
            }
            const currentProvider = this.accountById(policy.selectedAccountId)?.provider;
            if (currentProvider && currentProvider !== target.provider) {
              throw storeError(
                'device is configured for a different provider',
                'DEVICE_CONFIGURATION_INVALID',
              );
            }
            const allowed = [...policy.allowedAccountIds];
            const allowedAdded = allowed.includes(selectedAccountId) ? [] : [selectedAccountId];
            allowed.push(...allowedAdded);
            device.allowed_account_ids = allowed;
            device.selected_account_id = selectedAccountId;
            delete device.account_failover;
            device.account_chosen_at = nowIso();
            applied.push({ device, before, previousAccountId: policy.selectedAccountId, allowedAdded });
          } catch (error) {
            // One bad row must not sink the batch; it is reported instead.
            this.#restoreDeviceAccountFields(device, before);
            this.pendingDeviceAccountFields.delete(device.id);
            skipped.push({ deviceId: device.id, reason: error.message });
          }
        }

        for (const entry of applied) {
          this.audit('device_account_configured', this.#deviceAccountAudit({
            device: entry.device,
            previousAccountId: entry.previousAccountId,
            nextAccountId: selectedAccountId,
            outcome: 'success',
            reason: 'bulk',
            allowedAdded: entry.allowedAdded,
            actor,
            actorType,
          }));
        }
        await this.persist();
      } catch (error) {
        for (const entry of applied) {
          this.#restoreDeviceAccountFields(entry.device, entry.before);
        }
        for (const entry of applied) this.pendingDeviceAccountFields.delete(entry.device.id);
        throw error;
      }
      for (const entry of applied) this.pendingDeviceAccountFields.delete(entry.device.id);
      return {
        switched: applied.map((entry) => entry.device.id),
        skipped,
        targetAccountId: selectedAccountId,
      };
    });
  }

  /**
   * Record that a credential was written into `seededHome`, and mark the account
   * healthy again.
   *
   * Shared by the OAuth completion above and the pasted-credential route, so the
   * two cannot drift: however a credential arrives, the account records the same
   * thing — where to read its health, never the credential itself.
   */
  #bindCodexSeed(account, seededHome, expiresAt) {
    // Only where to read the credential's health, never the credential.
    account.external ??= { kind: 'codex-credential', home: seededHome };
    account.status = 'stored';
    account.expires_at = expiresAt;
    account.last_success_at = nowIso();
    delete account.last_failure;
    delete account.last_failure_at;
  }

  /**
   * The pasted-credential counterpart of `completeCodexAuthorization`: same
   * binding, no OAuth session, because there was no redirect to carry one.
   */
  async recordCodexSeed({ accountId, seededHome, expiresAt = null, actor = null }) {
    return this.serialized(async () => {
      const account = this.accountById(accountId);
      if (!account || account.provider !== 'codex') throw new Error('Codex account was not found');
      if (!seededHome) throw new Error('a seeded home is required');
      this.#bindCodexSeed(account, seededHome, expiresAt);
      // The credential is never an argument here, so it can never reach the log.
      this.audit('codex_credential_pasted', {
        account_id: account.id,
        seeded_home: seededHome,
        actor,
      });
      await this.persist();
      return account;
    });
  }

  async completeClaudeAuthorization({ flowId, accessToken, emailAddress, expiresAt, scope = null }) {
    return this.serialized(async () => {
      const flow = this.#liveFlowById(flowId);
      const account = this.accountById(flow.account_id);
      if (!account || account.provider !== 'claude') throw new Error('Claude account was not found');
      const expectedEmail = String(account.email_label ?? '').trim().toLowerCase();
      const actualEmail = String(emailAddress ?? '').trim().toLowerCase();
      if (!actualEmail) throw new Error('Claude did not return an account email; credential was not stored');
      if (actualEmail !== expectedEmail) {
        throw new Error(`authorized account email does not match ${expectedEmail}`);
      }
      if (typeof accessToken !== 'string' || !accessToken.startsWith('sk-ant-oat')) {
        throw new Error('Claude did not return a valid inference token');
      }
      account.credential = encryptJson(
        this.masterKey,
        {
          oauth_token: accessToken,
          ...(typeof scope === 'string' && scope ? { scope } : {}),
        },
        `account:${account.id}:credential:v1`,
      );
      account.status = 'healthy';
      account.expires_at = expiresAt;
      account.last_success_at = nowIso();
      delete account.last_failure;
      delete account.last_failure_at;
      flow.used_at = nowIso();
      delete flow.verifier;
      this.audit('claude_authorization_completed', {
        oauth_flow_id: flow.id,
        account_id: account.id,
        email: actualEmail,
      });
      await this.persist();
      return account;
    });
  }

  async createEnrollment({ accountId, memberLabel, ttlMinutes = 30 }) {
    return this.serialized(async () => {
      const account = this.accountById(accountId);
      if (!account) throw new Error('account not found');
      // A code is redeemed without a machine name, so the device it makes could
      // never be on a private account's list.
      if (isRestrictedAccount(account)) {
        throw new Error('a private account is issued from the setup form with a machine name, not by enrollment code');
      }
      const code = randomToken(24);
      const record = {
        id: randomToken(12),
        code_sha256: sha256(code),
        account_id: accountId,
        member_label: String(memberLabel ?? '').slice(0, 160),
        created_at: nowIso(),
        expires_at: new Date(Date.now() + ttlMinutes * 60_000).toISOString(),
        used_at: null,
      };
      this.state.enrollments.push(record);
      this.audit('enrollment_created', {
        enrollment_id: record.id,
        account_id: accountId,
        member_label: record.member_label,
      });
      await this.persist();
      return { code, record };
    });
  }

  enrollmentByCode(code) {
    const digest = sha256(code);
    return this.state.enrollments.find((record) => record.code_sha256 === digest) ?? null;
  }

  async redeemEnrollment({ code, deviceName, machineId = null, admitMachine = false }) {
    return this.serialized(async () => {
      const enrollment = this.enrollmentByCode(code);
      if (!enrollment) throw new Error('enrollment code not found');
      if (enrollment.used_at) throw new Error('enrollment code was already used');
      if (Date.parse(enrollment.expires_at) <= Date.now()) throw new Error('enrollment code expired');
      const account = this.accountById(enrollment.account_id);
      if (!account) throw new Error('account no longer exists');

      const { token, device } = buildDevice({
        account,
        memberLabel: enrollment.member_label,
        deviceName,
        machineId,
      });
      this.#admitIssuedDevice(account, device, admitMachine);
      enrollment.used_at = nowIso();
      enrollment.device_id = device.id;
      this.state.devices.push(device);
      this.audit('device_enrolled', {
        device_id: device.id,
        account_id: account.id,
        member_label: device.member_label,
        name: device.name,
        ...(device.machine_id ? { machine_id: device.machine_id } : {}),
      });
      await this.persist();
      return { account, device, token };
    });
  }

  async issueDeviceCredential({
    accountId,
    memberLabel,
    deviceName,
    machineId = null,
    admitMachine = false,
    memberVisible = false,
  }) {
    return this.serialized(async () => {
      const account = this.accountById(accountId);
      if (!account) throw new Error('account not found');
      // "Usable" means something different per provider, because the console
      // holds the two credentials in different places by design: a Claude
      // credential is stored here, encrypted, while a Codex account keeps only
      // a pointer to the home the refresh centre publishes into. Demanding
      // `credential` of both made Codex permanently unissuable, which is what
      // left the Codex gateway route unreachable in practice.
      const usable = account.provider === 'codex' && !isCodexApiKeyAccount(account)
        ? account.external?.kind === 'codex-credential'
        : Boolean(account.credential)
          && (account.provider !== 'bedrock'
            || Boolean(account.bedrock?.region && account.bedrock?.model_id));
      if (!usable) {
        throw new Error('account is not available for gateway self-service');
      }
      if (account.expires_at && Date.parse(account.expires_at) <= Date.now()) {
        throw new Error('account credential is expired');
      }
      const normalizedMember = String(memberLabel ?? '').slice(0, 160);
      const duplicate = this.state.devices.some((device) => (
        !device.revoked_at
        && device.account_id === account.id
        && device.member_label === normalizedMember
        && device.name === deviceName
      ));
      if (duplicate) throw new Error('an active credential already exists for this device name');

      const { token, device } = buildDevice({
        account,
        memberLabel: normalizedMember,
        deviceName,
        machineId,
      });
      this.#admitIssuedDevice(account, device, admitMachine);
      // Shown on the member page's device list. A member's own issuance is
      // theirs to manage; anything else waits for an administrator to show it.
      if (memberVisible) device.member_visible = true;
      this.state.devices.push(device);
      this.audit('device_self_enrolled', {
        device_id: device.id,
        account_id: account.id,
        member_label: device.member_label,
        name: device.name,
        ...(device.machine_id ? { machine_id: device.machine_id } : {}),
      });
      await this.persist();
      return { account, device, token };
    });
  }

  /**
   * A new credential on a private account, which only an administrator
   * (`admitMachine`) may issue; the machine is added to the account's list,
   * since choosing to issue it there is the decision. Mutates before the
   * caller persists, like the device push beside it.
   */
  #admitIssuedDevice(account, device, admitMachine) {
    if (!isRestrictedAccount(account)) return;
    // Only an administrator issues on a private account, listed machine or
    // not: a machine handle is derived from a name anyone can type, and where
    // members share one tailnet identity it is not proof of the machine.
    if (!admitMachine) throw storeError('account is reserved for other machines', 'ACCOUNT_RESTRICTED');
    if (accountUsableByDevice(account, device)) return;
    if (!device.machine_id) {
      throw storeError('a private account needs a machine name to issue on', 'ACCOUNT_RESTRICTED');
    }
    const restriction = normalizeAccountRestriction(account.restriction);
    if (restriction.machine_ids.length >= RESTRICTION_MAX_MACHINES) {
      throw new Error(`a private account takes at most ${RESTRICTION_MAX_MACHINES} machines`);
    }
    account.restriction = {
      ...account.restriction,
      ...restriction,
      machine_ids: [...restriction.machine_ids, device.machine_id],
    };
    this.audit('account_restriction_machine_admitted', {
      account_id: account.id,
      machine_id: device.machine_id,
      device_id: device.id,
    });
  }

  /**
   * What making `id` private for `machineIds` would do: the active devices on
   * it (or failed over away from it) that are not on the list and so have to
   * move. Nothing for a public account or one being made public.
   */
  accountRestrictionPlan(id, { enabled, machineIds = [] }) {
    const account = this.accountById(id);
    if (!account) throw new Error('account not found');
    if (!GATEWAY_PROVIDERS.includes(account.provider)) {
      throw new Error('only gateway accounts can be made private');
    }
    const next = normalizeAccountRestriction({ enabled: enabled === true, machine_ids: machineIds });
    if (Array.isArray(machineIds) && next.machine_ids.length !== new Set(machineIds).size) {
      throw new Error('a machine id is not valid');
    }
    if (next.machine_ids.length > RESTRICTION_MAX_MACHINES) {
      throw new Error(`a private account takes at most ${RESTRICTION_MAX_MACHINES} machines`);
    }
    const proposed = { ...account, restriction: next };
    const affected = !next.enabled ? [] : this.state.devices.filter((device) => {
      if (device.revoked_at || accountUsableByDevice(proposed, device)) return false;
      let selected = device.account_id;
      try {
        selected = this.#deviceAccountPolicy(device).selectedAccountId;
      } catch {}
      return selected === id || device.account_failover?.home_account_id === id;
    });
    return { account, next, affected };
  }

  /**
   * Make an account private to a list of machines, change the list, or make it
   * public again, in one write:
   *
   *   - devices the plan says must move go to `migrateToAccountId`, a person's
   *     choice that also drops any failover marker that would bring them back;
   *     or, with `disconnect`, they stay where they are and the gateway refuses
   *     them from the next request on (a failover marker is still dropped, so a
   *     device away on a backup is not sent back);
   *   - the account leaves the allowlist of every device not on the list,
   *     except where it is the device's original account (the policy keeps
   *     that one; the gateway refuses it all the same);
   *   - it leaves every shared account's backup chain, and a chain left empty
   *     is switched off. Made public, it drops private backups of its own.
   */
  async setAccountRestriction(id, {
    enabled,
    machineIds = [],
    migrateToAccountId = null,
    disconnect = false,
    actor = null,
  }) {
    return this.serialized(async () => {
      const { account, next, affected } = this.accountRestrictionPlan(id, { enabled, machineIds });
      let target = null;
      if (affected.length > 0 && !disconnect) {
        target = this.accountById(migrateToAccountId);
        if (!target) throw new Error('choose an account to move the affected devices to');
        if (target.id === id) throw new Error('the devices cannot stay on the account being made private');
        if (target.provider !== account.provider) {
          throw new Error('the devices must move to an account of the same provider');
        }
        this.#assertSwitchableAccount(target);
        if (affected.some((device) => !accountUsableByDevice(target, device))) {
          throw new Error('that account is reserved for other machines');
        }
      }
      const snapshot = structuredClone({
        accounts: this.state.accounts,
        devices: this.state.devices,
        audit: this.state.audit,
      });
      try {
        const previous = normalizeAccountRestriction(account.restriction);
        account.restriction = {
          ...next,
          updated_at: nowIso(),
          updated_by: auditActor(actor),
        };
        for (const device of disconnect ? affected : []) {
          if (device.account_failover?.home_account_id === id) delete device.account_failover;
          this.audit('device_account_disconnected', this.#deviceAccountAudit({
            device,
            previousAccountId: device.selected_account_id ?? device.account_id,
            nextAccountId: null,
            outcome: 'success',
            reason: 'account made private',
            actor,
          }));
        }
        for (const device of disconnect ? [] : affected) {
          const policy = this.#deviceAccountPolicy(device);
          const allowed = policy.allowedAccountIds.filter(
            (accountId) => accountId !== id || accountId === device.account_id,
          );
          if (!allowed.includes(target.id)) allowed.push(target.id);
          device.allowed_account_ids = allowed;
          device.selected_account_id = target.id;
          delete device.account_failover;
          device.account_chosen_at = nowIso();
          this.audit('device_account_configured', this.#deviceAccountAudit({
            device,
            previousAccountId: policy.selectedAccountId,
            nextAccountId: target.id,
            outcome: 'success',
            reason: 'account made private',
            actor,
          }));
        }
        if (next.enabled) {
          for (const device of this.state.devices) {
            if (device.revoked_at || accountUsableByDevice(account, device)) continue;
            if (!Array.isArray(device.allowed_account_ids) || device.account_id === id
              || device.selected_account_id === id) continue;
            device.allowed_account_ids = device.allowed_account_ids.filter((accountId) => accountId !== id);
          }
        }
        for (const other of this.state.accounts) {
          const shared = other.id === id ? !next.enabled : !isRestrictedAccount(other);
          if (!shared || !other.failover) continue;
          const chain = normalizeAccountFailover(other.failover);
          const kept = chain.backup_account_ids.filter((backupId) => (
            other.id === id ? !isRestrictedAccount(this.accountById(backupId)) : backupId !== id
          ));
          if (kept.length === chain.backup_account_ids.length) continue;
          other.failover = {
            ...other.failover,
            enabled: chain.enabled && kept.length > 0,
            backup_account_ids: kept,
            updated_at: nowIso(),
            updated_by: auditActor(actor),
          };
          this.audit('account_failover_updated', {
            account_id: other.id,
            enabled: other.failover.enabled,
            backup_account_ids: [...kept],
            previous_enabled: chain.enabled,
            previous_backup_account_ids: chain.backup_account_ids,
            reason: 'account made private',
            actor: auditActor(actor),
          });
        }
        this.audit('account_restriction_updated', {
          account_id: id,
          enabled: next.enabled,
          machine_ids: [...next.machine_ids],
          previous_enabled: previous.enabled,
          previous_machine_ids: previous.machine_ids,
          moved_device_ids: disconnect ? [] : affected.map((device) => device.id),
          moved_to_account_id: target?.id ?? null,
          disconnected_device_ids: disconnect ? affected.map((device) => device.id) : [],
          actor: auditActor(actor),
        });
        await this.persist();
      } catch (error) {
        this.state.accounts = snapshot.accounts;
        this.state.devices = snapshot.devices;
        this.state.audit = snapshot.audit;
        throw error;
      }
      return {
        account: this.accountById(id),
        moved: disconnect ? [] : affected.map((device) => device.id),
        disconnected: disconnect ? affected.map((device) => device.id) : [],
        target: target ? { id: target.id, alias: target.alias } : null,
      };
    });
  }

  #guestKeys() {
    return Array.isArray(this.state.guest_keys) ? this.state.guest_keys : [];
  }

  #guestKey(id) {
    return this.#guestKeys().find((entry) => entry.id === id) ?? null;
  }

  /** The account a device answers to now, or null when its policy is broken. */
  #selectedAccountId(device) {
    try {
      return this.#deviceAccountPolicy(device).selectedAccountId;
    } catch {
      return null;
    }
  }

  #publicGuestKey(key) {
    const devices = {};
    for (const provider of GUEST_PROVIDERS) {
      const device = this.state.devices.find((entry) => entry.id === key.devices?.[provider]);
      if (!device) continue;
      devices[provider] = {
        device_id: device.id,
        home_account_id: device.account_failover?.home_account_id ?? device.account_id,
        account_id: this.#selectedAccountId(device),
        revoked: Boolean(device.revoked_at),
        last_seen_at: device.last_seen_at ?? null,
      };
    }
    return {
      id: key.id,
      name: key.name,
      note: key.note ?? '',
      budget_micro_usd: key.budget_micro_usd,
      spent_micro_usd: key.spent_micro_usd,
      spent_by_provider: { claude: 0, codex: 0, relay: 0, ...key.spent_by_provider },
      relay_models: guestRelayModelList(key),
      requests: key.requests ?? 0,
      created_at: key.created_at,
      created_by: key.created_by ?? null,
      last_charged_at: key.last_charged_at ?? null,
      topups: (key.topups ?? []).map((entry) => ({ ...entry })),
      revoked_at: key.revoked_at ?? null,
      revoked_by: key.revoked_by ?? null,
      public_access: key.public_access === true,
      token_viewable: Boolean(key.token_sealed),
      devices,
    };
  }

  /** Every guest key, newest first, without its secret. */
  publicGuestKeys() {
    return this.#guestKeys().map((key) => this.#publicGuestKey(key)).reverse();
  }

  /**
   * Open an account to guest keys, or close it. Subscription accounts only: a
   * guest allowance is counted at API list price, which is not what an
   * API-key or Bedrock account is actually billed. An account with guest keys
   * on it cannot be closed to them — revoke the keys first.
   */
  async setAccountGuestPool(id, { enabled, actor = null }) {
    return this.serialized(async () => {
      const account = this.accountById(id);
      if (!account) throw new Error('account not found');
      if (!GUEST_PROVIDERS.includes(account.provider) || isCodexApiKeyAccount(account)) {
        throw new Error('only Claude and Codex subscription accounts can take guest keys');
      }
      const next = enabled === true;
      const previous = isGuestPoolAccount(account);
      if (next === previous) return account;
      if (!next) {
        const inUse = this.state.devices.some((device) => (
          !device.revoked_at && isGuestDevice(device) && (
            device.account_id === id
            || this.#selectedAccountId(device) === id
            || device.account_failover?.home_account_id === id
          )
        ));
        if (inUse) throw new Error('guest keys are still using this account; revoke them first');
      }
      const before = account.guest_pool;
      account.guest_pool = { enabled: next, updated_at: nowIso(), updated_by: auditActor(actor) };
      const auditLength = this.state.audit.length;
      this.audit('account_guest_pool_updated', {
        account_id: id,
        enabled: next,
        actor: auditActor(actor),
      });
      try {
        await this.persist();
      } catch (error) {
        if (before === undefined) delete account.guest_pool;
        else account.guest_pool = before;
        this.state.audit.length = auditLength;
        throw error;
      }
      return account;
    });
  }

  /**
   * Issue a guest key: one secret, one device per provider it may use, and a
   * dollar allowance. `accountIds` names the guest-pool account each provider
   * starts on; a provider left out is one the key cannot use. The token is
   * kept as a digest for lookups and sealed with the master key so that an
   * administrator can show it again.
   */
  async createGuestKey({
    name,
    budgetMicroUsd,
    accountIds = {},
    relayModels = [],
    note = '',
    publicAccess = false,
    actor = null,
  }) {
    return this.serialized(async () => {
      const keyName = String(name ?? '').trim();
      if (!GUEST_KEY_NAME_PATTERN.test(keyName)) {
        throw new Error('a guest key name is 1-64 letters, digits, dots, underscores or hyphens');
      }
      const active = this.#guestKeys().filter((entry) => !entry.revoked_at);
      if (active.some((entry) => entry.name === keyName)) {
        throw new Error('an active guest key already has this name');
      }
      if (active.length >= GUEST_KEY_MAX_ACTIVE) {
        throw new Error(`at most ${GUEST_KEY_MAX_ACTIVE} active guest keys`);
      }
      if (!Number.isSafeInteger(budgetMicroUsd) || budgetMicroUsd <= 0
        || budgetMicroUsd > GUEST_BUDGET_MAX_MICRO_USD) {
        throw new Error('the allowance must be more than zero');
      }
      const id = randomToken(12);
      const devices = [];
      const deviceIds = {};
      const accountAudit = {};
      for (const provider of GUEST_PROVIDERS) {
        const accountId = accountIds?.[provider];
        if (typeof accountId !== 'string' || !accountId) continue;
        const account = this.accountById(accountId);
        if (!account || account.provider !== provider) throw new Error(`${provider} account not found`);
        if (!isGuestPoolAccount(account)) throw new Error(`${account.alias} is not open to guest keys`);
        this.#assertSwitchableAccount(account);
        const { device } = buildDevice({
          account,
          memberLabel: `guest:${keyName}`,
          deviceName: keyName,
          machineId: guestMachineId(id),
        });
        // The device's own secret is dropped unseen: a guest device answers
        // to its key's token only (see deviceByToken).
        device.guest_key_id = id;
        devices.push(device);
        deviceIds[provider] = device.id;
        accountAudit[provider] = account.id;
      }
      const relayModelNames = normalizeGuestRelayModels(relayModels);
      if (devices.length === 0 && relayModelNames.length === 0) {
        throw new Error('choose at least one account or third-party model for the guest key');
      }

      const token = `sk-ant-api03-${randomToken(32)}`;
      const key = {
        id,
        name: keyName,
        note: String(note ?? '').trim().slice(0, GUEST_KEY_MAX_NOTE),
        token_sha256: sha256(token),
        // Kept, encrypted like an account credential, so that an administrator
        // can show the key again later (revealGuestKeyToken).
        token_sealed: encryptJson(this.masterKey, { token }, `guest:${id}:token:v1`),
        devices: deviceIds,
        budget_micro_usd: budgetMicroUsd,
        spent_micro_usd: 0,
        spent_by_provider: { claude: 0, codex: 0, relay: 0 },
        relay_models: relayModelNames,
        requests: 0,
        created_at: nowIso(),
        created_by: auditActor(actor),
        last_charged_at: null,
        topups: [],
        revoked_at: null,
        revoked_by: null,
        public_access: publicAccess === true,
      };
      const hadKeys = Array.isArray(this.state.guest_keys);
      const deviceCount = this.state.devices.length;
      const auditLength = this.state.audit.length;
      if (!hadKeys) this.state.guest_keys = [];
      this.state.guest_keys.push(key);
      this.state.devices.push(...devices);
      this.audit('guest_key_created', {
        guest_key_id: id,
        name: keyName,
        budget_micro_usd: budgetMicroUsd,
        account_ids: accountAudit,
        device_ids: { ...deviceIds },
        relay_models: relayModelNames,
        public_access: publicAccess === true,
        actor: auditActor(actor),
      });
      try {
        await this.persist();
      } catch (error) {
        this.state.guest_keys.pop();
        if (!hadKeys) delete this.state.guest_keys;
        this.state.devices.length = deviceCount;
        this.state.audit.length = auditLength;
        throw error;
      }
      return { key: this.#publicGuestKey(key), token };
    });
  }

  /** Replace the third-party models a guest key may use. */
  async setGuestKeyRelayModels(id, { models = [], actor = null }) {
    return this.serialized(async () => {
      const key = this.#guestKey(id);
      if (!key) throw new Error('guest key not found');
      if (key.revoked_at) throw new Error('this guest key is revoked');
      const next = normalizeGuestRelayModels(models);
      const hasAccount = GUEST_PROVIDERS.some((provider) => typeof key.devices?.[provider] === 'string');
      if (!hasAccount && next.length === 0) {
        throw new Error('a key without accounts needs at least one third-party model; revoke it instead');
      }
      const before = key.relay_models;
      key.relay_models = next;
      const auditLength = this.state.audit.length;
      this.audit('guest_key_relay_models_updated', {
        guest_key_id: key.id,
        relay_models: next,
        actor: auditActor(actor),
      });
      try {
        await this.persist();
      } catch (error) {
        if (before === undefined) delete key.relay_models;
        else key.relay_models = before;
        this.state.audit.length = auditLength;
        throw error;
      }
      return this.#publicGuestKey(key);
    });
  }

  /** The third-party models a guest device may use; empty for anything else. */
  guestRelayModels(device) {
    if (!isGuestDevice(device)) return [];
    const key = this.#guestKey(device.guest_key_id);
    return key && !key.revoked_at ? guestRelayModelList(key) : [];
  }

  /**
   * A guest key's token, for an administrator to see again. Every look is
   * audited. A key issued before tokens were kept has none: null.
   */
  async revealGuestKeyToken(id, { actor = null } = {}) {
    return this.serialized(async () => {
      const key = this.#guestKey(id);
      if (!key) throw new Error('guest key not found');
      if (key.revoked_at) throw new Error('this guest key is revoked');
      if (!key.token_sealed) return { key: this.#publicGuestKey(key), token: null };
      const { token } = decryptJson(this.masterKey, key.token_sealed, `guest:${key.id}:token:v1`);
      if (typeof token !== 'string' || !secretMatches(token, key.token_sha256)) {
        throw new Error('the stored key does not match; issue a new one');
      }
      const auditLength = this.state.audit.length;
      this.audit('guest_key_token_viewed', { guest_key_id: key.id, actor: auditActor(actor) });
      try {
        await this.persist();
      } catch (error) {
        this.state.audit.length = auditLength;
        throw error;
      }
      return { key: this.#publicGuestKey(key), token };
    });
  }

  /**
   * Give a guest key a new token. The old one stops working at once; the
   * allowance, spend, accounts and models stay. The way to recover a key
   * issued before tokens were kept.
   */
  async rotateGuestKeyToken(id, { actor = null } = {}) {
    return this.serialized(async () => {
      const key = this.#guestKey(id);
      if (!key) throw new Error('guest key not found');
      if (key.revoked_at) throw new Error('this guest key is revoked');
      const token = `sk-ant-api03-${randomToken(32)}`;
      const before = { token_sha256: key.token_sha256, token_sealed: key.token_sealed };
      key.token_sha256 = sha256(token);
      key.token_sealed = encryptJson(this.masterKey, { token }, `guest:${key.id}:token:v1`);
      const auditLength = this.state.audit.length;
      this.audit('guest_key_token_rotated', { guest_key_id: key.id, actor: auditActor(actor) });
      try {
        await this.persist();
      } catch (error) {
        key.token_sha256 = before.token_sha256;
        if (before.token_sealed === undefined) delete key.token_sealed;
        else key.token_sealed = before.token_sealed;
        this.state.audit.length = auditLength;
        throw error;
      }
      return { key: this.#publicGuestKey(key), token };
    });
  }

  /**
   * The guest key a token belongs to, as an administrator sees it, or null.
   * Through the public entrance only a key opened to public use counts.
   * Revoked keys are not found.
   */
  guestKeyByToken(token, { publicEntrance = false } = {}) {
    if (typeof token !== 'string' || !token) return null;
    const key = this.#guestKeys().find(
      (entry) => !entry.revoked_at && secretMatches(token, entry.token_sha256),
    );
    if (!key || (publicEntrance && key.public_access !== true)) return null;
    return this.#publicGuestKey(key);
  }

  /**
   * Let a guest key be used through the public entrance, or stop it. The key
   * keeps working on the tailnet either way.
   */
  async setGuestKeyPublicAccess(id, { enabled, actor = null }) {
    return this.serialized(async () => {
      const key = this.#guestKey(id);
      if (!key) throw new Error('guest key not found');
      if (key.revoked_at) throw new Error('this guest key is revoked');
      const next = enabled === true;
      if ((key.public_access === true) === next) return this.#publicGuestKey(key);
      const before = key.public_access;
      key.public_access = next;
      const auditLength = this.state.audit.length;
      this.audit('guest_key_public_access_updated', {
        guest_key_id: key.id,
        enabled: next,
        actor: auditActor(actor),
      });
      try {
        await this.persist();
      } catch (error) {
        if (before === undefined) delete key.public_access;
        else key.public_access = before;
        this.state.audit.length = auditLength;
        throw error;
      }
      return this.#publicGuestKey(key);
    });
  }

  /** Add to a guest key's allowance. The spend so far is untouched. */
  async topUpGuestKey(id, { microUsd, actor = null }) {
    return this.serialized(async () => {
      const key = this.#guestKey(id);
      if (!key) throw new Error('guest key not found');
      if (key.revoked_at) throw new Error('this guest key is revoked');
      if (!Number.isSafeInteger(microUsd) || microUsd <= 0) {
        throw new Error('the amount must be more than zero');
      }
      if (key.budget_micro_usd + microUsd > GUEST_BUDGET_MAX_MICRO_USD) {
        throw new Error('the allowance would be too large');
      }
      const before = { budget: key.budget_micro_usd, topups: key.topups };
      const auditLength = this.state.audit.length;
      key.budget_micro_usd += microUsd;
      key.topups = [
        ...(Array.isArray(key.topups) ? key.topups : []),
        { at: nowIso(), micro_usd: microUsd, by: auditActor(actor) },
      ].slice(-GUEST_KEY_MAX_TOPUPS);
      this.audit('guest_key_topped_up', {
        guest_key_id: key.id,
        name: key.name,
        micro_usd: microUsd,
        budget_micro_usd: key.budget_micro_usd,
        spent_micro_usd: key.spent_micro_usd,
        actor: auditActor(actor),
      });
      try {
        await this.persist();
      } catch (error) {
        key.budget_micro_usd = before.budget;
        key.topups = before.topups;
        this.state.audit.length = auditLength;
        throw error;
      }
      return this.#publicGuestKey(key);
    });
  }

  /** Revoke a guest key and the devices behind it. Its record and spend stay. */
  async revokeGuestKey(id, { actor = null } = {}) {
    return this.serialized(async () => {
      const key = this.#guestKey(id);
      if (!key) throw new Error('guest key not found');
      if (key.revoked_at) return this.#publicGuestKey(key);
      const at = nowIso();
      const revoked = [];
      const auditLength = this.state.audit.length;
      key.revoked_at = at;
      key.revoked_by = auditActor(actor);
      for (const device of this.state.devices) {
        if (device.guest_key_id !== key.id || device.revoked_at) continue;
        device.revoked_at = at;
        revoked.push(device);
      }
      this.audit('guest_key_revoked', {
        guest_key_id: key.id,
        name: key.name,
        device_ids: revoked.map((device) => device.id),
        spent_micro_usd: key.spent_micro_usd,
        budget_micro_usd: key.budget_micro_usd,
        actor: auditActor(actor),
      });
      try {
        await this.persist();
      } catch (error) {
        key.revoked_at = null;
        key.revoked_by = null;
        for (const device of revoked) device.revoked_at = null;
        this.state.audit.length = auditLength;
        throw error;
      }
      return this.#publicGuestKey(key);
    });
  }

  /**
   * Where a guest device's key stands, or null for an ordinary device. Read by
   * the proxies before every inference request; `exhausted` means the spend
   * has reached the allowance (or the key is gone) and nothing may be sent.
   */
  guestKeyBudget(device) {
    if (!isGuestDevice(device)) return null;
    const key = this.#guestKey(device.guest_key_id);
    if (!key || key.revoked_at) {
      return {
        id: device.guest_key_id,
        name: key?.name ?? device.name,
        budgetMicroUsd: key?.budget_micro_usd ?? 0,
        spentMicroUsd: key?.spent_micro_usd ?? 0,
        revoked: true,
        exhausted: true,
      };
    }
    return {
      id: key.id,
      name: key.name,
      budgetMicroUsd: key.budget_micro_usd,
      spentMicroUsd: key.spent_micro_usd,
      revoked: false,
      exhausted: key.spent_micro_usd >= key.budget_micro_usd,
    };
  }

  /**
   * Add one request's cost to a guest key. Synchronous on purpose: the next
   * request's check must see it at once, so the count is updated in memory
   * here and written shortly afterwards (see GUEST_SPEND_PERSIST_MS). A
   * revoked key is still charged for what was in flight when it was revoked.
   */
  chargeGuestKey(id, { provider, microUsd }) {
    const key = this.#guestKey(id);
    if (!key || !GUEST_CHARGE_BUCKETS.includes(provider)) return null;
    const amount = Number.isSafeInteger(microUsd) && microUsd > 0 ? microUsd : 0;
    key.spent_micro_usd = (key.spent_micro_usd ?? 0) + amount;
    key.spent_by_provider = { claude: 0, codex: 0, relay: 0, ...key.spent_by_provider };
    key.spent_by_provider[provider] += amount;
    key.requests = (key.requests ?? 0) + 1;
    key.last_charged_at = nowIso();
    this.#scheduleGuestSpendPersist(GUEST_SPEND_PERSIST_MS);
    return { spentMicroUsd: key.spent_micro_usd, budgetMicroUsd: key.budget_micro_usd };
  }

  #scheduleGuestSpendPersist(delayMs) {
    if (this.guestSpendTimer) return;
    this.guestSpendTimer = setTimeout(() => {
      this.guestSpendTimer = null;
      this.serialized(() => this.persist()).catch(() => {
        // The spend is still in memory and goes out with the next write of
        // any kind; this only makes sure one is attempted.
        this.#scheduleGuestSpendPersist(GUEST_SPEND_RETRY_MS);
      });
    }, delayMs);
    this.guestSpendTimer.unref?.();
  }

  /** Write any guest spend still waiting for its timer. For shutdown. */
  async flushGuestSpend() {
    if (!this.guestSpendTimer) {
      // A write the timer has already started is in the queue: wait it out.
      await this.serialized(async () => {});
      return;
    }
    clearTimeout(this.guestSpendTimer);
    this.guestSpendTimer = null;
    await this.serialized(() => this.persist());
  }

  adminUsers() {
    return (Array.isArray(this.state.admin_users) ? this.state.admin_users : []).map((user) => ({
      username: user.username,
      created_at: user.created_at ?? null,
      created_by: user.created_by ?? null,
      password_changed_at: user.password_changed_at ?? null,
    }));
  }

  async addAdminUser({ username, password, actor = null }) {
    assertAdminUsername(username);
    assertAdminPassword(password);
    const digest = await hashAdminPassword(password);
    return this.serialized(async () => {
      this.state.admin_users ??= [];
      if (this.state.admin_users.some((user) => user.username.toLowerCase() === username.toLowerCase())) {
        throw new Error(`administrator ${username} already exists`);
      }
      this.state.admin_users.push({
        username,
        password: digest,
        created_at: nowIso(),
        created_by: auditActor(actor),
        password_changed_at: nowIso(),
      });
      this.audit('admin_user_added', { username, actor: auditActor(actor) });
      try {
        await this.persist();
      } catch (error) {
        this.state.admin_users = this.state.admin_users.filter((user) => user.username !== username);
        throw error;
      }
      return this.adminUsers().find((user) => user.username === username);
    });
  }

  async deleteAdminUser(username, { actor = null } = {}) {
    return this.serialized(async () => {
      const users = Array.isArray(this.state.admin_users) ? this.state.admin_users : [];
      const index = users.findIndex((user) => user.username === username);
      if (index < 0) throw new Error('administrator not found');
      // With none left the console could only be administered by stopping it
      // and using the command line.
      if (users.length === 1) throw new Error('the last administrator cannot be deleted');
      const [removed] = users.splice(index, 1);
      this.audit('admin_user_deleted', { username, actor: auditActor(actor) });
      try {
        await this.persist();
      } catch (error) {
        users.splice(index, 0, removed);
        throw error;
      }
    });
  }

  async setAdminPassword(username, password, { actor = null } = {}) {
    assertAdminPassword(password);
    const digest = await hashAdminPassword(password);
    return this.serialized(async () => {
      const user = (this.state.admin_users ?? []).find((entry) => entry.username === username);
      if (!user) throw new Error('administrator not found');
      const before = { password: user.password, password_changed_at: user.password_changed_at };
      user.password = digest;
      user.password_changed_at = nowIso();
      this.audit('admin_password_changed', { username, actor: auditActor(actor) });
      try {
        await this.persist();
      } catch (error) {
        Object.assign(user, before);
        throw error;
      }
    });
  }

  /** The administrator's name when the password matches, otherwise null. */
  async verifyAdminLogin(username, password) {
    const user = typeof username === 'string'
      ? (this.state.admin_users ?? []).find((entry) => entry.username === username)
      : null;
    const ok = await verifyAdminPassword(user?.password ?? null, password);
    return ok && user ? user.username : null;
  }

  /**
   * Remember the browser `username` just signed in on, and return the token for
   * its cookie. Only a digest is stored, together with the password it was
   * earned with: changing that password or deleting the administrator forgets
   * every browser at once.
   */
  async rememberAdminLogin({ username, identity, ttlMs = ADMIN_REMEMBER_TTL_MS }) {
    return this.serialized(async () => {
      const user = (this.state.admin_users ?? []).find((entry) => entry.username === username);
      if (!user) throw new Error('administrator not found');
      const token = randomToken(32);
      const now = Date.now();
      const kept = this.#rememberedAdminLogins().filter((entry) => Date.parse(entry.expires_at) > now);
      kept.push({
        token_sha256: sha256(token),
        username,
        identity: identity ?? null,
        password_changed_at: user.password_changed_at ?? null,
        created_at: new Date(now).toISOString(),
        expires_at: new Date(now + ttlMs).toISOString(),
      });
      const before = this.state.admin_remembered_logins;
      this.state.admin_remembered_logins = kept.slice(-ADMIN_REMEMBER_MAX);
      try {
        await this.persist();
      } catch (error) {
        this.state.admin_remembered_logins = before;
        throw error;
      }
      return token;
    });
  }

  /**
   * The administrator a remembered browser's token signs in, or null when the
   * token is unknown, expired, presented by another tailnet identity, or older
   * than the administrator's current password.
   */
  adminByRememberToken(token, identity) {
    if (typeof token !== 'string' || !token) return null;
    const entry = this.#rememberedAdminLogins().find((candidate) => secretMatches(token, candidate.token_sha256));
    if (!entry || Date.parse(entry.expires_at) <= Date.now()
      || (entry.identity ?? null) !== (identity ?? null)) return null;
    const user = (this.state.admin_users ?? []).find((candidate) => candidate.username === entry.username);
    if (!user || (user.password_changed_at ?? null) !== entry.password_changed_at) return null;
    return { username: user.username, password_changed_at: user.password_changed_at ?? null };
  }

  /** Forget a remembered browser, on sign-out. Unknown tokens are ignored. */
  async forgetAdminLogin(token) {
    if (typeof token !== 'string' || !token) return;
    return this.serialized(async () => {
      const entries = this.#rememberedAdminLogins();
      const kept = entries.filter((entry) => !secretMatches(token, entry.token_sha256));
      if (kept.length === entries.length) return;
      const before = this.state.admin_remembered_logins;
      this.state.admin_remembered_logins = kept;
      try {
        await this.persist();
      } catch (error) {
        this.state.admin_remembered_logins = before;
        throw error;
      }
    });
  }

  #rememberedAdminLogins() {
    return Array.isArray(this.state.admin_remembered_logins) ? this.state.admin_remembered_logins : [];
  }

  /**
   * The device a token belongs to. With `provider`, a guest key is accepted
   * as well and answers as its device for that provider; only the Claude and
   * the Codex route ask that way, which is what keeps a guest key off every
   * other route.
   */
  deviceByToken(token, provider = null, { publicEntrance = false } = {}) {
    // Through the public entrance only a guest key opened to public use
    // answers: a member's device token is refused there whatever it is.
    const device = publicEntrance
      ? null
      : this.state.devices.find(
        (entry) => !entry.revoked_at && secretMatches(token, entry.token_sha256),
      );
    if (device || !GUEST_PROVIDERS.includes(provider)) return device ?? null;
    const key = this.#guestKeys().find(
      (entry) => !entry.revoked_at && secretMatches(token, entry.token_sha256),
    );
    if (publicEntrance && key?.public_access !== true) return null;
    const deviceId = key?.devices?.[provider];
    if (typeof deviceId !== 'string') {
      // A key with third-party models but no account on this provider still
      // answers here, as a device that can reach those models and nothing
      // else (see guestRelayOnlyDevice).
      return key && guestRelayModelList(key).length ? guestRelayOnlyDevice(key, provider) : null;
    }
    return this.state.devices.find(
      (entry) => entry.id === deviceId && !entry.revoked_at && entry.guest_key_id === key.id,
    ) ?? null;
  }

  async markDeviceSeen(deviceId) {
    return this.serialized(async () => {
      const device = this.state.devices.find((entry) => entry.id === deviceId);
      if (!device || device.revoked_at) return;
      const previous = device.last_seen_at ? Date.parse(device.last_seen_at) : 0;
      if (Date.now() - previous < 60_000) return;
      device.last_seen_at = nowIso();
      await this.persist();
    });
  }

  publicDevices() {
    return this.state.devices.map((stored) => {
      const pending = this.pendingDeviceAccountFields.get(stored.id);
      const device = pending ? { ...stored } : stored;
      if (pending) {
        if (pending.hasAllowed) device.allowed_account_ids = pending.allowedAccountIds;
        else delete device.allowed_account_ids;
        if (pending.hasSelected) device.selected_account_id = pending.selectedAccountId;
        else delete device.selected_account_id;
      }
      const { token_sha256: _secret, ...publicDevice } = device;
      return { ...publicDevice };
    });
  }

  /**
   * The device list read as a machine inventory.
   *
   * A device row is one credential issuance, not a machine: it is identified by a
   * self-asserted member label plus a name somebody typed, revocation only marks
   * the row, and moving a machine between accounts appends another row. So the
   * flat list only grows and cannot answer "what machines are there". Grouping by
   * the reported handle can.
   *
   * Two rules keep this honest about what it does not know:
   *
   *   - a row with no `machine_id` predates the handle (or came from a caller
   *     without one) and is reported as its own `legacy: true` entry with
   *     `machine_id: null`. Merging such rows on name or member label would be a
   *     guess, and the whole point of the handle is to stop guessing;
   *   - `active_devices` / `revoked_devices` count every row of that machine;
   *     everything else — `devices`, the distinct lists, the timestamps —
   *     describes only the rows `includeRevoked` admits. An inventory should show
   *     what is live now without losing the fact that the machine has
   *     accumulated dead rows.
   *
   * Machines appear in the order they first issued a credential. By default a
   * machine whose rows are all revoked is omitted entirely — it is history, not
   * inventory — and `includeRevoked: true` brings it and its rows back.
   */
  publicMachines({ includeRevoked = false } = {}) {
    const machines = new Map();

    for (const device of this.publicDevices()) {
      const key = device.machine_id ? `machine:${device.machine_id}` : `device:${device.id}`;
      let machine = machines.get(key);
      if (!machine) {
        machine = {
          machine_id: device.machine_id ?? null,
          legacy: !device.machine_id,
          devices: [],
          account_ids: [],
          member_labels: [],
          names: [],
          active_devices: 0,
          revoked_devices: 0,
          first_created_at: null,
          last_seen_at: null,
        };
        machines.set(key, machine);
      }

      if (device.revoked_at) machine.revoked_devices += 1;
      else machine.active_devices += 1;
      if (!includeRevoked && device.revoked_at) continue;

      machine.devices.push(device);
      for (const [field, value] of [
        ['account_ids', device.account_id],
        ['member_labels', device.member_label],
        ['names', device.name],
      ]) {
        if (value !== null && value !== undefined && !machine[field].includes(value)) {
          machine[field].push(value);
        }
      }
      if (device.created_at
        && (machine.first_created_at === null || device.created_at < machine.first_created_at)) {
        machine.first_created_at = device.created_at;
      }
      if (device.last_seen_at
        && (machine.last_seen_at === null || device.last_seen_at > machine.last_seen_at)) {
        machine.last_seen_at = device.last_seen_at;
      }
    }

    return [...machines.values()].filter((machine) => machine.devices.length > 0);
  }

  /**
   * File a legacy issuance under a machine, by writing the handle it never had.
   *
   * This is the only way a row written before handles existed can join the
   * inventory: the Claude path has no client agent, so nothing on the member's
   * machine can report a handle at issuance time, and the operator is the only
   * one who knows that `alex`'s `work-laptop` row and that Codex machine are the
   * same box.
   *
   * Deliberately the narrowest possible write:
   *
   *   - it adds one absent field to one device row. No account is read or
   *     touched, no credential is re-encrypted, no other row moves;
   *   - a row that already carries the requested handle is already where it is
   *     being asked to go, so that is success with nothing written. Two clicks,
   *     a double submit, or a replayed form therefore cost one row change in
   *     total;
   *   - a row carrying a DIFFERENT handle is refused outright. Reassigning it
   *     would be rewriting a recorded fact on the strength of a form post, and
   *     the wrong answer silently merges two machines that are not one. An
   *     operator who really did mis-merge can revoke the credential; there is no
   *     un-merge, on purpose.
   *
   * @returns {Promise<{device: object, changed: boolean}>}
   */
  async mergeDeviceIntoMachine({ deviceId, machineId }) {
    return this.serialized(async () => {
      const machine = normalizedMachineId(machineId);
      if (!machine) throw new Error('a machine handle is required');
      const device = this.state.devices.find((entry) => entry.id === deviceId);
      if (!device) throw new Error('device not found');
      if (device.machine_id === machine) return { device, changed: false };
      if (device.machine_id) {
        throw new Error('device is already attributed to a different machine');
      }
      device.machine_id = machine;
      this.audit('device_machine_merged', {
        device_id: device.id,
        account_id: device.account_id,
        name: device.name,
        machine_id: machine,
      });
      await this.persist();
      return { device, changed: true };
    });
  }

  /** Show or hide a device on the member page's "Devices and their accounts". */
  async setDeviceMemberVisible(deviceId, visible, { actor = null } = {}) {
    return this.serialized(async () => {
      const device = this.state.devices.find((entry) => entry.id === deviceId);
      if (!device) throw new Error('device not found');
      const before = device.member_visible === true;
      if (visible) device.member_visible = true;
      else delete device.member_visible;
      if (before === (visible === true)) return device;
      this.audit('device_member_visibility_changed', {
        device_id: device.id,
        name: device.name,
        member_visible: visible === true,
        actor: auditActor(actor),
      });
      try {
        await this.persist();
      } catch (error) {
        if (before) device.member_visible = true;
        else delete device.member_visible;
        throw error;
      }
      return device;
    });
  }

  async revokeDevice(deviceId) {
    return this.serialized(async () => {
      const device = this.state.devices.find((entry) => entry.id === deviceId);
      if (!device) throw new Error('device not found');
      if (!device.revoked_at) {
        device.revoked_at = nowIso();
        this.audit('device_revoked', {
          device_id: device.id,
          account_id: device.account_id,
          name: device.name,
        });
        await this.persist();
      }
      return device;
    });
  }
}
