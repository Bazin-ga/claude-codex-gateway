/**
 * The public guest entrance: guest keys used from the open internet, outside
 * the tailnet.
 *
 * The console itself is only ever reached through `tailscale serve`, so
 * reachability is most of its access control. This entrance is a second
 * listener, still on loopback, that a TLS reverse proxy on the public address
 * forwards to. It is deliberately narrow:
 *
 *   - only the two subscription routes (`/claude/…`, `/codex-api/…`, which
 *     include `key-info`, see lib/guest-info.js) pass, and a page at `/` that
 *     explains the setup and looks a key up; no console page, no login, no
 *     machine control, no Bedrock;
 *   - every request must carry the shared passphrase in a header (or, for the
 *     page, in its form), checked before anything else;
 *   - behind the passphrase the token must be a guest key an administrator
 *     opened to public use. A member's device token is refused here even with
 *     the passphrase, and so is a guest key that was not opened.
 *
 * Tailscale identity headers are stripped on the way in, and the passphrase
 * header is removed before the request reaches a proxy, so it never travels
 * upstream.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { escapeHtml, refuseAfterDraining, sendHtml, sendJson, sendText } from './http.js';

export const PUBLIC_GUEST_PASSPHRASE_HEADER = 'x-tokenshare-passphrase';
/** The header as it is written in a client's settings. */
export const PUBLIC_GUEST_PASSPHRASE_HEADER_DISPLAY = 'X-Tokenshare-Passphrase';
/** Wrong passphrases from one address before it is turned away for a while. */
export const PUBLIC_GUEST_FAILURE_LIMIT = Object.freeze({ max: 30, windowMs: 10 * 60_000 });
const MAX_FAILURE_RECORDS = 10_000;
const MAX_FORM_BYTES = 4096;
const PUBLIC_ROUTES = Object.freeze(['/claude/', '/codex-api/']);

const PUBLIC_ENTRANCE = Symbol('public guest entrance');

/** Whether a request came in through the public entrance. */
export function isPublicEntrance(req) {
  return req?.[PUBLIC_ENTRANCE] === true;
}

/**
 * The entrance's settings from the environment, or null when it is off. All
 * three are needed: a port to listen on, the address guests are given, and
 * the passphrase.
 */
export function publicGuestSettings(env = process.env) {
  const port = Number(env.CREDENTIAL_CONSOLE_PUBLIC_GUEST_PORT);
  const url = String(env.CREDENTIAL_CONSOLE_PUBLIC_GUEST_URL ?? '').trim().replace(/\/+$/, '');
  const passphrase = String(env.CREDENTIAL_CONSOLE_PUBLIC_GUEST_PASSPHRASE ?? '');
  if (!Number.isInteger(port) || port <= 0 || port > 65_535) return null;
  if (!/^https:\/\/[^/\s]+$/.test(url)) return null;
  if (!passphrase.trim()) return null;
  return { port, url, passphrase };
}

function digest(value) {
  return createHash('sha256').update(String(value), 'utf8').digest();
}

export function passphraseMatches(presented, expected) {
  if (typeof presented !== 'string' || typeof expected !== 'string' || !expected) return false;
  return timingSafeEqual(digest(presented), digest(expected));
}

/** The address of the client, as the reverse proxy in front reported it. */
function clientIp(req) {
  const forwarded = String(req.headers['x-forwarded-for'] ?? '').split(',').map((part) => part.trim()).filter(Boolean);
  return forwarded.at(-1) ?? req.socket?.remoteAddress ?? 'unknown';
}

/**
 * The settings a guest pastes into Claude Code and Codex, with the key filled
 * in or left as a placeholder. `passphrase` adds the public entrance's header;
 * `model` makes a third-party model the default everywhere Claude Code would
 * otherwise ask for a Claude one — for a key without a Claude account, the
 * only kind of turn it can run.
 */
export function guestClientSetup({
  claudeUrl = null,
  codexUrl = null,
  token = null,
  passphrase = null,
  model = null,
  codexProviderName = 'gateway',
}) {
  const key = token ?? '<KEY>';
  const quote = (value) => `'${String(value).replaceAll("'", "'\\''")}'`;
  const toml = (value) => JSON.stringify(String(value));
  const claudeModel = model
    ? ['ANTHROPIC_MODEL', 'ANTHROPIC_DEFAULT_OPUS_MODEL', 'ANTHROPIC_DEFAULT_SONNET_MODEL', 'ANTHROPIC_DEFAULT_HAIKU_MODEL', 'CLAUDE_CODE_SUBAGENT_MODEL']
      .map((name) => `export ${name}=${quote(model)}`)
    : [];
  return {
    claude: claudeUrl
      ? [
        `export ANTHROPIC_BASE_URL=${quote(claudeUrl)}`,
        `export ANTHROPIC_AUTH_TOKEN=${quote(key)}`,
        ...(passphrase ? [`export ANTHROPIC_CUSTOM_HEADERS=${quote(`${PUBLIC_GUEST_PASSPHRASE_HEADER_DISPLAY}: ${passphrase}`)}`] : []),
        ...claudeModel,
        'claude',
      ].join('\n')
      : null,
    codexConfig: codexUrl
      ? [
        ...(model ? [`model = ${toml(model)}`] : []),
        `model_provider = ${toml(codexProviderName)}`,
        '',
        `[model_providers.${codexProviderName}]`,
        `name = ${toml(codexProviderName)}`,
        `base_url = ${toml(codexUrl)}`,
        'wire_api = "responses"',
        'env_key = "CODEX_GATEWAY_TOKEN"',
        ...(passphrase ? [`http_headers = { ${toml(PUBLIC_GUEST_PASSPHRASE_HEADER_DISPLAY)} = ${toml(passphrase)} }`] : []),
      ].join('\n')
      : null,
    codexEnv: codexUrl ? `export CODEX_GATEWAY_TOKEN=${quote(key)}\ncodex` : null,
  };
}

/** The same settings for the public entrance. */
export function publicGuestSetup({ url, passphrase, token = null, providers = ['claude', 'codex'], model = null }) {
  return guestClientSetup({
    claudeUrl: providers.includes('claude') ? `${url}/claude` : null,
    codexUrl: providers.includes('codex') ? `${url}/codex-api` : null,
    token,
    passphrase,
    model,
    codexProviderName: 'tokenshare',
  });
}

const PAGE_STYLE = `
*{box-sizing:border-box}
body{font:15px/1.6 system-ui,-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei","Noto Sans CJK SC",sans-serif;margin:0;background:#f3f5ef;color:#16211d}
main{max-width:760px;margin:56px auto;padding:0 16px}
.brand{display:flex;align-items:center;gap:10px;margin:0 0 16px 4px;font-weight:750;letter-spacing:.01em}
.brand span{display:inline-grid;place-items:center;width:30px;height:30px;border-radius:9px;background:#1f6b4f;color:#fff;font-size:15px}
.card{background:#fffefa;border:1px solid #d9dfd7;border-radius:18px;padding:28px;box-shadow:0 10px 30px rgba(22,33,29,.06)}
h1{font-size:22px;line-height:1.3;margin:0 0 8px}h2{font-size:17px;margin:26px 0 6px}
.muted{color:#60706a}.error{color:#a33a31;background:#fbeceb;border-radius:10px;padding:8px 12px;margin:12px 0 0}
form{display:flex;flex-wrap:wrap;gap:10px;margin-top:18px}
input{flex:1 1 220px;min-width:0;font:inherit;padding:10px 12px;border:1px solid #c7d0c7;border-radius:10px;background:#fff}
input:focus{outline:none;border-color:#1f6b4f;box-shadow:0 0 0 3px rgba(31,107,79,.14)}
button{flex:0 0 auto;font:inherit;font-weight:700;padding:10px 20px;border:0;border-radius:10px;background:#1f6b4f;color:#fff;cursor:pointer}
button:hover{background:#124333}
pre{background:#132019;color:#e6efe9;padding:14px 16px;border-radius:12px;overflow:auto;font-size:13px;white-space:pre}
code{background:#eef2ec;padding:1px 6px;border-radius:5px}
p{margin:8px 0}.small{font-size:13px}ul{padding-left:20px}li{margin:6px 0}
h3{font-size:15px;margin:18px 0 6px}
details{margin:8px 0}summary{cursor:pointer;color:#1f6b4f;font-weight:650;font-size:13px}
.keycard{margin-top:14px;padding:16px;border:1px solid #d9dfd7;border-radius:14px;background:#f7f9f4}
.facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px}
.facts div{display:grid;gap:2px}.facts span{font-size:12px}.facts strong{font-size:17px;overflow-wrap:anywhere}
.ok{color:#1f6b4f}.bad{color:#a33a31}
.table{overflow-x:auto}table{width:100%;border-collapse:collapse;font-size:13px}
th,td{text-align:left;padding:7px 8px;border-bottom:1px solid #e3e8e1;vertical-align:top}th{font-size:12px;color:#60706a}
.num{text-align:right;white-space:nowrap}
td code{background:none;padding:0;overflow-wrap:anywhere}
.tag{font-size:11px;padding:1px 6px;border-radius:999px}.tag.off{background:#fbeceb;color:#a33a31}
@media (max-width:480px){main{margin:28px auto}.card{padding:22px 18px}button{flex:1 1 100%}}`;

function page(body) {
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>Token Share</title><style>${PAGE_STYLE}</style></head>
<body><main><div class="brand"><span>T</span>Token Share</div><div class="card">${body}</div></main></body></html>`;
}

function passphraseForm({ error = false } = {}) {
  return page(`<h1>访问口令 · Passphrase</h1>
<p class="muted">请输入访问口令。<br>Enter the passphrase to continue.</p>
${error ? '<p class="error" role="alert">口令不正确。 Wrong passphrase.</p>' : ''}
<form method="post" action="/" autocomplete="off">
<input type="password" name="passphrase" required autofocus aria-label="Passphrase">
<button type="submit">继续 · Continue</button>
</form>`);
}

const pre = (text) => `<pre>${escapeHtml(text)}</pre>`;
const money = (usd) => `$${Number(usd || 0).toFixed(Math.abs(usd) > 0 && Math.abs(usd) < 1 ? 4 : 2)}`;
const perM = (value) => (value === null || value === undefined ? '—' : `$${Number(value)}`);
const KIND_LABEL = Object.freeze({
  claude: 'Claude Code',
  codex: 'Codex',
  third_party: 'Claude Code / Codex',
});

/** The same commands for Windows PowerShell. */
function powershell(text) {
  return String(text).split('\n').map((line) => {
    const match = /^export ([A-Z_]+)='(.*)'$/.exec(line);
    return match ? `$env:${match[1]}='${match[2].replaceAll("'\\''", "''")}'` : line;
  }).join('\n');
}

/** A key's facts and models, as the page shows them after a lookup. */
function keyCard(info) {
  const rows = info.models.map((model) => `<tr>
<td><code>${escapeHtml(model.id)}</code>${model.kind === 'third_party' && !model.available ? ' <span class="tag off">暂不可用</span>' : ''}</td>
<td>${escapeHtml(KIND_LABEL[model.kind] ?? model.kind)}</td>
<td class="num">${perM(model.price?.input_usd_per_m)}</td>
<td class="num">${perM(model.price?.output_usd_per_m)}</td>
</tr>`).join('');
  return `<section class="keycard">
<div class="facts">
<div><span class="muted">Key</span><strong>${escapeHtml(info.name)}</strong></div>
<div><span class="muted">剩余额度 · Remaining</span><strong class="${info.status === 'active' ? 'ok' : 'bad'}">${money(info.remaining_usd)}</strong></div>
<div><span class="muted">总额度 · Allowance</span><strong>${money(info.allowance_usd)}</strong></div>
<div><span class="muted">已用 · Spent</span><strong>${money(info.spent_usd)}</strong></div>
</div>
${info.status === 'active' ? '' : '<p class="error">额度已用完，请联系发放 Key 的管理员充值。 The allowance is used up; ask the administrator for a top-up.</p>'}
<h3>可用模型 · Models</h3>
${rows ? `<div class="table"><table><thead><tr><th>模型 · Model</th><th>客户端 · Client</th><th class="num">输入 · Input</th><th class="num">输出 · Output</th></tr></thead><tbody>${rows}</tbody></table></div>
<p class="muted small">价格为美元 / 百万 token（官方 API 标价），花费从额度里按此估算扣除。 Prices are US dollars per million tokens, at list price; spend is deducted from the allowance at these rates.</p>` : '<p class="muted">这个 Key 当前没有可用模型。</p>'}
</section>`;
}

/**
 * The setup page behind the passphrase. With `info` (a key the guest looked
 * up) the settings carry that key and its default model; without, a
 * placeholder.
 */
function guide(settings, { info = null, token = null, keyError = false } = {}) {
  const relay = info ? info.models.filter((model) => model.kind === 'third_party').map((model) => model.id) : [];
  const usable = (provider) => !info || info.accounts[provider] || relay.length > 0;
  const defaultModel = (provider) => (info && !info.accounts[provider] ? relay[0] ?? null : null);
  const claudeSetup = publicGuestSetup({ ...settings, token, providers: usable('claude') ? ['claude'] : [], model: defaultModel('claude') });
  const codexSetup = publicGuestSetup({ ...settings, token, providers: usable('codex') ? ['codex'] : [], model: defaultModel('codex') });
  const shown = token ?? '<KEY>';
  const header = `${PUBLIC_GUEST_PASSPHRASE_HEADER_DISPLAY}: ${settings.passphrase}`;
  const curlInfo = `curl -s ${settings.url}/claude/key-info \\\n  -H 'Authorization: Bearer ${shown}' \\\n  -H '${header}'`;
  const curlMessage = `curl -s ${settings.url}/claude/v1/messages \\\n  -H 'Authorization: Bearer ${shown}' \\\n  -H '${header}' \\\n  -H 'anthropic-version: 2023-06-01' -H 'content-type: application/json' \\\n  -d '{"model":"${relay[0] ?? 'claude-sonnet-5-5'}","max_tokens":256,"messages":[{"role":"user","content":"hello"}]}'`;
  const exampleModel = relay[0] ?? (info?.models[0]?.id ?? 'claude-sonnet-5-5');
  return page(`<h1>使用说明 · How to use</h1>
<p>这里是 Token Share 的公网入口。你需要两样东西：<strong>管理员私发给你的访客 Key</strong>，和刚才输入的<strong>访问口令</strong>。每个请求都必须同时带上这两样，下面的配置已经把口令写好了。</p>
<p class="muted small">This is the public entrance. You need the guest key an administrator sent you and the passphrase you just entered; every request must carry both, and the settings below already include the passphrase.</p>

<h2>1. 查询我的 Key · Check your key</h2>
<p class="muted small">输入 Key 后可以看到剩余额度、可用模型和价格，下面的配置也会自动填好你的 Key。Key 只用于本次查询，不会被保存在浏览器里。</p>
<form method="post" action="/" autocomplete="off" class="lookup">
<input type="hidden" name="passphrase" value="${escapeHtml(settings.passphrase)}">
<input type="password" name="key" required placeholder="sk-ant-api03-…" aria-label="Guest key" spellcheck="false"${token ? ` value="${escapeHtml(token)}"` : ''}>
<button type="submit">查询 · Look up</button>
</form>
${keyError ? '<p class="error" role="alert">Key 无效、已吊销，或没有开放公网使用。 Unknown or revoked key, or not opened to public use.</p>' : ''}
${info ? keyCard(info) : ''}

<h2>2. 安装客户端 · Install a client</h2>
<p class="muted small">需要 Node.js 18 及以上。两者装一个即可。 Node.js 18+; either client is enough.</p>
${pre('npm install -g @anthropic-ai/claude-code   # Claude Code\nnpm install -g @openai/codex                # Codex')}

${claudeSetup.claude ? `<h2>3. 配置 Claude Code</h2>
<p class="muted small">macOS / Linux：在要启动 Claude Code 的终端里执行（想长期生效就把 <code>export</code> 几行写进 <code>~/.zshrc</code> 或 <code>~/.bashrc</code>）。 Run in the terminal that starts Claude Code.</p>
${pre(claudeSetup.claude)}
<details><summary>Windows PowerShell</summary>${pre(powershell(claudeSetup.claude))}</details>
<p class="muted small">如果 Claude Code 提示已登录其他账号（auth conflict），在 Claude Code 里输入 <code>/logout</code> 后重新打开。</p>` : ''}

${codexSetup.codexConfig ? `<h2>4. 配置 Codex</h2>
<p class="muted small">把下面内容写进 <code>~/.codex/config.toml</code>（Windows 是 <code>%USERPROFILE%\\.codex\\config.toml</code>）。开头的 <code>model_provider</code>${defaultModel('codex') ? ' / <code>model</code>' : ''} 必须放在文件里所有 <code>[section]</code> 之前。 Add to ~/.codex/config.toml; the first line(s) go above any [section].</p>
${pre(codexSetup.codexConfig)}
<p class="muted small">然后带着 Key 启动 Codex · Then start Codex with the key:</p>
${pre(codexSetup.codexEnv)}
<details><summary>Windows PowerShell</summary>${pre(powershell(codexSetup.codexEnv))}</details>` : ''}

<h2>5. 选择模型 · Choosing a model</h2>
<ul>
<li>Claude Code：在对话里输入 <code>/model ${escapeHtml(exampleModel)}</code>，或启动时 <code>claude --model ${escapeHtml(exampleModel)}</code>。</li>
<li>Codex：启动时 <code>codex -m 模型名</code>，或在 config.toml 开头写 <code>model = "模型名"</code>。</li>
<li>能用哪些模型以第 1 步查询结果为准；第三方模型（例如 DeepSeek）在两个客户端里都能用。 Use the models listed in step 1; third-party models work in both clients.</li>
</ul>

<h2>6. 用命令行查询额度和模型 · Query from the command line</h2>
<p class="muted small">返回 JSON：<code>remaining_usd</code> 剩余额度，<code>spent_usd</code> 已用，<code>models</code> 可用模型及价格（美元 / 百万 token）。</p>
${pre(curlInfo)}
<details><summary>直接调用 API 的例子 · Calling the API directly</summary>
<p class="muted small">接口与 Anthropic Messages API 相同，地址换成 <code>${escapeHtml(settings.url)}/claude</code>；OpenAI Responses 风格的接口在 <code>${escapeHtml(settings.url)}/codex-api</code>。</p>
${pre(curlMessage)}</details>

<h2>7. 常见问题 · Troubleshooting</h2>
<ul>
<li><strong>401</strong>：缺少口令或口令错误，或 Key 无效 / 已吊销 / 没有开放公网使用。检查请求头 <code>${escapeHtml(PUBLIC_GUEST_PASSPHRASE_HEADER_DISPLAY)}</code> 和 Key。</li>
<li><strong>403</strong>：额度已用完（联系管理员充值），或请求的模型不在这个 Key 上（换成第 1 步列出的模型）。</li>
<li><strong>429</strong>：短时间内口令或 Key 错太多次，等 10 分钟再试。</li>
<li>花费按官方 API 标价估算；额度用完时正在进行的请求仍会完成。 Spend is estimated at list price.</li>
</ul>`);
}

function readSmallForm(req) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      resolve(value);
    };
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_FORM_BYTES) {
        finish(null);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.once('end', () => finish(new URLSearchParams(Buffer.concat(chunks).toString('utf8'))));
    req.once('error', () => finish(null));
  });
}

/**
 * The request handler for the public listener. `dispatch(req, res)` is the
 * console's own handler; only requests that passed every check reach it.
 */
export function createPublicGuestHandler({ settings, dispatch, describeKey = () => null, log = () => {} }) {
  const failures = new Map();

  const tooManyFailures = (ip) => {
    const record = failures.get(ip);
    return Boolean(record && Date.now() - record.since <= PUBLIC_GUEST_FAILURE_LIMIT.windowMs
      && record.count >= PUBLIC_GUEST_FAILURE_LIMIT.max);
  };
  const countFailure = (ip) => {
    const now = Date.now();
    if (failures.size >= MAX_FAILURE_RECORDS) {
      for (const [key, record] of failures) {
        if (now - record.since > PUBLIC_GUEST_FAILURE_LIMIT.windowMs) failures.delete(key);
      }
      if (failures.size >= MAX_FAILURE_RECORDS) failures.clear();
    }
    const record = failures.get(ip);
    if (!record || now - record.since > PUBLIC_GUEST_FAILURE_LIMIT.windowMs) {
      failures.set(ip, { since: now, count: 1 });
    } else {
      record.count += 1;
    }
  };

  return async function publicGuestHandler(req, res) {
    // Identity headers mean something only from tailscale serve. Nothing here
    // reads them, but nothing downstream gets the chance either.
    for (const name of Object.keys(req.headers)) {
      if (name.startsWith('tailscale-')) delete req.headers[name];
    }
    req[PUBLIC_ENTRANCE] = true;

    let path;
    try {
      path = new URL(req.url, 'https://public-guest.invalid').pathname;
    } catch {
      sendText(res, 400, 'bad request\n');
      return;
    }
    const ip = clientIp(req);

    if (path === '/') {
      if (req.method === 'GET' || req.method === 'HEAD') {
        sendHtml(res, 200, passphraseForm(), { 'Cache-Control': 'no-store' });
        return;
      }
      if (req.method === 'POST') {
        if (tooManyFailures(ip)) {
          refuseAfterDraining(req, res, () => sendText(res, 429, 'too many attempts, try again later\n', 'text/plain; charset=utf-8', { 'Retry-After': '600' }), { limitBytes: MAX_FORM_BYTES });
          return;
        }
        const form = await readSmallForm(req);
        if (!form || !passphraseMatches(form.get('passphrase') ?? '', settings.passphrase)) {
          countFailure(ip);
          log('public_guest_passphrase_refused', { ip, route: 'page' });
          sendHtml(res, 401, passphraseForm({ error: true }), { 'Cache-Control': 'no-store' });
          return;
        }
        const token = String(form.get('key') ?? '').trim();
        if (!token) {
          sendHtml(res, 200, guide(settings), { 'Cache-Control': 'no-store' });
          return;
        }
        let info = null;
        try {
          info = token.length <= 256 ? describeKey(token) : null;
        } catch (error) {
          log('public_guest_key_lookup_failed', { code: error?.code ?? error?.name ?? 'unknown' });
        }
        if (!info) {
          countFailure(ip);
          log('public_guest_key_lookup_refused', { ip });
          sendHtml(res, 401, guide(settings, { keyError: true }), { 'Cache-Control': 'no-store' });
          return;
        }
        sendHtml(res, 200, guide(settings, { info, token }), { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
        return;
      }
      sendText(res, 405, 'method not allowed\n', 'text/plain; charset=utf-8', { Allow: 'GET, HEAD, POST' });
      return;
    }

    const route = PUBLIC_ROUTES.find((prefix) => path.startsWith(prefix));
    if (!route) {
      sendText(res, 404, 'not found\n');
      return;
    }
    const codex = route === '/codex-api/';
    // `x-should-retry: false`: Claude Code otherwise retries a 401 about ten
    // times over several minutes before showing why, and every retry counts
    // against the address's wrong-passphrase allowance.
    const refuse = (status, type, message, headers = {}) => refuseAfterDraining(req, res, () => sendJson(
      res,
      status,
      codex
        ? { error: { type, message } }
        : { type: 'error', error: { type, message } },
      { 'x-should-retry': 'false', ...headers },
    ), { limitBytes: 64 * 1024 * 1024 });

    if (tooManyFailures(ip)) {
      log('public_guest_rate_limited', { ip });
      refuse(429, 'rate_limit_error', 'too many wrong passphrases; try again later', { 'Retry-After': '600' });
      return;
    }
    const presented = req.headers[PUBLIC_GUEST_PASSPHRASE_HEADER];
    delete req.headers[PUBLIC_GUEST_PASSPHRASE_HEADER];
    if (!passphraseMatches(typeof presented === 'string' ? presented : '', settings.passphrase)) {
      countFailure(ip);
      log('public_guest_passphrase_refused', { ip, route: codex ? 'codex' : 'claude', present: typeof presented === 'string' });
      refuse(401, 'authentication_error', `missing or wrong access passphrase (header ${PUBLIC_GUEST_PASSPHRASE_HEADER_DISPLAY}). 缺少访问口令或口令错误。`);
      return;
    }
    await dispatch(req, res);
  };
}
