import { createHash, randomBytes } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { sendJson } from './http.js';
import { accountUsableByDevice } from './account-restriction.js';
import { enqueueMetricSafely, log, unavailableUsage } from './proxy.js';
import { readModelPrefix } from './model-gate.js';
import { MODEL_REFUSAL_STATUS, modelBlockMessage, modelBlockRuleFor } from './model-block-rules.js';
import { geminiUpstreamHeaders, isTermsOfServiceBan, refreshHubVersion } from './gemini-oauth.js';
import { geminiUsageSnapshot, resolveGeminiModel, wrapGeminiRequest } from './gemini-proxy.js';

/**
 * Gemini inside a Claude Code session.
 *
 * Claude Code speaks only the Anthropic Messages API, to whatever its base URL
 * is — here, this console's /claude route. A turn whose model is a Gemini
 * model (`/model gemini-...` mid-session) is taken off that route before it
 * reaches an Anthropic account, translated into a Gemini request, sent on a
 * Gemini account exactly as the /gemini route sends it, and the answer
 * translated back into Messages — streamed events included. Everything else
 * in the session (tools, CLAUDE.md, history, hooks) is Claude Code's and stays
 * as it is; only the model answering changes.
 *
 * What does not cross: thinking. A Claude thinking block cannot be shown to
 * Gemini (its signature is Anthropic's) and is dropped; a Gemini thought is
 * handed to Claude Code as a thinking block it may display, and dropped again
 * when replayed. Gemini's own replay signature for a function call is kept
 * here, keyed by the tool_use id, so a tool loop that stays on Gemini keeps it.
 */

// An optional `[1m]`-style suffix is Claude Code's own window marker: it is
// how a session is told a model it does not know has a 1M window, so it
// compacts near 1M rather than at the 200k it assumes for an unknown name.
const GEMINI_MODEL = /^gemini-[A-Za-z0-9._-]{1,96}(?:\[[0-9a-z]{1,8}\])?$/i;
const MAX_REQUEST_BYTES = 32 * 1024 * 1024;
const MAX_RESPONSE_BYTES = 16 * 1024 * 1024;
const UPSTREAM_TIMEOUT_MS = 10 * 60_000;
const STREAM_TIMEOUT_MS = 60 * 60_000;
const MAX_OUTPUT_TOKENS = 65_536;
const SIGNATURE_TTL_MS = 6 * 60 * 60_000;
const SIGNATURE_LIMIT = 20_000;
const FUNCTION_NAME = /^[A-Za-z_][A-Za-z0-9_.:-]{0,63}$/;

/**
 * Cloud Code answers an opaque RESOURCE_EXHAUSTED to some system prompts that
 * name another vendor's product; Claude Code's does. Whole words only, so
 * identifiers and file names that merely contain them are left alone.
 */
const IDENTITY_SCRUB = [
  [/\bClaude Code\b/g, 'the assistant'],
  [/\bAnthropic\b/g, 'the vendor'],
];

export function isGeminiModelName(model) {
  return typeof model === 'string' && GEMINI_MODEL.test(model);
}

/** The model id without Claude Code's window suffix: what Google is sent. */
export function geminiModelId(model) {
  return String(model ?? '').replace(/\[[0-9a-z]{1,8}\]$/i, '');
}

// Gemini's thinking levels are separate model ids (`gemini-4-neon-high`), in
// the order Claude Code's effort levels run.
const EFFORT_TIERS = ['low', 'medium', 'high', 'xhigh'];

/**
 * The model to ask for when a session names a Gemini model without its
 * thinking level (`gemini-4-neon`): the level comes from the effort Claude
 * Code sends (`output_config.effort`), so the client's own effort setting picks
 * it. `max` asks for the highest level; no effort asks for high. A level the
 * model does not have falls to the highest one below it. A name the account
 * lists as it is — a level spelled out, or a model with no levels — is left
 * alone.
 */
export function geminiModelForEffort(id, effort, models) {
  if (!Array.isArray(models) || models.some((model) => model.id === id)) return id;
  const offered = EFFORT_TIERS.filter((tier) => models.some((model) => model.id === `${id}-${tier}`));
  if (!offered.length) return id;
  const wanted = effort === 'max' ? 'xhigh' : EFFORT_TIERS.includes(effort) ? effort : 'high';
  const ceiling = EFFORT_TIERS.indexOf(wanted);
  const tier = offered.filter((candidate) => EFFORT_TIERS.indexOf(candidate) <= ceiling).pop() ?? offered[0];
  return `${id}-${tier}`;
}

function scrubIdentity(text) {
  let out = String(text ?? '');
  for (const [pattern, replacement] of IDENTITY_SCRUB) out = out.replace(pattern, replacement);
  return out;
}

const SCHEMA_TYPES = { string: 'STRING', number: 'NUMBER', integer: 'INTEGER', boolean: 'BOOLEAN', array: 'ARRAY', object: 'OBJECT' };

/**
 * JSON Schema → the OpenAPI subset Gemini function declarations accept.
 * Unions collapse to their first non-null branch, `$ref` and constraints
 * become description text, enums become strings, and an array always has one
 * `items`. Lossy by design: the alternative is a 400 for the whole turn.
 */
export function geminiSchema(schema, depth = 0) {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema) || depth > 24) return { type: 'STRING' };
  let node = { ...schema };
  if (Array.isArray(node.allOf)) {
    for (const part of node.allOf) {
      if (part && typeof part === 'object') {
        node = {
          ...part,
          ...node,
          properties: { ...(part.properties ?? {}), ...(node.properties ?? {}) },
          required: [...new Set([...(part.required ?? []), ...(node.required ?? [])])],
        };
      }
    }
  }
  const union = node.anyOf ?? node.oneOf;
  if (Array.isArray(union) && union.length) {
    const branch = union.find((option) => option && option.type !== 'null') ?? union[0];
    node = { ...branch, description: node.description ?? branch?.description };
  }
  const hints = [];
  if (node.$ref) hints.push(`See ${node.$ref}.`);
  for (const key of ['minimum', 'maximum', 'minLength', 'maxLength', 'pattern', 'format', 'minItems', 'maxItems']) {
    if (node[key] !== undefined) hints.push(`${key}: ${JSON.stringify(node[key])}`);
  }
  let type = Array.isArray(node.type) ? node.type.find((entry) => entry !== 'null') : node.type;
  if (!type) type = node.properties ? 'object' : node.items ? 'array' : node.enum ? 'string' : 'string';
  const out = { type: SCHEMA_TYPES[String(type).toLowerCase()] ?? 'STRING' };
  const description = [node.description, ...hints].filter(Boolean).join(' ');
  if (description) out.description = description.slice(0, 4000);
  if (node.const !== undefined && ['string', 'number', 'boolean'].includes(typeof node.const)) out.enum = [String(node.const)];
  if (Array.isArray(node.enum)) out.enum = node.enum.filter((value) => value !== null).map(String);
  if (out.enum) out.type = 'STRING';
  if (out.type === 'OBJECT' && node.properties && typeof node.properties === 'object') {
    out.properties = {};
    for (const [name, value] of Object.entries(node.properties)) out.properties[name] = geminiSchema(value, depth + 1);
    const required = Array.isArray(node.required) ? node.required.filter((name) => name in out.properties) : [];
    if (required.length) out.required = required;
  }
  if (out.type === 'ARRAY') {
    const items = Array.isArray(node.items) ? node.items[0] : node.items;
    out.items = items && typeof items === 'object' ? geminiSchema(items, depth + 1) : { type: 'STRING' };
  }
  return out;
}

/**
 * Tool names as Gemini will take them. Anything longer than 64 characters or
 * outside its alphabet (long MCP names) gets a stable alias; the map turns the
 * alias back into the name Claude Code knows.
 */
function toolNamer() {
  const toGemini = new Map();
  const toAnthropic = new Map();
  return {
    name(original) {
      const name = String(original ?? '');
      if (toGemini.has(name)) return toGemini.get(name);
      let alias = name;
      if (!FUNCTION_NAME.test(name)) {
        const cleaned = name.replace(/[^A-Za-z0-9_.:-]/g, '_').replace(/^[^A-Za-z_]/, '_');
        alias = `${cleaned.slice(0, 52)}_${createHash('sha256').update(name).digest('hex').slice(0, 10)}`;
      }
      toGemini.set(name, alias);
      toAnthropic.set(alias, name);
      return alias;
    },
    original(alias) {
      return toAnthropic.get(alias) ?? alias;
    },
  };
}

/** Function-call replay signatures, by tool_use id. Bounded, in memory. */
export class SignatureCache {
  constructor({ now = Date.now } = {}) {
    this.now = now;
    this.entries = new Map();
  }

  set(id, signature) {
    if (!id || typeof signature !== 'string' || !signature) return;
    this.entries.delete(id);
    this.entries.set(id, { signature, at: this.now() });
    while (this.entries.size > SIGNATURE_LIMIT) this.entries.delete(this.entries.keys().next().value);
  }

  get(id) {
    const entry = this.entries.get(id);
    if (!entry) return null;
    if (this.now() - entry.at > SIGNATURE_TTL_MS) {
      this.entries.delete(id);
      return null;
    }
    return entry.signature;
  }
}

function textOf(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.filter((block) => block?.type === 'text').map((block) => block.text ?? '').join('\n');
}

function mediaPart(block) {
  const source = block?.source;
  if (source?.type === 'base64' && typeof source.data === 'string') {
    return { inlineData: { mimeType: source.media_type ?? 'application/octet-stream', data: source.data } };
  }
  if (source?.type === 'text' && typeof source.data === 'string') return { text: source.data };
  return { text: `[${block?.type ?? 'attachment'} omitted: only inline data is carried to Gemini]` };
}

/**
 * A Messages request → a Gemini generateContent request.
 *
 * Returns `{ request, namer }`; the namer turns Gemini's function names back
 * into Claude Code's tool names on the way out.
 */
export function anthropicToGemini(body, { signatures = null } = {}) {
  const namer = toolNamer();
  const toolNames = new Map();
  for (const message of body.messages ?? []) {
    if (message?.role !== 'assistant' || !Array.isArray(message.content)) continue;
    for (const block of message.content) {
      if (block?.type === 'tool_use' && block.id) toolNames.set(block.id, block.name);
    }
  }

  const contents = [];
  const push = (role, parts) => {
    if (!parts.length) return;
    const last = contents.at(-1);
    if (last && last.role === role) last.parts.push(...parts);
    else contents.push({ role, parts });
  };

  for (const message of body.messages ?? []) {
    const role = message?.role === 'assistant' ? 'model' : 'user';
    const blocks = typeof message?.content === 'string'
      ? [{ type: 'text', text: message.content }]
      : Array.isArray(message?.content) ? message.content : [];
    const parts = [];
    const trailing = [];
    for (const block of blocks) {
      switch (block?.type) {
        case 'text':
          if (block.text) parts.push({ text: block.text });
          break;
        case 'image':
        case 'document':
          parts.push(mediaPart(block));
          break;
        case 'tool_use': {
          const part = {
            functionCall: { name: namer.name(block.name), args: block.input && typeof block.input === 'object' ? block.input : {}, id: block.id },
          };
          const signature = signatures?.get(block.id);
          if (signature) part.thoughtSignature = signature;
          parts.push(part);
          break;
        }
        case 'tool_result': {
          const output = textOf(block.content);
          parts.push({
            functionResponse: {
              id: block.tool_use_id,
              name: namer.name(toolNames.get(block.tool_use_id) ?? 'tool'),
              response: block.is_error ? { error: output || 'tool error' } : { output },
            },
          });
          // Images a tool returned travel next to its response, in the same turn.
          if (Array.isArray(block.content)) {
            for (const inner of block.content) {
              if (inner?.type === 'image' || inner?.type === 'document') trailing.push(mediaPart(inner));
            }
          }
          break;
        }
        // Thinking is not portable between vendors; server-tool blocks were
        // executed by Anthropic and mean nothing to Gemini.
        default:
          break;
      }
    }
    push(role, [...parts, ...trailing]);
  }

  // The client's system prompt rides in the first user turn rather than in
  // systemInstruction: Cloud Code classifies systemInstruction text and
  // refuses some of Claude Code's with RESOURCE_EXHAUSTED.
  const system = scrubIdentity(typeof body.system === 'string' ? body.system : textOf(body.system));
  if (system.trim()) {
    const part = { text: `<system-instructions>\n${system}\n</system-instructions>` };
    const first = contents[0];
    if (first?.role === 'user' && !first.parts.some((entry) => entry.functionResponse)) first.parts.unshift(part);
    else contents.unshift({ role: 'user', parts: [part] });
  }

  const request = { contents };
  const declarations = (body.tools ?? [])
    .filter((tool) => tool && typeof tool.name === 'string' && (tool.input_schema || !tool.type || tool.type === 'custom'))
    .map((tool) => {
      const declaration = { name: namer.name(tool.name) };
      if (tool.description) declaration.description = String(tool.description).slice(0, 16_000);
      const schema = tool.input_schema;
      // A tool with no arguments is declared without parameters rather than
      // given an invented one Claude Code would then have to reject.
      if (schema && schema.properties && Object.keys(schema.properties).length) {
        declaration.parameters = geminiSchema(schema);
      }
      return declaration;
    });
  if (declarations.length) {
    request.tools = [{ functionDeclarations: declarations }];
    const choice = body.tool_choice;
    if (choice?.type === 'any') request.toolConfig = { functionCallingConfig: { mode: 'ANY' } };
    else if (choice?.type === 'none') request.toolConfig = { functionCallingConfig: { mode: 'NONE' } };
    else if (choice?.type === 'tool' && choice.name) {
      request.toolConfig = { functionCallingConfig: { mode: 'ANY', allowedFunctionNames: [namer.name(choice.name)] } };
    }
  }

  const generationConfig = {};
  if (Number.isSafeInteger(body.max_tokens) && body.max_tokens > 0) {
    generationConfig.maxOutputTokens = Math.min(body.max_tokens, MAX_OUTPUT_TOKENS);
  }
  if (typeof body.temperature === 'number') generationConfig.temperature = body.temperature;
  if (typeof body.top_p === 'number') generationConfig.topP = body.top_p;
  if (typeof body.top_k === 'number') generationConfig.topK = body.top_k;
  if (Array.isArray(body.stop_sequences) && body.stop_sequences.length) generationConfig.stopSequences = body.stop_sequences.slice(0, 5);
  if (body.thinking && body.thinking.type !== 'disabled') generationConfig.thinkingConfig = { includeThoughts: true };
  if (Object.keys(generationConfig).length) request.generationConfig = generationConfig;
  return { request, namer };
}

function messageId() {
  return `msg_gemini_${randomBytes(12).toString('hex')}`;
}

function toolUseId() {
  return `toolu_gemini_${randomBytes(12).toString('hex')}`;
}

function stopReasonFor(finishReason, sawToolUse) {
  if (sawToolUse) return 'tool_use';
  if (finishReason === 'MAX_TOKENS') return 'max_tokens';
  return 'end_turn';
}

function anthropicUsage(usageMetadata) {
  const snapshot = geminiUsageSnapshot(usageMetadata);
  return {
    input_tokens: snapshot.inputTokens ?? 0,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: snapshot.cacheReadInputTokens ?? 0,
    output_tokens: snapshot.outputTokens ?? 0,
  };
}

/** A whole (non-streamed) Gemini response → a Messages response. */
export function geminiToAnthropicMessage(response, { model, namer, signatures = null }) {
  const parts = response?.candidates?.[0]?.content?.parts ?? [];
  const content = [];
  let sawToolUse = false;
  for (const part of parts) {
    if (part.functionCall) {
      const id = part.functionCall.id || toolUseId();
      signatures?.set(id, part.thoughtSignature);
      sawToolUse = true;
      content.push({ type: 'tool_use', id, name: namer.original(part.functionCall.name), input: part.functionCall.args ?? {} });
    } else if (part.thought && typeof part.text === 'string') {
      content.push({ type: 'thinking', thinking: part.text, signature: part.thoughtSignature || 'gemini' });
    } else if (typeof part.text === 'string' && part.text) {
      const last = content.at(-1);
      if (last?.type === 'text') last.text += part.text;
      else content.push({ type: 'text', text: part.text });
    }
  }
  return {
    id: messageId(),
    type: 'message',
    role: 'assistant',
    model,
    content,
    stop_reason: stopReasonFor(response?.candidates?.[0]?.finishReason, sawToolUse),
    stop_sequence: null,
    usage: anthropicUsage(response?.usageMetadata),
  };
}

/**
 * Streamed Gemini chunks → Messages SSE events. `push` takes one unwrapped
 * Gemini response chunk and returns the SSE text to write; `finish` closes
 * whatever is open and ends the message.
 */
export function createAnthropicStream({ model, namer, signatures = null }) {
  let started = false;
  let index = -1;
  let open = null;
  let sawToolUse = false;
  let finishReason = null;
  let usageMetadata = null;
  let pendingSignature = null;
  const event = (name, data) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
  const start = () => {
    if (started) return '';
    started = true;
    return event('message_start', {
      type: 'message_start',
      message: {
        id: messageId(), type: 'message', role: 'assistant', model, content: [],
        stop_reason: null, stop_sequence: null,
        usage: { ...anthropicUsage(usageMetadata), output_tokens: 0 },
      },
    });
  };
  const close = () => {
    if (!open) return '';
    let out = '';
    if (open === 'thinking') {
      out += event('content_block_delta', { type: 'content_block_delta', index, delta: { type: 'signature_delta', signature: pendingSignature || 'gemini' } });
      pendingSignature = null;
    }
    out += event('content_block_stop', { type: 'content_block_stop', index });
    open = null;
    return out;
  };
  const openBlock = (type, block) => {
    let out = close();
    index += 1;
    open = type;
    out += event('content_block_start', { type: 'content_block_start', index, content_block: block });
    return out;
  };

  return {
    push(chunk) {
      if (chunk?.usageMetadata) usageMetadata = chunk.usageMetadata;
      const candidate = chunk?.candidates?.[0];
      if (candidate?.finishReason) finishReason = candidate.finishReason;
      let out = start();
      for (const part of candidate?.content?.parts ?? []) {
        if (part.functionCall) {
          const id = part.functionCall.id || toolUseId();
          signatures?.set(id, part.thoughtSignature);
          sawToolUse = true;
          out += openBlock('tool_use', { type: 'tool_use', id, name: namer.original(part.functionCall.name), input: {} });
          out += event('content_block_delta', {
            type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(part.functionCall.args ?? {}) },
          });
          out += close();
        } else if (part.thought && typeof part.text === 'string') {
          if (open !== 'thinking') out += openBlock('thinking', { type: 'thinking', thinking: '', signature: '' });
          if (part.thoughtSignature) pendingSignature = part.thoughtSignature;
          if (part.text) out += event('content_block_delta', { type: 'content_block_delta', index, delta: { type: 'thinking_delta', thinking: part.text } });
        } else if (typeof part.text === 'string' && part.text) {
          if (open !== 'text') out += openBlock('text', { type: 'text', text: '' });
          out += event('content_block_delta', { type: 'content_block_delta', index, delta: { type: 'text_delta', text: part.text } });
        }
      }
      return out;
    },
    finish() {
      let out = start() + close();
      out += event('message_delta', {
        type: 'message_delta',
        delta: { stop_reason: stopReasonFor(finishReason, sawToolUse), stop_sequence: null },
        usage: anthropicUsage(usageMetadata),
      });
      out += event('message_stop', { type: 'message_stop' });
      return out;
    },
    usageMetadata: () => usageMetadata,
  };
}

const ERROR_TYPES = { 400: 'invalid_request_error', 401: 'authentication_error', 403: 'permission_error', 404: 'not_found_error', 413: 'request_too_large', 429: 'rate_limit_error', 503: 'overloaded_error', 529: 'overloaded_error' };

function sendAnthropicError(res, status, message, headers = {}) {
  sendJson(res, status, { type: 'error', error: { type: ERROR_TYPES[status] ?? 'api_error', message } }, headers);
}

async function readRest(req, head, ended, limit) {
  const chunks = head ? [head] : [];
  let bytes = head?.length ?? 0;
  if (!ended) {
    for await (const chunk of req) {
      bytes += chunk.length;
      if (bytes > limit) {
        const error = new Error('body too large');
        error.code = 'BODY_TOO_LARGE';
        throw error;
      }
      chunks.push(chunk);
    }
  }
  return Buffer.concat(chunks);
}

/**
 * The bridge the Claude proxy consults before anything else. `intercept`
 * reads only as much of the body as it takes to see the model; a turn that
 * does not name a Gemini model is handed back with the bytes read, like the
 * third-party relay does.
 */
export function createGeminiBridge({
  store,
  tokens,
  models,
  upstreamBaseUrl,
  requestMetrics = null,
  fetchImpl = fetch,
  now = Date.now,
  // Off by default and off in production (2026-12-02, owner's decision): the
  // first Antigravity account was suspended with Claude Code-shaped turns
  // among its traffic, the shape reported as most visible to Google. A
  // gemini-* turn on the Claude route is answered with the reason instead.
  enabled = false,
}) {
  const signatures = new SignatureCache({ now });

  /** The Gemini account a Claude device's Gemini turns are sent on. */
  function accountFor(device) {
    const candidates = (store.state?.accounts ?? []).filter((account) => (
      account.provider === 'gemini'
      && ['stored', 'healthy'].includes(account.status)
      && account.credential
      && accountUsableByDevice(account, device)
    ));
    // Healthy before merely stored; then the oldest, so the choice is stable.
    candidates.sort((a, b) => (a.status === 'healthy' ? 0 : 1) - (b.status === 'healthy' ? 0 : 1)
      || String(a.created_at).localeCompare(String(b.created_at)));
    return candidates[0] ?? null;
  }

  function active() {
    return (store.state?.accounts ?? []).some((account) => account.provider === 'gemini' && account.credential);
  }

  async function intercept(req, res, { device, path }) {
    if (req.method !== 'POST' || !active() || !['/v1/messages', '/v1/messages/count_tokens'].includes(path)) {
      return { handled: false, prefix: null };
    }
    const prefix = await readModelPrefix(req);
    if (prefix.aborted || res.destroyed || (!prefix.ended && req.destroyed)) return { handled: true, prefix: null };
    const requested = prefix.scanner.snapshot().model ?? prefix.model;
    if (!isGeminiModelName(requested)) return { handled: false, prefix };
    if (!enabled) {
      if (path === '/v1/messages/count_tokens') {
        sendJson(res, 200, { input_tokens: 0 });
      } else {
        log('gemini_bridge_disabled', { device_id: device.id, model: requested });
        sendAnthropicError(res, 403, '【网关限制】已关闭在 Claude Code 里切换到 Gemini：Google 会封禁带有 Claude Code 形态请求的 Antigravity 账号。请改用 Gemini CLI 或 Paseo 的 Gemini provider，并在这里用 /model 切回 Claude 模型。 / Gemini inside Claude Code is turned off on this gateway (Google suspends Antigravity accounts carrying Claude Code-shaped traffic). Use Gemini CLI or Paseo\'s Gemini provider, and /model back to a Claude model here.', { 'x-should-retry': 'false' });
      }
      // The body is left unread; the response above ends the exchange.
      req.resume();
      return { handled: true, prefix: null };
    }
    await handle(req, res, { device, path, prefix, requested });
    return { handled: true, prefix: null };
  }

  async function handle(req, res, { device, path, prefix, requested }) {
    const startedAtMs = now();
    const startedAtMonotonic = performance.now();
    const account = accountFor(device);
    const record = (row) => {
      enqueueMetricSafely(requestMetrics, {
        startedAtMs,
        method: 'POST',
        path,
        deviceId: device.id,
        machineId: device.machine_id ?? null,
        memberLabel: device.member_label,
        accountId: account?.id ?? null,
        accountAlias: account?.alias ?? 'unavailable',
        model: requested,
        stream: false,
        statusCode: null,
        outcome: 'rejected',
        ttfbMs: null,
        durationMs: Math.max(0, Math.round(performance.now() - startedAtMonotonic)),
        requestBytes: 0,
        responseBytes: 0,
        upstreamRequestId: null,
        ...unavailableUsage(),
        ...row,
      }, { accountId: account?.id ?? null, deviceId: device.id });
    };

    let raw;
    try {
      raw = await readRest(req, prefix.head, prefix.ended, MAX_REQUEST_BYTES);
    } catch (error) {
      const tooLarge = error.code === 'BODY_TOO_LARGE';
      if (path === '/v1/messages') record({ statusCode: tooLarge ? 413 : 400, outcome: tooLarge ? 'request_too_large' : 'rejected' });
      if (!res.headersSent) sendAnthropicError(res, tooLarge ? 413 : 400, tooLarge ? 'request body too large' : 'request body unreadable');
      return;
    }
    let body;
    try {
      body = JSON.parse(raw.toString('utf8'));
    } catch {
      body = null;
    }
    if (!body || typeof body !== 'object' || !Array.isArray(body.messages)) {
      if (path === '/v1/messages') record({ statusCode: 400, requestBytes: raw.length });
      sendAnthropicError(res, 400, 'the request body must be a Messages request');
      return;
    }

    // Token counting is advisory; Claude Code uses it for its context meter.
    if (path === '/v1/messages/count_tokens') {
      sendJson(res, 200, { input_tokens: Math.ceil(raw.length / 4) });
      return;
    }

    if (!account) {
      log('gemini_bridge_no_account', { device_id: device.id, model: requested });
      record({ statusCode: 503, requestBytes: raw.length });
      sendAnthropicError(res, 503, 'No Gemini account is available to this device on the gateway. Switch back with /model.', { 'x-should-retry': 'false' });
      return;
    }
    const blocked = typeof store.modelBlockRules === 'function' ? modelBlockRuleFor(store.modelBlockRules(), geminiModelId(requested)) : null;
    if (blocked) {
      record({ statusCode: MODEL_REFUSAL_STATUS, outcome: 'model_blocked', requestBytes: raw.length });
      sendAnthropicError(res, MODEL_REFUSAL_STATUS, modelBlockMessage(blocked, requested), { 'x-should-retry': 'false' });
      return;
    }

    let credential;
    try {
      credential = await tokens.credentialFor(account.id);
    } catch (error) {
      log('gemini_bridge_credential_unavailable', { account_id: account.id, device_id: device.id, code: error.code ?? error.name ?? 'unknown' });
      record({ statusCode: 503, requestBytes: raw.length });
      sendAnthropicError(res, 503, 'The Gemini account on the gateway needs to be authorized again.', { 'x-should-retry': 'false' });
      return;
    }
    let listed = null;
    try {
      listed = await models.modelsFor(account.id);
    } catch {
      listed = models.peek(account.id)?.models ?? null;
    }
    const model = resolveGeminiModel(geminiModelForEffort(geminiModelId(requested), body.output_config?.effort, listed), listed);
    // The level picked by effort is a model of its own, and may be the one a
    // rule names.
    const blockedTier = model !== geminiModelId(requested) && typeof store.modelBlockRules === 'function'
      ? modelBlockRuleFor(store.modelBlockRules(), model)
      : null;
    if (blockedTier) {
      record({ statusCode: MODEL_REFUSAL_STATUS, outcome: 'model_blocked', requestBytes: raw.length });
      sendAnthropicError(res, MODEL_REFUSAL_STATUS, modelBlockMessage(blockedTier, model), { 'x-should-retry': 'false' });
      return;
    }
    await refreshHubVersion({ fetchImpl });

    const streaming = body.stream === true;
    const { request, namer } = anthropicToGemini(body, { signatures });
    const envelope = JSON.stringify(wrapGeminiRequest(request, { model, projectId: credential.projectId, deviceId: device.id }));
    const clientGone = new AbortController();
    res.once('close', () => clientGone.abort());
    const metricBase = { model, stream: streaming, requestBytes: raw.length };

    let upstream;
    try {
      upstream = await fetchImpl(`${upstreamBaseUrl.replace(/\/$/, '')}/v1internal:${streaming ? 'streamGenerateContent?alt=sse' : 'generateContent'}`, {
        method: 'POST',
        headers: geminiUpstreamHeaders(credential.accessToken, { accept: streaming ? 'text/event-stream' : 'application/json' }),
        body: envelope,
        signal: AbortSignal.any([clientGone.signal, AbortSignal.timeout(streaming ? STREAM_TIMEOUT_MS : UPSTREAM_TIMEOUT_MS)]),
      });
    } catch (error) {
      if (clientGone.signal.aborted) {
        record({ ...metricBase, outcome: 'client_disconnected' });
        return;
      }
      log('gemini_bridge_upstream_failed', { account_id: account.id, device_id: device.id, code: error?.name === 'TimeoutError' ? 'timeout' : (error?.code ?? error?.name ?? 'unknown') });
      record({ ...metricBase, statusCode: 502, outcome: 'upstream_error' });
      if (!res.headersSent) sendAnthropicError(res, 502, 'the Gemini upstream request failed');
      return;
    }
    const ttfbMs = Math.max(0, Math.round(performance.now() - startedAtMonotonic));

    if (!upstream.ok) {
      const text = await upstream.text().catch(() => '');
      let message = '';
      try {
        message = JSON.parse(text)?.error?.message ?? '';
      } catch {
        message = text.slice(0, 300);
      }
      log('gemini_bridge_upstream_refused', { account_id: account.id, device_id: device.id, status: upstream.status, model, message: String(message).slice(0, 300) });
      if (isTermsOfServiceBan(upstream.status, message)) {
        store.updateAccountHealth?.(account.id, { success: false, error: 'Google has disabled Antigravity for this account (terms of service)' }).catch(() => {});
      }
      if (upstream.status === 401) tokens.forget(account.id);
      record({ ...metricBase, statusCode: upstream.status, outcome: 'upstream_error', ttfbMs, responseBytes: text.length });
      const status = [400, 401, 403, 404, 413, 429].includes(upstream.status) ? upstream.status : upstream.status >= 500 ? 503 : 502;
      sendAnthropicError(res, status === 401 ? 503 : status, `Gemini (${model}): ${message || `upstream ${upstream.status}`}`);
      return;
    }

    if (!streaming) {
      let parsed;
      try {
        const buffer = await readRest(upstream.body ?? [], null, false, MAX_RESPONSE_BYTES);
        parsed = JSON.parse(buffer.toString('utf8'));
      } catch {
        record({ ...metricBase, statusCode: 502, outcome: 'upstream_error', ttfbMs });
        sendAnthropicError(res, 502, 'the Gemini response could not be read');
        return;
      }
      const response = parsed?.response ?? parsed;
      const message = geminiToAnthropicMessage(response, { model: requested, namer, signatures });
      const out = Buffer.from(JSON.stringify(message));
      store.updateAccountHealth?.(account.id, { success: true }).catch(() => {});
      record({ ...metricBase, statusCode: 200, outcome: 'completed', ttfbMs, responseBytes: out.length, ...geminiUsageSnapshot(response?.usageMetadata) });
      if (res.destroyed) return;
      res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': String(out.length) });
      res.end(out);
      return;
    }

    const stream = createAnthropicStream({ model: requested, namer, signatures });
    let responseBytes = 0;
    const write = async (text) => {
      if (res.destroyed || !text) return;
      const bytes = Buffer.from(text, 'utf8');
      responseBytes += bytes.length;
      if (!res.write(bytes)) {
        await new Promise((resolve) => {
          const done = () => {
            res.off('drain', done);
            res.off('close', done);
            resolve();
          };
          res.on('drain', done);
          res.on('close', done);
        });
      }
    };
    const consume = async (eventText) => {
      const data = eventText.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trimStart()).join('\n');
      if (!data) return;
      let parsed;
      try {
        parsed = JSON.parse(data);
      } catch {
        return;
      }
      await write(stream.push(parsed?.response ?? parsed));
    };
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    const decoder = new TextDecoder();
    let pending = '';
    let outcome = 'completed';
    try {
      for await (const chunk of upstream.body) {
        pending += decoder.decode(chunk, { stream: true });
        let boundary;
        while ((boundary = /\r?\n\r?\n/.exec(pending))) {
          const eventText = pending.slice(0, boundary.index);
          pending = pending.slice(boundary.index + boundary[0].length);
          await consume(eventText);
        }
        if (res.destroyed) break;
      }
      pending += decoder.decode();
      if (pending.trim()) await consume(pending);
    } catch {
      outcome = clientGone.signal.aborted || res.destroyed ? 'client_disconnected' : 'upstream_error';
    }
    if (res.destroyed && outcome === 'completed') outcome = 'client_disconnected';
    if (outcome === 'upstream_error') {
      // Said in-band: the status line has long been sent.
      await write(`event: error\ndata: ${JSON.stringify({ type: 'error', error: { type: 'api_error', message: 'the Gemini stream ended early' } })}\n\n`);
      log('gemini_bridge_stream_failed', { account_id: account.id, device_id: device.id });
    } else if (outcome === 'completed') {
      await write(stream.finish());
      store.updateAccountHealth?.(account.id, { success: true }).catch(() => {});
    }
    if (!res.destroyed) res.end();
    record({ ...metricBase, statusCode: 200, outcome, ttfbMs, responseBytes, ...geminiUsageSnapshot(stream.usageMetadata()) });
  }

  return { active, intercept };
}
