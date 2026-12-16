/**
 * The public guest entrance: guest keys used from the open internet, outside
 * the tailnet.
 *
 * The console itself is only ever reached through `tailscale serve`, so
 * reachability is most of its access control. This entrance is a second
 * listener, still on loopback, that a TLS reverse proxy on the public address
 * forwards to. It is deliberately narrow:
 *
 *   - only the two subscription routes (`/claude/…`, `/codex-api/…`) pass, and
 *     a page at `/` that explains the setup; no console page, no login, no
 *     machine control, no third-party models, no Bedrock;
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

function guide(settings) {
  const setup = publicGuestSetup(settings);
  const pre = (text) => `<pre>${escapeHtml(text)}</pre>`;
  return page(`<h1>使用说明 · How to connect</h1>
<p class="muted">把 <code>&lt;KEY&gt;</code> 换成发给你的访客 Key。每个请求都要同时带上 Key 和访问口令（下面的配置已经包含口令）。<br>
Replace <code>&lt;KEY&gt;</code> with the guest key you were given. Every request needs both the key and the passphrase; the settings below include the passphrase.</p>
<h2>Claude Code</h2>
<p class="muted">在启动 Claude Code 的 shell 里执行 · Run in the shell that starts Claude Code:</p>
${pre(setup.claude)}
<h2>Codex</h2>
<p class="muted">写入 <code>~/.codex/config.toml</code>（第一行放在所有 [section] 之前）· Add to <code>~/.codex/config.toml</code>, first line above any [section]:</p>
${pre(setup.codexConfig)}
<p class="muted">然后 · Then:</p>
${pre(setup.codexEnv)}`);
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
export function createPublicGuestHandler({ settings, dispatch, log = () => {} }) {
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
        sendHtml(res, 200, guide(settings), { 'Cache-Control': 'no-store' });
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
