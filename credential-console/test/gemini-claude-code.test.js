import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createCredentialConsole } from '../server.js';
import { CredentialStore } from '../lib/store.js';
import {
  SignatureCache,
  anthropicToGemini,
  createAnthropicStream,
  geminiSchema,
  geminiModelForEffort,
  geminiModelId,
  geminiToAnthropicMessage,
  isGeminiModelName,
} from '../lib/gemini-anthropic.js';

test('only gemini-* model names are taken off the Claude route', () => {
  assert.equal(isGeminiModelName('gemini-4-neon-high'), true);
  assert.equal(isGeminiModelName('Gemini-3.8-flash'), true);
  assert.equal(isGeminiModelName('claude-opus-5-5'), false);
  assert.equal(isGeminiModelName('deepseek-v4-flash'), false);
  assert.equal(isGeminiModelName(null), false);
  // Claude Code's 1M marker rides on the name; Google is sent the bare id.
  assert.equal(isGeminiModelName('gemini-4-neon-high[1m]'), true);
  assert.equal(geminiModelId('gemini-4-neon-high[1m]'), 'gemini-4-neon-high');
  assert.equal(isGeminiModelName('gemini-4-neon-high[1m] '), false);
});

test('a Gemini model named without its thinking level takes it from the effort Claude Code sends', () => {
  const models = ['gemini-4-neon-low', 'gemini-4-neon-medium', 'gemini-4-neon-high', 'gemini-4-neon-xhigh',
    'gemini-4-carbon-low', 'gemini-4-carbon-medium', 'gemini-4-carbon-high', 'gemini-3-flash'].map((id) => ({ id }));
  assert.equal(geminiModelForEffort('gemini-4-neon', 'low', models), 'gemini-4-neon-low');
  assert.equal(geminiModelForEffort('gemini-4-neon', 'xhigh', models), 'gemini-4-neon-xhigh');
  assert.equal(geminiModelForEffort('gemini-4-neon', 'max', models), 'gemini-4-neon-xhigh');
  assert.equal(geminiModelForEffort('gemini-4-neon', undefined, models), 'gemini-4-neon-high');
  // A level the model lacks falls to the highest one below it.
  assert.equal(geminiModelForEffort('gemini-4-carbon', 'xhigh', models), 'gemini-4-carbon-high');
  assert.equal(geminiModelForEffort('gemini-4-carbon', 'max', models), 'gemini-4-carbon-high');
  // Spelled-out levels, models without levels and unknown names are left alone.
  assert.equal(geminiModelForEffort('gemini-4-neon-low', 'xhigh', models), 'gemini-4-neon-low');
  assert.equal(geminiModelForEffort('gemini-3-flash', 'xhigh', models), 'gemini-3-flash');
  assert.equal(geminiModelForEffort('gemini-pro', 'xhigh', models), 'gemini-pro');
  assert.equal(geminiModelForEffort('gemini-4-neon', 'xhigh', null), 'gemini-4-neon');
});

test('tool schemas are reduced to what Gemini accepts', () => {
  const schema = geminiSchema({
    $schema: 'http://json-schema.org/draft-07/schema#',
    type: 'object',
    additionalProperties: false,
    properties: {
      path: { type: 'string', minLength: 1, description: 'File' },
      mode: { anyOf: [{ type: 'null' }, { type: 'string', enum: ['a', 'b'] }] },
      count: { type: ['integer', 'null'], default: 3 },
      flags: { type: 'array' },
      kind: { const: 1 },
    },
    required: ['path', 'missing'],
  });
  assert.deepEqual(schema, {
    type: 'OBJECT',
    properties: {
      path: { type: 'STRING', description: 'File minLength: 1' },
      mode: { type: 'STRING', enum: ['a', 'b'] },
      count: { type: 'INTEGER' },
      flags: { type: 'ARRAY', items: { type: 'STRING' } },
      kind: { type: 'STRING', enum: ['1'] },
    },
    required: ['path'],
  });
});

test('a Claude Code conversation becomes Gemini contents, tools and config', () => {
  const signatures = new SignatureCache();
  signatures.set('toolu_1', 'sig-from-gemini');
  const longName = `mcp__${'x'.repeat(80)}__tool`;
  const { request, namer } = anthropicToGemini({
    model: 'gemini-4-neon-high',
    max_tokens: 128000,
    thinking: { type: 'enabled', budget_tokens: 4000 },
    system: [{ type: 'text', text: "You are Claude Code, Anthropic's official CLI for Claude." }, { type: 'text', text: 'Be brief.' }],
    tools: [
      { name: 'Read', description: 'Read a file', input_schema: { type: 'object', properties: { file_path: { type: 'string' } }, required: ['file_path'] } },
      { name: longName, description: 'long', input_schema: { type: 'object', properties: {} } },
      { type: 'web_search_20250305', name: 'web_search' },
    ],
    messages: [
      { role: 'user', content: 'read a.txt' },
      { role: 'assistant', content: [
        { type: 'thinking', thinking: 'secret', signature: 'anthropic-sig' },
        { type: 'text', text: 'Reading.' },
        { type: 'tool_use', id: 'toolu_1', name: 'Read', input: { file_path: 'a.txt' } },
      ] },
      { role: 'user', content: [
        { type: 'tool_result', tool_use_id: 'toolu_1', content: [{ type: 'text', text: 'hello' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAA=' } }] },
        { type: 'text', text: 'what does it say?' },
      ] },
    ],
  }, { signatures });

  // System prompt in the first user turn, with the vendor names scrubbed.
  assert.match(request.contents[0].parts[0].text, /^<system-instructions>\nYou are the assistant, the vendor's official CLI for Claude\.\nBe brief\./);
  assert.equal(request.contents[0].parts[1].text, 'read a.txt');
  // Claude's thinking is dropped; the call carries Gemini's own signature back.
  assert.deepEqual(request.contents[1], {
    role: 'model',
    parts: [
      { text: 'Reading.' },
      { functionCall: { name: 'Read', args: { file_path: 'a.txt' }, id: 'toolu_1' }, thoughtSignature: 'sig-from-gemini' },
    ],
  });
  assert.deepEqual(request.contents[2].parts[0], { functionResponse: { id: 'toolu_1', name: 'Read', response: { output: 'hello' } } });
  assert.equal(request.contents[2].parts[1].text, 'what does it say?');
  assert.deepEqual(request.contents[2].parts[2], { inlineData: { mimeType: 'image/png', data: 'AAA=' } });
  // Server tools are not declared; the long MCP name gets an alias that maps back.
  const names = request.tools[0].functionDeclarations.map((entry) => entry.name);
  assert.equal(names.length, 2);
  assert.ok(names[1].length <= 64);
  assert.equal(namer.original(names[1]), longName);
  assert.equal('parameters' in request.tools[0].functionDeclarations[1], false);
  assert.deepEqual(request.generationConfig, { maxOutputTokens: 65536, thinkingConfig: { includeThoughts: true } });
});

test('a Gemini answer becomes a Messages answer, and its call signature is kept', () => {
  const signatures = new SignatureCache();
  const { namer } = anthropicToGemini({ messages: [], tools: [{ name: 'Bash', input_schema: { type: 'object', properties: { command: { type: 'string' } } } }] });
  const message = geminiToAnthropicMessage({
    candidates: [{ content: { parts: [
      { thought: true, text: 'plan' },
      { text: 'Running.' },
      { functionCall: { id: 'call-1', name: 'Bash', args: { command: 'ls' } }, thoughtSignature: 'sig-1' },
    ] }, finishReason: 'STOP' }],
    usageMetadata: { promptTokenCount: 100, cachedContentTokenCount: 40, candidatesTokenCount: 10, thoughtsTokenCount: 5 },
  }, { model: 'gemini-4-neon-high', namer, signatures });
  assert.equal(message.stop_reason, 'tool_use');
  assert.deepEqual(message.content.map((block) => block.type), ['thinking', 'text', 'tool_use']);
  assert.deepEqual(message.content[2], { type: 'tool_use', id: 'call-1', name: 'Bash', input: { command: 'ls' } });
  assert.deepEqual(message.usage, { input_tokens: 60, cache_creation_input_tokens: 0, cache_read_input_tokens: 40, output_tokens: 15 });
  assert.equal(signatures.get('call-1'), 'sig-1');
});

test('streamed Gemini chunks become the Messages event sequence Claude Code reads', () => {
  const { namer } = anthropicToGemini({ messages: [] });
  const stream = createAnthropicStream({ model: 'gemini-x', namer });
  let text = stream.push({ candidates: [{ content: { parts: [{ thought: true, text: 'hm' }] } }], usageMetadata: { promptTokenCount: 50 } });
  text += stream.push({ candidates: [{ content: { parts: [{ text: 'Hel' }] } }] });
  text += stream.push({ candidates: [{ content: { parts: [{ text: 'lo' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 2 } });
  text += stream.finish();
  const events = text.trim().split('\n\n').map((block) => {
    const [name, data] = block.split('\n');
    return { name: name.slice(7), data: JSON.parse(data.slice(6)) };
  });
  assert.deepEqual(events.map((event) => event.name), [
    'message_start',
    'content_block_start', 'content_block_delta', 'content_block_delta', 'content_block_stop',
    'content_block_start', 'content_block_delta', 'content_block_delta', 'content_block_stop',
    'message_delta', 'message_stop',
  ]);
  assert.equal(events[0].data.message.usage.input_tokens, 50);
  assert.equal(events[3].data.delta.type, 'signature_delta');
  assert.equal(events[7].data.delta.text, 'lo');
  assert.equal(events[9].data.delta.stop_reason, 'end_turn');
  assert.equal(events[9].data.usage.output_tokens, 2);
});

async function bridgeConsole(t, { enabled = true } = {}) {
  const home = await mkdtemp(join(tmpdir(), 'gemini-bridge-'));
  const store = await new CredentialStore(home, { allowKeyInit: true }).init();
  const claude = await store.addAccount({ provider: 'claude', alias: 'claude-1', emailLabel: 'a@b.co', credential: { oauth_token: 'sk-ant-oat01-test' } });
  const gemini = await store.addAccount({ provider: 'gemini', alias: 'gemini-1', emailLabel: '', credential: { refresh_token: 'rt', project_id: 'proj-1' } });
  gemini.status = 'healthy';
  const issued = await store.issueDeviceCredential({ accountId: claude.id, memberLabel: 'm', deviceName: 'laptop' });

  const anthropicCalls = [];
  const anthropic = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    anthropicCalls.push(JSON.parse(body));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ id: 'msg_1', type: 'message', role: 'assistant', content: [{ type: 'text', text: 'from claude' }], usage: { input_tokens: 1, output_tokens: 1 } }));
  });
  await new Promise((resolve) => anthropic.listen(0, '127.0.0.1', resolve));

  const googleCalls = [];
  const fetchImpl = async (url, init = {}) => {
    const target = String(url);
    if (target.includes('manifest')) return new Response('version: 2.40.0\n');
    if (target.endsWith(':fetchAvailableModels')) {
      return Response.json({
        models: { 'gemini-4-neon-low': {}, 'gemini-4-neon-high': {}, 'gemini-4-neon-xhigh': {}, 'gemini-3.8-flash-low': {}, 'gemini-3.8-flash-high': {} },
        defaultAgentModelId: 'gemini-4-neon-high',
      });
    }
    const body = JSON.parse(init.body);
    googleCalls.push({ url: target, body });
    const answer = body.request.contents.at(-1).parts.some((part) => part.functionResponse)
      ? [{ text: 'The file says hello.' }]
      : [{ text: 'Reading it.' }, { functionCall: { id: 'call-7', name: 'Read', args: { file_path: 'a.txt' } }, thoughtSignature: 'sig-7' }];
    const response = {
      candidates: [{ content: { role: 'model', parts: answer }, finishReason: 'STOP' }],
      usageMetadata: { promptTokenCount: 30, candidatesTokenCount: 6 },
    };
    if (target.includes('streamGenerateContent')) {
      const text = answer.map((part) => `data: ${JSON.stringify({ response: { candidates: [{ content: { role: 'model', parts: [part] } }], usageMetadata: { promptTokenCount: 30 } } })}\r\n\r\n`).join('')
        + `data: ${JSON.stringify({ response: { candidates: [{ content: { role: 'model', parts: [] }, finishReason: 'STOP' }], usageMetadata: response.usageMetadata } })}\r\n\r\n`;
      return new Response(text, { headers: { 'Content-Type': 'text/event-stream' } });
    }
    return Response.json({ response });
  };
  const metrics = [];
  const { server } = await createCredentialConsole({
    geminiEnabled: true,
    store,
    home,
    usageMonitor: { snapshotForAccount: () => null, refreshAccount: async () => null, stop() {} },
    requestMetrics: { enqueueRequest: (row) => metrics.push(row), stats: {} },
    metricsQueryService: false,
    adminAuth: 'open',
    cookieSecure: false,
    publicBaseUrl: 'http://credential-console.test',
    claudeUpstreamBaseUrl: `http://127.0.0.1:${anthropic.address().port}`,
    geminiFetchImpl: fetchImpl,
    geminiUpstreamBaseUrl: 'https://cloudcode.test',
    geminiTokens: { async credentialFor() { return { accessToken: 'at', projectId: 'proj-1' }; }, forget() {} },
    geminiClaudeCodeEnabled: enabled,
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await new Promise((resolve) => anthropic.close(resolve));
    await rm(home, { recursive: true, force: true });
  });
  const call = (body, path = '/claude/v1/messages') => fetch(`http://127.0.0.1:${server.address().port}${path}`, {
    method: 'POST',
    headers: { 'x-api-key': issued.token, 'content-type': 'application/json', 'anthropic-version': '2023-06-01' },
    body: JSON.stringify(body),
  });
  return { call, anthropicCalls, googleCalls, metrics, gemini };
}

const TOOLS = [{ name: 'Read', description: 'Read', input_schema: { type: 'object', properties: { file_path: { type: 'string' } } } }];

test('a Claude Code session switches to Gemini mid-conversation and back, tools and all', async (t) => {
  const app = await bridgeConsole(t);
  const history = [{ role: 'user', content: 'hi' }, { role: 'assistant', content: [{ type: 'thinking', thinking: 'x', signature: 's' }, { type: 'text', text: 'Hello from Claude.' }] }];

  // Turn on Gemini, streamed, answering with a tool call.
  const first = await app.call({ model: 'gemini-4-neon-high', max_tokens: 1000, stream: true, tools: TOOLS, messages: [...history, { role: 'user', content: 'read a.txt' }] });
  assert.equal(first.status, 200);
  assert.match(first.headers.get('content-type'), /text\/event-stream/);
  const events = (await first.text()).trim().split('\n\n').map((block) => JSON.parse(block.split('\n')[1].slice(6)));
  const toolStart = events.find((event) => event.type === 'content_block_start' && event.content_block.type === 'tool_use');
  assert.deepEqual(toolStart.content_block, { type: 'tool_use', id: 'call-7', name: 'Read', input: {} });
  assert.equal(events.at(-2).delta.stop_reason, 'tool_use');
  assert.equal(app.googleCalls[0].url, 'https://cloudcode.test/v1internal:streamGenerateContent?alt=sse');
  assert.equal(app.googleCalls[0].body.model, 'gemini-4-neon-high');
  assert.equal(app.googleCalls[0].body.project, 'proj-1');
  assert.equal(app.anthropicCalls.length, 0);

  // Tool result back on Gemini, not streamed: the replayed call carries its signature.
  const second = await app.call({
    model: 'gemini-4-neon-high', max_tokens: 1000, tools: TOOLS,
    messages: [...history,
      { role: 'user', content: 'read a.txt' },
      { role: 'assistant', content: [{ type: 'text', text: 'Reading it.' }, { type: 'tool_use', id: 'call-7', name: 'Read', input: { file_path: 'a.txt' } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call-7', content: 'hello' }] }],
  });
  const answer = await second.json();
  assert.equal(answer.content[0].text, 'The file says hello.');
  assert.equal(answer.model, 'gemini-4-neon-high');
  const replayed = app.googleCalls[1].body.request.contents.find((content) => content.role === 'model' && content.parts.some((part) => part.functionCall));
  assert.equal(replayed.parts.find((part) => part.functionCall).thoughtSignature, 'sig-7');

  // `/model` back to Claude: the same history goes to the Anthropic account untouched.
  const third = await app.call({ model: 'claude-opus-5-5', max_tokens: 1000, messages: [...history, { role: 'user', content: 'and you?' }] });
  assert.equal((await third.json()).content[0].text, 'from claude');
  assert.equal(app.anthropicCalls.length, 1);
  assert.equal(app.anthropicCalls[0].model, 'claude-opus-5-5');

  // Metered against the Gemini account, by the Claude device.
  const geminiRows = app.metrics.filter((row) => row.accountId === app.gemini.id);
  assert.equal(geminiRows.length, 2);
  assert.deepEqual(geminiRows.map((row) => row.outcome), ['completed', 'completed']);
  assert.equal(geminiRows[0].outputTokens, 6);
});

test('a family name resolves, and count_tokens for a Gemini model is answered here', async (t) => {
  const app = await bridgeConsole(t);
  const response = await app.call({ model: 'gemini-pro', max_tokens: 100, messages: [{ role: 'user', content: 'hi' }] });
  assert.equal(response.status, 200);
  assert.equal(app.googleCalls[0].body.model, 'gemini-4-neon-high');
  const marked = await app.call({ model: 'gemini-4-neon-high[1m]', max_tokens: 100, messages: [{ role: 'user', content: 'hi' }] });
  assert.equal(marked.status, 200);
  assert.equal(app.googleCalls[1].body.model, 'gemini-4-neon-high');
  assert.equal((await marked.json()).model, 'gemini-4-neon-high[1m]');
  const counted = await app.call({ model: 'gemini-pro', messages: [{ role: 'user', content: 'hello there' }] }, '/claude/v1/messages/count_tokens');
  assert.ok((await counted.json()).input_tokens > 0);
  assert.equal(app.anthropicCalls.length, 0);
});

test('the effort Claude Code sends picks the thinking level of a bare Gemini model name', async (t) => {
  const app = await bridgeConsole(t);
  const ask = (model, effort) => app.call({
    model, max_tokens: 100, messages: [{ role: 'user', content: 'hi' }],
    ...(effort ? { thinking: { type: 'adaptive' }, output_config: { effort } } : {}),
  });
  for (const [model, effort, expected] of [
    ['gemini-4-neon[1m]', 'xhigh', 'gemini-4-neon-xhigh'],
    ['gemini-4-neon', 'low', 'gemini-4-neon-low'],
    ['gemini-4-neon', null, 'gemini-4-neon-high'],
    ['gemini-3.8-flash', 'max', 'gemini-3.8-flash-high'],
  ]) {
    const response = await ask(model, effort);
    assert.equal(response.status, 200, `${model} ${effort}`);
    assert.equal(app.googleCalls.at(-1).body.model, expected, `${model} ${effort}`);
  }
  assert.equal(app.anthropicCalls.length, 0);
});

test('by default a gemini-* turn on the Claude route is refused with the reason, and nothing reaches either upstream', async (t) => {
  const app = await bridgeConsole(t, { enabled: false });
  const refused = await app.call({ model: 'gemini-4-neon-high[1m]', max_tokens: 100, messages: [{ role: 'user', content: 'hi' }] });
  assert.equal(refused.status, 403);
  assert.equal(refused.headers.get('x-should-retry'), 'false');
  const body = await refused.json();
  assert.equal(body.error.type, 'permission_error');
  assert.match(body.error.message, /已关闭在 Claude Code 里切换到 Gemini/);
  assert.match(body.error.message, /Gemini CLI/);
  const counted = await app.call({ model: 'gemini-4-neon-high', messages: [{ role: 'user', content: 'hi' }] }, '/claude/v1/messages/count_tokens');
  assert.equal(counted.status, 200);
  // A Claude turn still goes to Anthropic as before.
  const claude = await app.call({ model: 'claude-opus-5-5', max_tokens: 100, messages: [{ role: 'user', content: 'hi' }] });
  assert.equal(claude.status, 200);
  assert.equal(app.googleCalls.length, 0);
  assert.equal(app.anthropicCalls.length, 1);
});
