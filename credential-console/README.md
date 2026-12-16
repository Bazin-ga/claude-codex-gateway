# credential-console

Multi-account control plane for subscription-backed Codex and Claude Code access.

> **Telemetry and conversation notice:** every proxied Claude gateway request produces a persistent
> metadata row that is visible to every member who can reach the console. It includes routing, model,
> status, timing, byte-count, and four provider-reported token-count fields. Hook-enabled Claude profiles
> permanently store exact Claude user-submitted prompts and final visible assistant responses as paired rounds. Legacy
> P6 API fragments remain available only in diagnostics. Both are visible to everyone who can
> reach the console; in `open` mode that means anyone on the tailnet, with no identity and no reading
> audit. Member labels are self-entered and unverified, so metrics must not be used for accountability
> or billing. Hook events are device-asserted rather than human-authenticated; raw session and prompt IDs are
> replaced by HMACs. Hooks do not deny or terminate Claude, but a failed synchronous command hook may cause bounded
> delay; hook delivery never rotates or replaces a credential. Codex traffic is not covered.

It solves two related operational problems:

1. provider account owners should authorize an account once, not once per workspace or device;
2. members must not receive a reusable provider OAuth credential.

The console keeps Claude master credentials encrypted at rest, issues one-time enrollment
links, and gives every device an independently revocable token. Claude Code talks to a
restricted gateway that replaces the device token with the selected account's OAuth token.
The provider credential is never rendered after submission and never enters a member device.
The control plane remains tailnet-only while the authenticated Claude gateway can be published
on a separate public origin for devices that do not belong to the tailnet.

Existing `codex-credential` deployments can be imported read-only. The console then shows
their expiry and active-client count without reading the Codex refresh token. When dispenser
enrollment is configured, a tailnet member can also mint a per-device Codex token and download
a platform-specific agent installer without receiving the shared enrollment key.

A Codex account can also be authorized from the console itself, so the ChatGPT subscription
credential no longer has to be produced by a `codex login` on some other machine and carried
over by hand. Existing imported homes stay where they are. A deployment can opt
new accounts into isolated console-managed homes with
`CREDENTIAL_CONSOLE_CODEX_MANAGED_ROOT`, or retain the historical single-home
handoff with `CREDENTIAL_CONSOLE_CODEX_SEED_HOME` — see
[Codex account authorization](#codex-account-authorization).

## Status

V1 implements:

- administrator UI authenticated by Tailscale identity, or deliberately open;
- English-by-default UI with a persistent Chinese language switch;
- multiple Claude Code accounts, identified by operator-supplied alias and email label;
- a permanent, tailnet-only owner page for each Claude account that creates short-lived
  Anthropic PKCE authorization sessions and exchanges the returned code on the server;
- AES-256-GCM encryption of Claude OAuth tokens with a separate mode-600 master key;
- one-time, 30-minute device enrollment links;
- tailnet-member self-service issuance for Claude Code devices, with no console sign-in step;
- distinct, revocable device tokens;
- server-side account selection from the next request, with a CSRF-protected selector on each
  Claude credential and a device-token-authenticated, self-only machine control API;
- an optional opaque machine handle on a device record, and a dashboard that reads the device
  list as a machine inventory: one row per machine, its Claude and Codex credentials nested
  underneath, revoked ones collapsed, and rows without a handle flagged and one click from
  being filed under a machine — see [Machine inventory](#machine-inventory);
- a public-capable streaming Claude gateway limited to `/v1/messages`,
  `/v1/messages/count_tokens`, and `/v1/models`, with failed-authentication limiting and optional
  per-device request-rate and concurrency caps (both off by default);
- macOS/Linux and Windows profile instructions shown once at enrollment;
- read-only import and expiry/health display for one or more existing
  `codex-credential` homes;
- a first-screen credential-health summary that classifies safe public metadata
  without rendering access tokens, account identifiers, paths, or failure text;
- a permanent authorization page for each Codex account that runs the ChatGPT subscription
  PKCE flow on the server and either seeds a `codex-credential` home directly or shows the
  resulting `auth.json` once for the operator to copy;
- hourly, token-free-at-rest quota snapshots for Claude Code and Codex, showing the five-hour
  and weekly windows whenever the provider reports them;
- tailnet-member Codex self-enrollment with self-contained macOS, Linux, and Windows installers
  that use the public dispenser and do not fetch files from the private console;
- a public generic AI onboarding document plus a live private Markdown guide with safe deployment
  metadata, exact read-only version checks, and a copyable dashboard link;
- persistent per-request metrics in a separate SQLite database, with server-rendered charts and
  filters, plus permanent captured Claude API turns and HMAC-correlated conversation timelines.

V1 deliberately does **not**:

- display, download, or copy a provider OAuth token after it is stored;
- proxy Claude Desktop, Remote Control, or Claude.ai connectors;
- replace the existing `codex-credential` client-token registry or revocation CLI.

## Account-owner workflow

An administrator first creates a placeholder account with an alias and the account owner's
exact email address. The account receives a permanent, tailnet-only **Owner authorization**
page. That page itself does not expire, so it can be bookmarked or sent to the owner whenever
they are ready.

On the permanent page, the owner:

1. selects **Start fresh authorization**;
2. opens the generated Anthropic authorization link and signs in with the displayed email;
3. copies the returned `code#state` value into the same page within 15 minutes;
4. selects **Complete authorization**.

The server verifies the PKCE state, exchanges the code directly with Anthropic, rejects an
account whose returned email differs from the configured owner email, and stores only the
encrypted one-year token with `user:inference` and read-only `user:profile` scope. Starting
again supersedes every unfinished session for
that account. Neither the account owner nor an administrator handles the resulting provider
token.

The profile scope is used only to read the same five-hour and weekly quota data shown by the
provider CLI. An account whose stored credential lacks that scope keeps working for inference;
the console marks it as needing reauthorization, and its owner completes the permanent
authorization page once to enable quota reporting. Member device tokens and installers do not
change.

The console stores this encrypted:

```jsonc
{
  "credential": {
    "algorithm": "aes-256-gcm",
    "iv": "...",
    "tag": "...",
    "ciphertext": "..."
  }
}
```

It never stores the plaintext in `state.json`, the audit log, or an HTML response.

## Codex account authorization

A Codex account is registered in the dashboard like a Claude one — alias, and optionally the
subscription's email address — and receives its own permanent **Codex authorization** page.
`node cli.js import-codex` remains available for a home that is already seeded.

On that page an administrator:

1. selects **Start a fresh authorization**;
2. opens the generated OpenAI link and signs in with the ChatGPT account that holds the Codex
   subscription;
3. **lets the browser fail.** The Codex OAuth client is registered against
   `http://localhost:1455/auth/callback`, and nothing is listening there. "Unable to connect"
   is the successful outcome, not a fault: the authorization code is in the address bar;
4. pastes that whole address — or just the code — back into the page within 15 minutes and
   selects **Complete authorization**.

A pasted address carries the state, and the server verifies it against the digest it issued. A
bare code carries no state — it is accepted against the account's single live session, and its
binding to this console is PKCE alone. Either way the server exchanges the code directly with
OpenAI, and refuses a response with no refresh token (a credential the centre could never rotate)
or no `id_token` (no account id). If the account carries an email label, a different authorized
email is rejected. Starting again supersedes every unfinished session for that account, sessions
are single-use, and the PKCE verifier is encrypted at rest exactly as in the Claude flow. The
resulting credential is never written to `state.json`, an audit entry, or a log line.

A failed attempt — a truncated paste, a wrong ChatGPT account — leaves the session live and the
paste box on the page, so the same code can be submitted again. **Start a fresh authorization**
supersedes it and invalidates the code already in hand; press it only after the session expires
or the code is genuinely gone.

Where the credential goes depends on the account binding and deployment mode:

**`CREDENTIAL_CONSOLE_CODEX_MANAGED_ROOT=/var/lib/credential-console/codex-accounts` (recommended
for multi-account gateway use).** Every new account receives the stable home
`<root>/<account-id>`. The authorization flow pins that exact destination before OpenAI is opened,
the console seeds it atomically, and a six-hour in-process scheduler runs the existing refresh
centre once per managed home. Existing imported/bound accounts always keep their original home and
their existing timer; enabling this setting never moves or refreshes them. A bound home outside the
managed root stays read-only unless the legacy single-home writer setting explicitly names that exact
path. A newly authorized account therefore appears in the Codex gateway selector without creating a
bespoke service.

This mode intentionally keeps managed refresh tokens inside the console's existing mode-700 state
tree. A console compromise can reach every managed Codex refresh token, so use it only when the
console and those accounts are one trust domain. It does not alter Claude credentials or the legacy
Codex home.

**Both managed root and single seed home unset (default).** The console writes nothing. The
finished `auth.json` is rendered once, with copy and download buttons and the exact `seed.js`
command to run on the refresh centre. For a read-only imported account, that command names the
account's bound home rather than the historical default, and the direct-paste form is hidden because
the console has no write authority there. Leaving the page hides the credential permanently; there
is no second render. This keeps the console's relationship with every `codex-credential` home
read-only.

**Legacy `CREDENTIAL_CONSOLE_CODEX_SEED_HOME=/var/lib/codex-credential`.** On completion the console
writes the credential into that home itself, reusing the refresh centre's own `CredentialStore`
and `expiryOf` — the same atomic write, the same generation retention, the same `public/` publish
step, and the same operation lock that `seed.js` takes. If that lock is held, the write stops with
`is busy, so nothing was written` rather than racing a refresh that may already have spent the
single-use token. The credential is never displayed. One home holds one credential, so an
authorization that would seed a home another account already holds is refused before it starts.
When both settings exist, a bound account still uses its bound home, a new account uses the managed
root, and this single home remains only the compatibility fallback.

> **This contradicts the read-only import boundary described above and elsewhere in this
> README.** With the variable set, the console process needs write access to `secret/` in that
> home, so a console compromise reaches the Codex refresh token — which read-only import
> deliberately keeps out of reach. Set it only when the console and the refresh centre are the
> same trust domain, and prefer the copy/download path otherwise. It changes nothing about the
> dispenser or the client-token registry, which the console still never writes.

Either way the seed is a handover, not a backup. OpenAI rotates refresh tokens single-use, so
the centre's first rotation invalidates the credential produced here: a copied `auth.json` is
dead from that moment and must be deleted rather than archived, and re-seeding a running centre
from a stale file destroys the live credential.

## Member workflow

The default tailnet flow is fully self-service:

1. A member opens the console from a user-owned device in the tailnet.
2. Tailscale identifies the member; the console has no login of its own.
3. The member chooses an available Claude Code account and enters a device name.
4. The console issues and displays that device's macOS/Linux and Windows configurations once;
   both can be copied or downloaded.
5. The member runs the profile to start `claude`.

No administrator needs to create or deliver an enrollment link. The member receives only a
per-device console token, never the provider OAuth token.

In `open` mode the same zone renders for an anonymous visitor. There is no identity to show, so
the member types a label of their own instead; it only namespaces device names so that two people
enrolling `laptop` do not revoke each other. Nothing verifies it.

One-time links remain available for exceptional cases where an administrator needs to
prepare access for somebody else:

1. An administrator chooses a Claude account, enters the member label, and creates an
   enrollment link.
2. The member opens the link within 30 minutes, names the device, and redeems it once.
3. The result page shows a per-device profile once.
4. The member runs that profile to start `claude`.
5. The administrator can revoke that one device without rotating the provider credential or
   interrupting other members.

The macOS/Linux client stores the per-device token in a mode-600 file. Its launcher reads the
token only while starting Claude Code's explicit gateway mode. The generated profile is
equivalent to:

```bash
export ANTHROPIC_BASE_URL=https://<public-claude-gateway>/claude
export ANTHROPIC_DEFAULT_OPUS_MODEL=claude-opus-5
export CLAUDE_CODE_USE_GATEWAY=1
export CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1
unset ANTHROPIC_AUTH_TOKEN ANTHROPIC_API_KEY CLAUDE_CODE_OAUTH_TOKEN
export ANTHROPIC_AUTH_TOKEN="$(cat ~/.config/claude-codex-gateway/claude-<profile>.token)"
~/.local/bin/claude-gateway
```

The installer also creates a stable `claude-gateway-api-key-helper` alias for legacy managed
launchers. It does not register that helper in Claude settings because explicit gateway mode
uses `ANTHROPIC_AUTH_TOKEN`; registering both makes Claude Code warn about ambiguous auth.

The helper output and the launcher's `ANTHROPIC_AUTH_TOKEN` are the console's per-device token,
not an Anthropic token. `CLAUDE_CODE_USE_GATEWAY=1` prevents current Claude Code releases from
performing only the gateway health probe and then routing model requests to Anthropic directly.
Gateway mode also switches off Claude Code's WebSearch tool. A console started with
`CREDENTIAL_CONSOLE_CLAUDE_WEB_SEARCH_ENABLED=1` writes `unset CLAUDE_CODE_USE_GATEWAY` instead, so
WebSearch runs as the server tool it is, on the account's subscription, through this gateway.
Claude Code 2.1.296 was checked that way: every model request still went to `ANTHROPIC_BASE_URL`,
and its direct calls to api.anthropic.com (MCP registry listing, telemetry, the WebFetch domain
check that gateway mode makes too) carried no credential.
`ANTHROPIC_DEFAULT_OPUS_MODEL=claude-opus-5` keeps Claude Code's `opus` alias and default model on
Opus 5; Claude Code 2.1.223 otherwise resolves that alias to Opus 4.7 even though the same account
and gateway can successfully use the exact `claude-opus-5` model ID.
`CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1` prevents normal environment inheritance into Bash, hooks,
and MCP processes without forcing Linux devices to install `bubblewrap` and `socat`. This
lightweight mode is not an OS security boundary: a command running as the same local user can
still invoke the helper, inspect the Claude process, or read its mode-600 token file. The gateway
limits that exposure to one independently revocable device credential; managed workspaces can
add an OS/container sandbox separately.

For Codex, the member flow is similar:

1. Enter a device name; operating-system choice is deferred to the result page.
2. The console presents the low-privilege enrollment key to the dispenser on the server side.
3. The dispenser returns an independently revocable bearer token for that device.
4. The console renders macOS, Linux, and Windows self-contained installers together. The member
   chooses exactly one for the enrolled device, copies or downloads it, and runs it locally; it
   does not fetch code from the private console.
5. The installed client agent writes an isolated `CODEX_HOME` profile, selects it, installs
   `codex-gateway` / `codex-profile-<account>` launchers, and registers an unattended profile timer.
   The member's existing `~/.codex/auth.json` is not modified.

The shared enrollment key never appears in the browser or installer. The downloaded script
contains only the newly minted device token, dispenser endpoint, and TLS certificate pin. The
agent still requires the member machine to reach `chatgpt.com/backend-api/`; credentials do not
replace network egress.

Dispenser profile selection applies to the next newly started process, not an already-running
session. Every real Codex account must still have its own independent credential home,
refresh-center, dispenser endpoint and certificate; a second account must never be seeded into
the first account's home.

This console process still accepts only one global Codex dispenser/certificate/enrollment-key
configuration. The generated direct-credential profile is therefore for that one configured domain;
additional direct dispensers remain separate deployments. The `/codex-api` gateway path is different:
it renders every usable Codex account, issues an account-bound device token, and lets an administrator
or that device switch among allowed Codex accounts without changing the machine's launcher. The next
turn uses only the selected account; it never falls back across accounts.

## Routing Codex turns through the gateway

The client agent above pulls a credential and then talks to `chatgpt.com` itself, so those turns
are invisible here: no per-device accounting, no rate limiting, and no sign that a subscription
has been rejected until every machine fails at once. `/codex-api` is the alternative — the Codex
counterpart of the `/claude` mount, offered as a second form on the Codex card.

The result page prints configuration rather than an installer, because pointing the CLI at the
gateway is two settings in a file the user already has:

```toml
# ~/.codex/config.toml   (model_provider must precede every [table])
model_provider = "gateway"

[model_providers.gateway]
name = "gateway"
base_url = "https://<public-console>/codex-api"
wire_api = "responses"
env_key = "CODEX_GATEWAY_TOKEN"
```

with `CODEX_GATEWAY_TOKEN` set to the device token. Two details are easy to get wrong:

- **`env_key`, not `requires_openai_auth`.** The latter makes the CLI authenticate with the
  ChatGPT token in its own `auth.json`, which this gateway rejects by design — the device presents
  a device token and never holds the subscription credential. codex-cli 0.138.0 refuses to start
  with `Missing environment variable` when the named variable is unset, which is how the auth
  source was confirmed.
- **`model_provider`, not `chatgpt_base_url`.** The CLI sends plugin, analytics and apps traffic to
  the latter; none of that belongs on a shared subscription credential. Overriding only the
  provider routes inference plus the provider's model catalog. `/codex-api` proxies `POST
  /responses` and `GET /models`; a device token cannot reach plugins, analytics, apps, or the
  control plane.

The proxy reads the *published* credential — the same refresh-token-free file every enrolled
machine already pulls, and the one `usage.js` reads for quota. It holds exactly what a client
machine holds; `refresh_token` is not filtered on the way through, it is never read.

Two things learned only by running it against the real endpoint, both of which had silently
zeroed the metering:

- **It sends no `content-type`.** Attaching the usage parser only when that header names a known
  format — safe for Anthropic, which always sends one — wrote every row with null tokens. The
  parser now sniffs the opening bytes instead.
- **Usage arrives in the *last* event**, the mirror image of Anthropic's `message_start`. The byte
  and event caps inherited from that parser were therefore exactly inverted, and dropped the
  accounting for the longest and most expensive turns.

Token counts are translated on the way in. OpenAI reports `input_tokens` as the whole prompt with
`input_tokens_details` (`cached_tokens`, `cache_write_tokens`) as a breakdown of it, while these
columns follow Anthropic's meaning, where the cache figures sit outside `input_tokens`. Both are
subtracted, so `input + cache_read + cache_creation` remains the whole prompt counted exactly once;
`total_tokens` is checked as an invariant, so the day that stops holding shows up as a partial row
rather than a permanent silent undercount. A device's rate-limit budget is shared with the Claude
proxy rather than duplicated.

## Gemini (Google AI Pro / Ultra)

The third subscription provider. Gemini CLI stopped serving consumer plans in
June 2026, so the console signs an account in the way the Antigravity Hub does
and speaks to the same Cloud Code backend (`daily-cloudcode-pa.googleapis.com`,
`v1internal`). **Google's terms forbid using a consumer plan through a proxy,
and Google has suspended accounts for it (Feb 2026, Nov 2026). Sign in only an
account whose owner accepts that.**

Authorization is the Codex paste flow: register an alias (administrator or
member), open `/accounts/<id>/gemini-authorization`, sign in with Google, and
paste the `http://localhost:51121/oauth-callback?...` address the browser fails
to open. The console then reads the account email (checked against the label,
if one was given), finds or onboards the account's Cloud Code project, and
stores the refresh token and project id encrypted in `state.json`. Google
refresh tokens do not rotate, so there is no refresh centre: hour-long access
tokens are minted in memory on demand. The Antigravity OAuth client id and
secret are not in the repository (secret scanning refuses them); set
`CREDENTIAL_CONSOLE_GEMINI_OAUTH_CLIENT_ID` and
`CREDENTIAL_CONSOLE_GEMINI_OAUTH_CLIENT_SECRET` in the service environment.
Without them the authorization page reports that sign-in is not configured.

Devices speak the public Gemini API under `/gemini` with the device token as
the API key (`x-goog-api-key`, `?key=` or a bearer):

| Route | Upstream |
| --- | --- |
| `POST /gemini/v1beta/models/{m}:generateContent` | `v1internal:generateContent` |
| `POST /gemini/v1beta/models/{m}:streamGenerateContent?alt=sse` | `v1internal:streamGenerateContent` |
| `POST /gemini/v1beta/models/{m}:countTokens` | `v1internal:countTokens`, estimated if refused |
| `GET /gemini/v1beta/models[/{m}]` | `v1internal:fetchAvailableModels` |

Each request is wrapped in the Hub's envelope (`project`, `model`,
`requestType: agent`, `userAgent: antigravity`, the Hub's system instruction in
front of the client's) and each response or SSE event is unwrapped from
`{ response }`. The User-Agent carries the Hub version read from its updater
manifest every six hours (`CREDENTIAL_CONSOLE_ANTIGRAVITY_VERSION` pins it).
A model name the account does not list is sent to its newest Gemini model of
the same family (pro / flash / lite), so Gemini CLI's defaults and helper calls
work. Turns are metered (thinking counts as output); prompts are not archived.
Model block rules apply. A 403 "disabled ... terms of service" marks the
account unhealthy with that reason.

The account card shows remaining quota per model, read from the same
`fetchAvailableModels` call. Client setup is on the device page: Gemini CLI
needs `GOOGLE_GEMINI_BASE_URL` + `GEMINI_API_KEY` and
`{"security":{"auth":{"selectedType":"gemini-api-key"}}}` in
`~/.gemini/settings.json`; Paseo runs it as a custom ACP provider
(`"extends": "acp", "command": ["gemini", "--acp"]`). The gateway URL defaults to
`<public url>/gemini`; `CREDENTIAL_CONSOLE_GEMINI_GATEWAY_URL` overrides it.

### Guard rails (since 2026-12-02)

The first Antigravity account was suspended by Google on 2026-12-01 after
machine-shaped traffic: a probe hitting five models every half hour around the
clock, and a parallel sweep that ran its quota to zero and kept hitting it.
Every Gemini account now carries limits (`lib/gemini-guard.js`), editable on
its card under Account settings → Gemini guard rails:

| Setting | Default |
| --- | --- |
| Turns at once (more wait up to 30 s, then are refused) | 2 |
| Turns per minute | 12 |
| Turns per day (UTC) | 600 |
| Stop a model when its quota left is below | 20% |

After Google refuses a model for quota, that model is held on that account
until the reset Google announced. Every refusal is a local 429 with
`Retry-After`, an `x-gateway-limit` header naming the limit, and a message in
Chinese and English saying which limit and when to retry. `countTokens` is
always estimated locally and never sent upstream. Counters live in memory.

### Gemini inside a Claude Code session

**Turned off (2026-12-02).** Claude Code-shaped traffic is reported as what
Google flags most, so a `gemini-*` turn on the Claude route is answered with
a 403 explaining that and pointing to Gemini CLI / Paseo; count_tokens is
answered locally; nothing reaches Google or Anthropic. The bridge below stays
in the code behind `geminiClaudeCodeEnabled` (tests only).


A Claude Code session on the `/claude` route can switch to Gemini and back
with `/model`: `/model gemini-4-neon-high[1m]` (any `gemini-*` name; family names
such as `gemini-pro` resolve as above), then `/model` back to a Claude model.
The harness stays Claude Code's — tools, CLAUDE.md, hooks, history; only the
model answering changes. `lib/gemini-anthropic.js` takes such a turn off the
Claude route before it reaches an Anthropic account (ahead of the third-party
relay, on the same body head), translates the Messages request to Gemini,
sends it on a Gemini account through the same envelope as `/gemini`, and
translates the answer — streamed events included — back into Messages.

- Account: the device's first usable Gemini account (healthy before stored,
  then oldest; private accounts honour their machine list). None → 503.
- System prompt goes into the first user turn with "Claude Code" /
  "Anthropic" scrubbed (Cloud Code refuses some of it as systemInstruction).
- Tools: JSON Schema reduced to Gemini's subset; long MCP names aliased and
  mapped back; server tools (web search) are not declared.
- Thinking does not cross vendors: Claude thinking blocks are dropped; Gemini
  thoughts come back as thinking blocks. Gemini's function-call signatures are
  kept in memory by tool_use id so a tool loop on Gemini replays them.
- Context window: Claude Code assumes 200k for a model it does not know and
  compacts there. Gemini 4 and 3.8 Flash take 1,048,576 tokens, so switch with
  the 1M marker: `/model gemini-4-neon-high[1m]`. Claude Code then sizes the
  session at 1M (verified with 2.1.296: `contextWindow: 1000000`); the bridge
  strips the marker before Google sees the id.
- `count_tokens` for a Gemini model is estimated here. Claude Code still warns
  that the name is not in its model catalog; that is all.
- Switch between turns, not in the middle of a tool loop.

Not covered: guest keys and quota failover for Gemini accounts.

## AI onboarding and the private live guide

The repository's [`AI-ONBOARDING.md`](../AI-ONBOARDING.md) is the public, generic edition. It is
static documentation for a machine that has not joined the tailnet yet; it contains no deployment
address, account list, provider credential, device token, or control-plane command. It tells an AI
to join the approved tailnet first and then wait for a human to provide the private guide link.

After a member reaches the dashboard, the Administrator area shows a copyable link ending in
`/onboarding.md`. The **Copy guide link** button copies that exact link and **Open guide** fetches
the current Markdown. The route follows the same reachability/identity and session logic as the
console: Tailscale mode requires a tailnet identity, while an open-mode GET may create an anonymous
session. It returns Markdown/plain text, is not part of the public `/claude` gateway mount, and is
generated on every request from the current safe deployment metadata: configured console/gateway
addresses, account aliases, IDs and statuses, administrator mode, and client configuration version.
It never includes provider credentials, device tokens, token digests, audit history, or external
credential-home contents.

In `open` mode, reachability is the authorization boundary: anyone who can reach the console can
read this live guide and its endpoint/account metadata, as well as issue credentials and switch
active devices. Keep `open` behind the private overlay network. The member label remains
self-entered and unverified; it is not an actor identity. Tailscale mode still treats the guide as
tailnet-internal rather than public internet content.

Every generated Claude profile and Codex installer carries the server's client configuration
version. Compare stamps by exact equality. If the stamp is missing, stop and report that it is
absent; on a mismatch, stop and report both the installed and expected values. Never automatically
replace or downgrade the profile. After an operator explicitly approves it, generate a fresh
profile/installer; never repair a profile by copying a secret into it. An AI may execute a generated
secret-bearing installer locally only after the human explicitly authorizes that execution. It must
not print, upload, or paste the installer, its secret, or secret-bearing output back into the
conversation.

## Claude token accounting

The P5 token view extends the existing body-free request metrics for Claude gateway traffic only;
Codex clients connect directly to their provider and are outside this accounting boundary. It shows
four separate categories: input, cache-creation input, cache-read input, and output tokens. The
`count_tokens` and `/v1/models` helper endpoints are not consumption records.

The client-facing response remains the original encoded byte stream. One bounded observation tee
decodes identity, gzip, brotli, or deflate only on the metrics side; decoder/parser failure or a
global observation-budget limit disables token extraction for that response without changing its
status, headers, bytes, or backpressure. Streaming `message_delta.usage` values are cumulative, so
the last valid value replaces the earlier snapshot rather than being added to it. Non-streaming
JSON uses the same nullable four-field contract.

Each total is paired with a known-value count. A `0` means a measured known zero; `—` means the
total is unknown, never zero. Complete, partial, and unavailable usage-record counts are shown next
to the totals. If any usage record is partial or unavailable, the displayed token sum is explicitly
a lower bound and unknown values are not silently filled in. A complete record may still have
provider-null cache categories; those are labelled complete with category values unknown, not as a
transport/parser failure. The hourly table repeats the four token columns and coverage state. The
interactive chart layer uses a locally bundled, tree-shaken Apache ECharts 6.1 asset with a real UTC
time axis, stacked token composition, request/latency charts, account/model rankings, and device
ranking/trend views. Unknown values remain `null` gaps rather than becoming zero. The original
server-rendered SVGs and tables remain the no-JavaScript or load-failure fallback. If a
synthetic/lifetime aggregate exceeds JavaScript's exact-integer range,
the page reports that overflow instead of rounding it or failing the entire metrics query; the
per-request integer rows remain stored.

The metrics page remains body-free: request and response bodies are not rendered there. Reliable
Hook-backed rounds separately permanently store eligible Claude user-submitted prompts and final visible
assistant responses, while legacy P6 API fragments remain in the diagnostic archive exposed to every member who can reach the console; in `open` mode that means anyone on
the tailnet, with no identity and no reading audit. Self-entered member labels remain unverified and
must not be used for accountability or billing. Codex traffic is not covered by API-turn capture.

Chart data is fetched from the session-protected, same-origin `/metrics/chart-data` endpoint. Its
bounded columnar payload contains only aggregate counts, timestamps, and already-visible labels; it
never includes prompt/response text, provider credentials, device bearer tokens, or conversation
content. HTML and its immediate chart-data fetch share a one-minute LRU query cache whose freshness
starts after the query completes, bounded by both eight entries and 12 MiB. Identical concurrent
reads share one in-flight query. Production runs the aggregate set in a bounded, read-only worker
thread so a large SQLite scan cannot block Claude/Codex proxy sockets on the main event loop. Filter
SQL includes only the active fixed-column predicates (all values remain bound parameters), allowing
SQLite to use the time/dimension indexes instead of scanning the lifetime table. All metrics reads
are additionally bounded to 120 requests per minute per
tailnet identity (or globally in open mode). The ECharts bundle is content-hashed, SRI-pinned, served with an immutable cache policy, and
does not use a CDN. Rebuild and verify it with:

```bash
cd credential-console
npm ci
npm run build:metrics-assets
npm run check:metrics-assets
```

The generated asset and third-party Apache/BSD/0BSD notices are committed so production remains a
zero-runtime-npm-dependency deployment.

The first P5 start migrates `metrics.sqlite` from schema 1 to schema 2 in one transaction; old rows
remain readable with unknown token values. The first P6 start migrates schema 2 to schema 3, adding
permanent turn tables and full-text indexes. Schema 4 adds HMAC-correlated conversation sessions,
turn ordering, and prompt provenance in another transaction. Existing schema-3 turns remain
standalone with `legacy_unclassified` provenance; they are never guessed into sessions by time.
Older binaries deliberately refuse newer schemas. To roll code back, stop the console and restore
only the matching pre-upgrade `metrics.sqlite` from the checkpointed backup (removing its
`-wal`/`-shm` sidecars); do not replace `master.key`
or `state.json` merely to roll back metrics code or conversation UI.

## Reliable conversations and API fragment diagnostics

`/conversations` reads the additive schema-5 `conversation_rounds` archive. A hook-enabled Claude Code profile emits
`UserPromptSubmit.prompt` and `Stop.last_assistant_message`; the console pairs them with device-bound HMACs of
`session_id` and `prompt_id`. Tool-loop API requests do not become user turns. The list supports full-text search,
period/member/device/account/model/state filters and keyset pagination. Filter and
pagination forms use bounded read-only POST bodies so prompt text and labels do not enter URLs; a plain GET is only
the default landing page. A conversation detail renders paired rounds oldest first under an 8 MiB / 200-round bound,
and each round links to its complete stored detail. States are `pending`, `complete`, `failed`, or `unavailable`.
The event fields come from the official [Claude Code hooks reference](https://code.claude.com/docs/en/hooks):
`UserPromptSubmit.prompt` is the submitted prompt and `Stop.last_assistant_message` is the final response text.
Reliable prompt pairing requires Claude Code `2.1.196` or newer because that is when the official hook input
provides `prompt_id`; older clients may still run the hooks, but they cannot form reliable user rounds.

`/conversation-turns` preserves the old immutable per-request P6 archive as **API fragment diagnostics**. Those rows
may contain wrappers, reminders, or tool-loop intermediates and are not represented as human prompts or reconstructed
conversations. Existing schema-4 rows are not modified, deleted, or guessed together during the schema-5 migration.

Existing profiles can install the token-free updater from the dashboard. It merges four synchronous command hooks
(`UserPromptSubmit`, `Stop`, `StopFailure`, `SessionEnd`) into one named profile without replacing its settings or token.
The sender reads the existing mode-600 token file at event time, posts to the authenticated control endpoint, emits no
prompt/token output, refuses redirects, and silently exits zero on timeout or gateway failure. A hook failure does not
deny or terminate Claude, but the synchronous command hook may add bounded delay while it fails.

This is a deliberate disclosure, not an access-control boundary. In `open` mode, anyone on the
tailnet who can reach the console can read every reliable round and API fragment; there is no identity and no
reading audit. Member labels are self-entered and unverified and do not identify an actor. Treat the
captured-turn archive and its backups as permanent sensitive content.

Search validation is intentionally bounded for large archives: if a query is too short or has no
indexed terms, enter at least three consecutive Chinese characters, remove standalone punctuation,
or split the query into simpler terms. Other search failures use a fixed generic error message.

The Usage & metrics page also offers a capped cross-device comparison: a known-token device ranking
and a toggleable hourly input-side/output trend for up to eight devices. Input-side points require all
three input categories to be known; unknown values remain gaps. The comparison follows time, member,
account, and model filters but intentionally ignores the single-device selector.

## Machine inventory

A device row records one credential *issuance*, not a machine. It is identified by a
self-asserted member label plus a name somebody typed; revoking it only marks the row. Its
original `account_id` remains immutable, while additive policy fields select another allowed
account without issuing a new token. Older deployments had no policy fields, so moving a machine
to another account appended a second row and the flat list only ever grew.

The dashboard groups it by the opaque handle a machine's own agent reports
([`../codex-credential/client-agent/lib/machine-id.js`](../codex-credential/client-agent/lib/machine-id.js)).
Each machine is one row with every credential it holds underneath, from both paths:

- **Claude** credentials come from this console's own `state.json`.
- **Codex** machines never contact this console — they enrol against the dispenser and pull
  from it directly — so their rows are read out of that home's `clients/clients.json`,
  read-only, the same way an imported account's expiry is. A home the console cannot read
  costs its own machines from the list and nothing else; the page says so and still renders
  everything it knows. A home with no `clients/` yet is not a failure — it means nothing has
  enrolled — and produces no warning. The shipped systemd unit must keep `clients/` under
  `ReadOnlyPaths=`; see [DEPLOY.md](DEPLOY.md).

Codex credentials this console mints on a member's behalf ("Set up a Codex machine") carry a
handle the **console** generated for that issuance, not one the machine reported: the
generated installer runs `pull.js`, never `enroll.js`, so such a machine never reaches
`/enroll` and has nothing of its own to report. Without one, the dispenser fell back to its
pre-handle rule and revoked every credential sharing that row's name — and since the name is
`<device>-<sha256(member label)[0:10]>` over a self-asserted label, two people who both typed
`alex` and `shared` silently evicted each other. The cost of fixing it is stated where it
falls: a member who re-requests a config for the same device gets a new handle, so their
previous console-minted credential stays active rather than being revoked. Retire it with
`add-client.js --revoke` on the dispenser host. Rows minted before this carry no handle at all
and stay unattributed permanently; the note on the row says so.

Two things it deliberately does not do:

- **It never merges rows on a matching name or member label.** Both are typed by a person and
  neither is verified, so folding them together would put two people's laptops in one row and
  call it inventory. A row with no handle is its own entry, labelled as unattributed.
- **It does not describe a handle as identifying a person.** This deployment authenticates
  nobody and the member label beside it is self-asserted, which makes the handle the only
  identifier here that a user cannot trivially forge — and it still says nothing about who is
  using the machine. It is random bytes generated once, by the agent on that machine or by the
  console for that one issuance: not a hostname, a username, a MAC address, or a serial
  number.

Revoked credentials are the majority of rows over time, so they are collapsed rather than
dropped: each machine folds its own revoked credentials away, and a machine holding nothing
live folds into "machines with no active credential". Everything remains one click away.

Account status and credential status are two columns, in two vocabularies. A healthy account
holding a revoked credential is the normal end state of a retired laptop, and previously read
as a fault.

### Merging a legacy row

The Claude path has no client agent — the member's browser cannot report a handle — so every
Claude credential starts unattributed. An operator who knows that a given credential and a
given machine are the same box can file it there with one control, restricted to machines the
page is already showing.

`POST /devices/:id/machine` is CSRF-protected like revoke and delete, and is the narrowest
write in the store: it adds `machine_id` to one device row. No account is read or touched, no
credential is re-encrypted, and no other row moves. A row that already carries the requested
handle is already where it is being asked to go, so a repeated submission writes nothing and
records nothing; a row carrying a *different* handle is refused outright rather than
reassigned. There is no un-merge — revoke the credential instead.

## Server-side account switching

Every active Claude credential row has its own account selector. The CSRF-protected console action
adds the chosen registered Claude account to that exact device's allowlist and selects it; it never
changes the immutable original `account_id`, reissues the device token, re-encrypts a provider
credential, or touches another row sharing the same machine handle. The next request resolves the
new selection. A request already in flight keeps the account it resolved at its start.

Device rows written before this feature have neither `allowed_account_ids` nor
`selected_account_id` and continue to use their original account without being rewritten. Once
either policy field exists, malformed or inconsistent policy is surfaced as an error rather than
silently guessed. A selected account that is registered but not yet authorized remains selected;
the gateway then returns its existing account-login-required response.

The machine control API lives under the same token-authenticated `/claude` runtime mount:

```text
GET  /claude/control/v1/status
POST /claude/control/v1/account
     {"account_id":"<allowed-account-id>"}
GET  /claude/control/v1/quota
POST /claude/control/v1/conversation-hooks
     {"hook_event_name":"UserPromptSubmit|Stop|StopFailure|SessionEnd", ...}
```

It accepts the device's existing `Authorization: Bearer` or `X-Api-Key` token, checks revocation on
every call, derives the target device exclusively from that token, and never accepts a device ID in
the URL or body. The status response is a safe device/account summary without tokens, digests,
credentials or audit history. A machine may switch only among accounts already granted from the
console. `GET /claude/control/v1/quota` returns a versioned, secret-free projection of the cached
quota for the device's currently effective Claude account; it rejects query parameters and never
polls the provider during the request. Its response is an allow-listed projection:

```json
{
  "version": 1,
  "account_id": "<current-account-id>",
  "provider": "claude",
  "usage": {
    "status": "available",
    "fetched_at": "<ISO-8601 timestamp or null>",
    "windows": [
      { "kind": "five_hour", "remaining_percent": 80, "resets_at": "<ISO-8601 timestamp or null>" }
    ]
  }
}
```

`status` is `available`, `stale`, or `unavailable`; supported window kinds are `five_hour`,
`weekly`, and `fable_weekly`. If no snapshot is available, it returns `unavailable` with an empty
window list (unknown is not zero). A stale snapshot retains its last fetch timestamp and window
values. There is deliberately no machine-control enroll endpoint: a new machine still receives its
first device token through the existing console self-service page.

The hook endpoint uses the same device authentication and accepts only a fixed projection of official
Claude Code events. Transcript paths, cwd, tool payloads, error details, raw session/prompt IDs, and
bearer values are never persisted. The installed sender always exits zero on timeout, network, HTTP,
or validation failure, so a failed hook cannot deny or terminate Claude or invalidate a credential;
the synchronous command hook may nevertheless add bounded delay while that failure is handled.

## Guest keys

A guest key lets someone outside the team use Claude Code and Codex through the gateway up to a
dollar allowance, without being handed an ordinary device credential. The **Guest keys** tab
(administrators only in `password` mode) does three things:

1. **Opens accounts to guests.** Only Claude and Codex subscription accounts can be opened; an
   OpenAI API-key account, a Bedrock account and a third-party platform cannot. An account in the
   guest pool is otherwise unchanged: members keep using it unless it is also made private on the
   Overview tab. A private account in the pool admits guest keys in addition to its listed
   machines, so a private account with no machines listed serves guests only.
2. **Issues a key.** A key has a name, an allowance in US dollars, and one pool account per
   provider (leave a provider out and the key cannot use it; the dropdowns start on "not on this
   key"). The secret is shown together with the Claude Code and Codex settings to paste. It is
   looked up by digest and also kept sealed with the master key, so **View key** on the key's row
   shows the same page again (each look is audited); **New key** replaces the secret, keeping the
   allowance, spend and models. A key issued before secrets were kept can only be replaced. The
   same secret works on `/claude` and on `/codex-api`.
3. **Tops a key up or revokes it.** The allowance is a one-time total, not a monthly one: a top-up
   adds to it, nothing resets it. Revoking is permanent and takes effect on the next request.

Every answer is charged at the provider's public API list price for the tokens the gateway
counted — uncached input, cache writes (five-minute and one-hour apart), cache reads and output —
from `lib/claude-api-pricing.js` and `lib/openai-api-pricing.js`. The subscription behind the key
is not billed that way; the price list only turns usage into a number an allowance can be set in.
Once a key has spent its allowance, the next inference request is refused with `403
permission_error` before anything is sent upstream, and the message names the key and says to ask
for a top-up. Requests that are not inference (token counting, model listing) are neither charged
nor refused.

A guest key is a device like any other past that point: the console-wide model block rules, a
Claude account's owner reserve, the Codex credit guard and quota failover all apply, and failover
follows the home account's own backup chain — list only pool accounts there if guests must never
land on a team account. One thing differs: a guest token is accepted by the two subscription
gateways only; the direct `/relay/v1` route, Bedrock and the machine-control API answer `401`.

A guest can ask about their own key at `<base>/key-info` on either route (`/claude/key-info`,
`/codex-api/key-info`), with the key as `Authorization: Bearer` or `x-api-key`: the allowance,
spend and remaining dollars, and the models it can use with their list prices per million tokens
(`lib/guest-info.js`). The subscription models listed are `GUEST_DEFAULT_MODELS` there, or
`CREDENTIAL_CONSOLE_GUEST_CLAUDE_MODELS` / `CREDENTIAL_CONSOLE_GUEST_CODEX_MODELS`
(comma-separated), minus anything a block rule stops; they are a guide, not a gate. A member's
device token gets `404`, an unknown or revoked key `401`.

### Third-party models on a guest key

A key may also be given third-party models (the relay's chains, their other names and the
platform's allowed models), ticked in a dropdown when it is issued and editable on the key's row
later. A turn on `/claude` or `/codex-api` naming one of them — or another name of the same
chain — goes to the relay exactly as a member's would, after the same allowance check; a
third-party model not on the key is not relayed. A key may have third-party models and no
account at all: on a provider it has no account for it answers only to its models, and every
other request there is refused with `403 permission_error` listing them. Its Claude Code and
Codex settings then make the first model the default (`ANTHROPIC_MODEL` and the default
Opus/Sonnet/Haiku/subagent models; `model =` in `config.toml`).

A third-party turn is charged, into its own `relay` column, at the price of the source that
served it; a source priced at zero (an in-house server) or unpriced is charged at the dearest
priced source of the same chain, then the platform's list price for the model, then
`GUEST_RELAY_FALLBACK_PRICE` in `lib/guest-keys.js` (logged as `guest_key_charge_approximate`).

### The public entrance

With `CREDENTIAL_CONSOLE_PUBLIC_GUEST_PORT`, `CREDENTIAL_CONSOLE_PUBLIC_GUEST_URL` (an `https://`
origin) and `CREDENTIAL_CONSOLE_PUBLIC_GUEST_PASSPHRASE` all set, the console opens a second
listener on `127.0.0.1:<port>` for a TLS reverse proxy on a public address to forward to
(`lib/public-guest.js`). Only `/claude/…` and `/codex-api/…` pass, plus a page at `/` that asks for
the passphrase and then shows a full guide (install, Claude Code and Codex settings for
macOS/Linux and PowerShell, choosing a model, `key-info`, common errors) with a form that looks a
key up — its allowance and models, and the settings filled in with it; every other path is `404`.
A failed lookup counts as a wrong passphrase. Each request must
carry the passphrase in `X-Tokenshare-Passphrase` (removed before the request goes on), and its
token must be a guest key marked for public use — when issued, or later with the key's
**Allow public use** button. A member's device token is refused there even with the passphrase.
Thirty wrong passphrases from one address in ten minutes turn it away for the rest of the window;
the address is the last `X-Forwarded-For` entry, which the reverse proxy must set. Tailscale
identity headers are dropped on the way in. Public keys keep working on the tailnet.

Limits of this version:

- The check runs before a request and the charge after it, so requests already in flight when the
  allowance runs out still complete. A key can overshoot by what its concurrent requests cost.
- A Claude answer cut off before its final usage is charged for the input it reported plus an
  estimate of the output from the bytes that streamed. A Codex turn that ends without a
  `response.completed` event reports no usage and is not charged.
- Not priced: the Claude fast-mode premium, the `inference_geo` multiplier and per-search web-search
  fees. A model missing from a price table is charged at the dearest row in it and logged
  (`guest_key_charge_approximate`); the OpenAI table lists the GPT-6 models only.
- Spend is counted in memory at once and written to `state.json` within a second; a clean shutdown
  writes it first. A crash can lose up to that second of spend.
- A key has no list of its own for Claude or Codex models; only third-party models are per key.
- Guest conversations are captured and shown under Conversations like anyone else's.
- The allowance binds the key, not the person. Anyone who can open the console in a browser can
  issue themselves an ordinary, unbudgeted device from the self-service page, so a guest who can
  reach the console itself — rather than only the two gateway paths — is not held to the allowance.

## Security boundaries

- `master.key`, `state.json`, and the data directory are mode 600/700.
- Provider credentials use AES-256-GCM with account-specific authenticated data.
- There are three administrator-auth modes. In `tailscale` and `open` every visitor is an
  administrator and the console has no login of its own: no password, no sign-in page, and no
  `/login` or `/logout` route. `CREDENTIAL_CONSOLE_ADMIN_AUTH` defaults to `tailscale`, so an
  unconfigured deployment refuses a request that carries no tailnet identity rather than serving it.
- `password` mode keeps the tailnet identity requirement and adds roles. A visitor is a member:
  the self-service setup forms (shared accounts only), usage metrics without private accounts,
  the docs and the live guide. Everything else redirects to `/login`, where an administrator signs
  in with a username and password; the session token is replaced on sign-in and on `/logout`.
  Passwords are stored only as salted scrypt digests in `state.json`, five wrong passwords from
  one tailnet identity lock it out for 15 minutes, and deleting an administrator ends their
  sessions. Create the first one with the service stopped:
  `node cli.js admin add <username>` (the password is prompted, or read from stdin with
  `--password-stdin`); after that, administrators are managed on the Administration tab.
- Any mode can make an account **private** to a list of machines (the account card's access
  control). A device on another machine cannot be issued on it, switched or bulk-moved to it,
  failed over or back onto it, and the gateway refuses to forward for it (`403`). A private account
  may back up a shared one's devices only in the other direction: it can list shared backups, a
  shared account cannot list it. Making an account private moves the devices that lose it to an
  account the administrator picks, and takes it out of every shared account's failover chain. In
  `password` mode members do not see private accounts anywhere, including metrics and the guide;
  conversations are visible to administrators only.
- `open` administrator-auth mode has no authentication at all: no identity of any kind. Every
  client that can open the console is an administrator and can add accounts, issue device
  credentials, switch any active Claude device, and revoke them. Reaching the console is then the entire authorization boundary,
  so it belongs only on a private overlay network whose membership you already control. Every
  page states this, `/health` reports `admin_configured: false`, and account-switch audit entries in
  this mode record `anonymous`; the self-asserted member label is attribution, not an actor. It follows that the
  per-administrator binding on Claude and Codex authorization sessions is a no-op here: with no
  identity to bind to, every visitor is recorded as the same `administrator`, so any visitor can
  complete an authorization another visitor started. PKCE, the single live session, and the
  15-minute expiry are what remain.
- Session CSRF tokens are enforced in `open` mode exactly as in `tailscale` mode. They are
  unrelated to any login, and without them any web page a visitor opens could drive the console
  from their browser.
- Tailscale-mode administration trusts `Tailscale-User-Login` only from the loopback
  Tailscale Serve proxy; Serve removes spoofed identity headers before forwarding.
- Administrator sessions are in memory, expire after 12 hours, and use
  `HttpOnly; Secure; SameSite=Strict` cookies in production.
- State-changing administrator actions require a session-specific CSRF token.
- Enrollment codes are stored only as SHA-256 digests, expire after 30 minutes, and are
  single-use.
- Claude authorization verifiers are encrypted at rest, authorization states are stored only
  as SHA-256 digests, and unfinished sessions expire after 15 minutes or are superseded when a
  new session starts.
- A completed Claude authorization is accepted only when Anthropic reports the account email
  configured for that row.
- Codex authorization reuses that same mechanism — encrypted verifier, single-use, superseded,
  15-minute expiry — with one documented exception: a pasted address is checked against the
  digested state, a bare code is not and rests on PKCE plus the single live session. The
  resulting `auth.json` is either handed to the operator once or written into a
  `codex-credential` home; it never reaches `state.json`, an audit entry, or a log line, and no
  page can re-render it.
- Setting `CREDENTIAL_CONSOLE_CODEX_SEED_HOME` deliberately gives the console write access to
  that home's `secret/`, which read-only import otherwise denies it. Unset, the console never
  reads or writes the refresh token stored in a `codex-credential` home — it does still hold a
  newly authorized refresh token in memory for the length of one request and render it to the
  operator once.
- Setting `CREDENTIAL_CONSOLE_CODEX_MANAGED_ROOT` makes the console the owner and refresher of every
  Codex home below that root. Exact `<root>/<account-id>` matching prevents an imported or legacy home
  from being swept into the managed refresher.
- Device bearer tokens are stored only as SHA-256 digests and compared in constant time.
- Codex enrollment uses the dispenser's mint-only shared key on the server side. The key cannot
  read the current Codex credential, and each minted token is independently revocable.
- The gateway allowlists paths and strips the device authorization header before attaching
  the provider credential. `GET /claude/api/hello` is an unauthenticated health probe that
  returns a fixed response; every other path requires a valid device token.
- The public gateway rate-limits failed authentication by source IP and applies per-device
  request-rate and concurrency caps after authentication, when configured.
- Prompt and response bodies are streamed; eligible Claude API turns are permanently retained in the
  captured-turn archive and visible to every console-reachable member, while routing, model, status,
  timing, and byte-count metadata remains visible on `/metrics`. Codex traffic is outside capture.
- TTFB is measured when the upstream response headers arrive (the first HTTP response bytes).
  Request and response byte counts are raw body bytes observed by the gateway; an interrupted row
  therefore contains the partial count observed before the terminal event.
- Revocation is checked on every request.
- The server refuses a non-loopback bind without TLS. Production runs loopback-only behind
  Tailscale Serve.

The credential center is intentionally a high-value host. A root compromise of the center
can recover all active provider credentials. Keep OS access narrow, patch the host, and
retain an emergency service-stop and provider-token revocation procedure.

## Runtime configuration

| Variable | Default | Purpose |
|---|---|---|
| `CREDENTIAL_CONSOLE_HOME` | `/var/lib/credential-console` | State and encryption key |
| `CREDENTIAL_CONSOLE_BIND` | `127.0.0.1` | Listen address |
| `CREDENTIAL_CONSOLE_PORT` | `9443` | Listen port |
| `CREDENTIAL_CONSOLE_PUBLIC_URL` | `https://127.0.0.1:<port>` | Tailnet-only console and enrollment-link origin |
| `CREDENTIAL_CONSOLE_CLAUDE_GATEWAY_URL` | `<PUBLIC_URL>/claude` | Public Claude gateway URL embedded in device profiles |
| `CREDENTIAL_CONSOLE_ADMIN_AUTH` | `tailscale` | Administrator auth: `tailscale` (Tailscale user identity) or `open` (no authentication at all). The default fails closed; `open` must be chosen deliberately |
| `CREDENTIAL_CONSOLE_COOKIE_SECURE` | `1` | Set `0` only for loopback tests |
| `CREDENTIAL_CONSOLE_TLS_CERT` | — | Direct-TLS certificate path |
| `CREDENTIAL_CONSOLE_TLS_KEY` | — | Direct-TLS key path |
| `CREDENTIAL_CONSOLE_CODEX_ENDPOINT` | — | Codex dispenser URL used by the console and generated installers |
| `CREDENTIAL_CONSOLE_CODEX_CERT_PIN` | — | SHA-256 pin for the dispenser TLS certificate |
| `CREDENTIAL_CONSOLE_CODEX_ENROLLMENT_KEY_FILE` | — | Mode-640 file containing the dispenser's mint-only enrollment key |
| `CREDENTIAL_CONSOLE_CODEX_SEED_HOME` | — | `codex-credential` home a completed Codex authorization writes into. Unset means show the `auth.json` once instead; setting it makes the console a **writer** of that home |
| `CREDENTIAL_CONSOLE_CODEX_MANAGED_ROOT` | — | Root for isolated, automatically refreshed homes of newly authorized Codex gateway accounts. Existing imports outside the root remain read-only |
| `CREDENTIAL_CONSOLE_CODEX_MANAGED_REFRESH_INTERVAL_SECONDS` | `21600` | Interval for checking every console-managed Codex home; the refresh centre itself skips credentials that are not near expiry |
| `CREDENTIAL_CONSOLE_USAGE_REFRESH_INTERVAL_MS` | `3600000` | Existing quota refresh interval for all providers unless a Claude interval is configured; then it controls Codex only (minimum 60 seconds) |
| `CREDENTIAL_CONSOLE_CLAUDE_USAGE_REFRESH_INTERVAL_MS` | unset | Independent Claude quota refresh interval (minimum 60 seconds); unset preserves the existing shared refresh behavior |
| `CREDENTIAL_CONSOLE_DEVICE_CONCURRENCY_LIMIT` | — (no cap) | Optional ceiling on one device's in-flight gateway requests, counted across its Claude, Codex, and Bedrock routes together. Unset or `0` means unlimited; a device that exceeds a configured cap gets `429` with `Retry-After: 1` |
| `CREDENTIAL_CONSOLE_DEVICE_REQUEST_LIMIT_PER_MINUTE` | — (no cap) | Optional ceiling on how many gateway requests one device may start per minute, counted across its Claude, Codex, and Bedrock routes together. Unset or `0` means unlimited; a device that exceeds a configured budget gets `429` with `Retry-After: 60`. Failed-authentication limiting by source IP (30 per minute) is always on |

Quota polling calls the read-only provider endpoints used behind Claude Code and Codex status
surfaces; it does not submit a model turn. Normalized snapshots are stored in mode-600
`usage.json`, never with an OAuth or device token. A provider may omit a window (a Codex response
can contain a weekly window without a five-hour window); the UI reports that as not provided
rather than estimating it. Failed refreshes retain and mark the last successful snapshot as
stale. Set `CREDENTIAL_CONSOLE_CLAUDE_USAGE_REFRESH_INTERVAL_MS=60000` for one-minute Claude
sampling; the dashboard and device quota API can lag the provider by up to one polling interval,
plus the time taken by that provider request. The quota API itself only reads the in-memory
snapshot and performs no synchronous provider request.

The recommended deployment uses Tailscale Serve on port 443 for the tailnet-only control plane
and Tailscale Funnel on a different port for only the `/claude` gateway mount. The shipped
systemd unit keeps the Node service on `127.0.0.1:9080`, so the direct TLS variables are unset.
In `tailscale` administrator-auth mode,
every user-owned device allowed to reach the Serve endpoint receives administrator access. In
`open` mode every client that can reach the listener does, with no identity at all.
The dashboard's `/onboarding.md` guide is served only through that session-bearing control-plane
surface; it is not a Funnel route. It is safe to copy the link from the dashboard, but never move
it to the public gateway mount.
Funnel traffic has no Tailscale identity and can reach only the device-token-authenticated data
plane. Tagged devices do not receive Tailscale user identity headers and are refused by the
control plane.

## CLI

On a genuine first deployment, initialize the master key before starting the service:

```bash
export CREDENTIAL_CONSOLE_HOME=/var/lib/credential-console
node cli.js init-key
```

Use `init-key` only for an empty, genuine first deployment. If `master.key` is missing while the
home contains encrypted data, the command exits non-zero, writes nothing, and reports:
`credential home already contains data encrypted under a different key; a new key cannot decrypt
it; restore master.key from backup instead`. Restore the key from backup; never create a new key
for that home.

There is no administrator credential to bootstrap. The console identifies administrators from
Tailscale, or not at all — see [Runtime configuration](#runtime-configuration).

After stopping the service, checkpoint and integrity-check the request-metrics database before a
file-level backup:

```bash
export CREDENTIAL_CONSOLE_HOME=/var/lib/credential-console
node --no-warnings cli.js checkpoint-metrics
```

The command is a no-op when `metrics.sqlite` does not exist. It refuses a busy checkpoint or a
failed SQLite integrity check; do not copy only the main database file after either failure.

Import an existing Codex credential service:

```bash
sudo systemctl stop credential-console
node cli.js import-codex \
  --alias codex-shared-1 \
  --home /var/lib/codex-credential \
  --email owner@example.com
sudo systemctl start credential-console
```

The import stores only the external home path. At dashboard render time the service reads two
files out of that home, both read-only: `public/current.json` for the credential's expiry, and
`clients/clients.json` for the machine inventory — `token_sha256` is dropped at the read
boundary, so no bearer digest reaches a rendered page. It never writes either, and has no
access to `secret/` unless `CREDENTIAL_CONSOLE_CODEX_SEED_HOME` names that home. Homes below
`CREDENTIAL_CONSOLE_CODEX_MANAGED_ROOT` are instead owned and refreshed by the console — see
[Codex account authorization](#codex-account-authorization).

### Credential health and alert semantics

The dashboard reads `public/current.json` and (when present) `public/health.json` as untrusted,
read-only metadata. A Codex current snapshot is valid only when it contains nonempty
`access_token` and `account_id` fields plus a parseable `expires_at`; the token and account id are
used only for validation and never leave the server. A missing/unreadable current file is shown as
unavailable, malformed metadata as invalid, and an expired timestamp as expired. The current
snapshot is authoritative for expiry even when a health snapshot is older.

Health snapshots must use version `1`. Optional timestamps, cycle outcomes, failure classes,
quarantine state, and access booleans are sanitized into a fixed vocabulary. Missing, malformed,
or stale health is a safe observability warning; refresh failures, quarantine, persistence or
publish failures, unreadable state, and an active cycle stuck beyond 15 minutes are critical.
Snapshot staleness is `expected_interval_seconds × 2.5`, clamped to 15 minutes–7 days, with a
36-hour fallback. Codex expiry warns at 3 days and is critical at 24 hours or once expired;
Claude warns at 7 days and is critical at 24 hours or once expired. Accounts awaiting login or
authorization remain neutral. The first-screen summary shows at most three critical/warning
items; the account table includes relative expiry, last successful credential check, and last
rotation using safe timestamps only.

List public account metadata:

```bash
node cli.js list
```

The server holds the credential home's single-writer lock for its lifetime. `init-key` and
`import-codex` fail fast while the service is running; `list` is read-only and unlocked.

## Deployment

See [`DEPLOY.md`](DEPLOY.md). The recommended deployment keeps the UI and enrollment pages in
the tailnet, publishes only the Claude gateway through Funnel, and uses the pinned public Codex
dispenser on TCP 8443. Follow its backup, restore verification, restore, and rollback procedure
for the credential home; losing `master.key` makes every stored Claude OAuth credential
unrecoverable.

## Tests

```bash
npm test
```

The suite proves that:

- provider tokens do not appear in `state.json` or dashboard HTML;
- credentials decrypt after restart;
- enrollment is single-use;
- Claude authorization state is single-use, its PKCE verifier is encrypted at rest, and an
  account-email mismatch cannot replace the stored credential;
- the administrator mode defaults to `tailscale` when `CREDENTIAL_CONSOLE_ADMIN_AUTH` is unset,
  and an unidentified visitor is then refused;
- neither surviving mode serves `/login` or `/logout`, and no page offers a sign-out;
- a Tailscale identity can self-issue a device credential without an enrollment link;
- a Tailscale identity can self-enroll a Codex device once and choose any platform installer;
- device tokens are independently revocable;
- a `state.json` written before machine handles existed still opens, still decrypts its stored
  credential under the same key and authenticated data, and is not rewritten by opening it;
- the dashboard groups credentials into machines and reads Codex machines out of a dispenser
  home, rows without a handle stay separate and labelled, and a home it cannot read degrades
  the list instead of failing the page;
- merging a legacy row adds one field and is idempotent, CSRF-protected, refused for an
  unknown machine, and refused outright for a row already attributed elsewhere;
- a revoked credential does not change how its account renders;
- CSRF bypasses are rejected;
- unsupported gateway paths are rejected;
- repeated public gateway authentication failures are rate-limited;
- the gateway sends the provider token upstream, not the member's device token.
