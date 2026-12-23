# Remote MCP endpoint: setup for Kiro, Cursor and Gemini CLI

The app exposes a remote MCP server over Streamable HTTP at `/api/mcp`. It speaks
protocol 2026-07-28 and also accepts the legacy `initialize` handshake
(2024-11-05 to 2025-11-25), so current and older clients both connect. Requests
authenticate with a personal access token sent as `Authorization: Bearer <token>`.
OAuth is not supported yet.

## 1. Get a token

Every account (admin, teacher and student) can hold tokens. A token acts as you,
with your role and subject access. The role decides which tools you get (section
6), not whether you can have a token.

**Your default token.** The first time you open **MCP tokens** in the header
(`/account/access-tokens`), the page creates your default token (named `預設權杖`,
valid for 90 days) and shows it once in the banner at the top. Copy it then: the
server stores only its SHA-256 hash and cannot show it again. It is never
re-issued, not even after you revoke it or it expires. If you lost it, revoke it
on the same page and create a new token. Accounts created by scripts
(`create-user`, `seed:users`, imports) get their default token the same way, on
the owner's first visit; the scripts never print tokens.

**More tokens.** You can hold several tokens, for example one per client or
machine:

1. On `/account/access-tokens`, enter a name (for example "Kiro on my laptop"),
   pick an expiry (7, 30, 90 or 365 days; default 90) and click **Create**.
2. Copy the token. It is shown only once.

**Store it** in an OS environment variable named `CHAT_EL_MCP_TOKEN`. Never put it
in a committed or workspace config file.

- Windows (PowerShell, user scope): `[Environment]::SetEnvironmentVariable("CHAT_EL_MCP_TOKEN", "<token>", "User")`
- macOS / Linux: add `export CHAT_EL_MCP_TOKEN=<token>` to `~/.zshrc` or `~/.bashrc`

Restart the client afterwards so it sees the variable.

**Limits.** Active tokens (not revoked, not expired) per account: admin 10,
teacher 10, student 5, counting the default token and tokens an admin created
for you. An admin can set a different limit for one account (0 to 50). At the
limit, creating a token fails with 409 and the default token is not created;
revoke one first. Revoking a token takes effect on the next request.

**Tokens created by an admin.** An admin can create a token for your account and
pass it to you. It appears in your list with "created by" showing the admin, and
you can revoke it like any other token.

## 2. Endpoint

```
https://<host>{basePath}/api/mcp
```

`{basePath}` is the app's `NEXT_PUBLIC_BASE_PATH` (for example `/aitools`), or
empty. HTTPS is required in production. For local development use
`http://localhost:3000/api/mcp`. The token page shows the exact URL for the
server you are on.

## 3. Kiro

User-level config `~/.kiro/settings/mcp.json` (not the workspace
`.kiro/settings/mcp.json`, which may be committed):

```json
{
  "mcpServers": {
    "chat-el": {
      "url": "https://<host>/api/mcp",
      "headers": { "Authorization": "Bearer ${CHAT_EL_MCP_TOKEN}" }
    }
  }
}
```

Kiro expands `${VAR}` from the environment. Header-based remote servers also work
on Kiro Web and Mobile.

## 4. Cursor

`~/.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "chat-el": {
      "url": "https://<host>/api/mcp",
      "headers": { "Authorization": "Bearer ${env:CHAT_EL_MCP_TOKEN}" }
    }
  }
}
```

Cursor uses the `${env:NAME}` form.

## 5. Gemini CLI

`~/.gemini/settings.json`. Use `httpUrl`; in Gemini CLI `url` means the old SSE
transport.

```json
{
  "mcpServers": {
    "chat-el": {
      "httpUrl": "https://<host>/api/mcp",
      "headers": { "Authorization": "Bearer $CHAT_EL_MCP_TOKEN" }
    }
  }
}
```

Or from the command line:

```sh
gemini mcp add --transport http --header "Authorization: Bearer $CHAT_EL_MCP_TOKEN" chat-el https://<host>/api/mcp
```

Gemini CLI expands `$VAR` and `${VAR}` in `settings.json` string values.

## 6. Tools

`tools/list` shows only the tools your account's role can use (the "Listed for"
column). Calling a tool that is not listed for your role fails with JSON-RPC
error `-32003` "Tool not available for your account (role: …)". Within those
tools the server still checks every call ("Who can use it").

| Tool | Listed for | Who can use it | What it does |
|---|---|---|---|
| `upload_html_diagram` | teacher | Teachers, when the school has `math:ai-diagram` open | Saves an HTML page as a 圖解 (AI diagram), private until shared from the web UI |
| `upload_html_material` | admin | Admins | Adds an HTML file to the learning-material pool |
| `list_html_app_subjects` | admin, teacher, student | Everyone | Lists every subject with whether you can view and create HTML apps (老師自訂工具) there |
| `list_html_apps` | admin, teacher, student | Everyone (students see apps shared with their class or assigned to them) | Lists the apps you can see in one subject or `all`, each with `permissions` and `source` (`own`, `admin`, `assigned`, `shared`) |
| `get_html_app` | admin, teacher, student | Anyone who can see the app | Returns one app with its HTML, `permissions` and `source` |
| `create_html_app` | admin, teacher | Admins; teachers where the subject's 老師自訂工具 topic is open | Creates an app in a subject from your HTML (`html`, or `filePath` on the stdio server); private until shared |
| `generate_html_app` | admin, teacher | Same as `create_html_app` | Generates an app with AI from a `prompt`; `save: true` stores it as a new app, or replaces the HTML of `toolId` |
| `update_html_app` | admin, teacher | Admins and the app's creator | Changes title, `sub`, `group`, `icon`, `iconBg` or the HTML |
| `delete_html_app` | admin, teacher | Admins and the app's creator | Deletes an app |
| `get_html_app_sharing` | admin, teacher | Admins and the app's creator | Shows the creator's classes, whether pupils and colleagues can see the app, `sharePaused`, `shareStartsAt`, `shareEndsAt`, `speechEnabled`, `customLoggingEnabled`, `shareState`, `policyRestricted` and the school's `sharePolicy` |
| `share_html_app` | admin, teacher | Admins and the app's creator | Shares with pupils in chosen classes (`sharedWithStudents`, `classIds`) and/or colleagues (`sharedWithColleagues`) at the creator's school; also `paused`, `startsAt` / `endsAt` (ISO 8601 with `Z` or an offset, `null` clears) and `speechEnabled` / `customLoggingEnabled`. Only the fields given change; give at least one |
| `get_html_app_assignments` | admin | Admins | Shows the users, classes and schools the app is assigned to, with warnings |
| `assign_html_app` | admin | Admins | Replaces the assignment list (`[{ kind: user\|class\|school, id, roles? }]`; an empty list removes all) |

In short: students get the three read tools, teachers add creating, editing and
sharing apps plus `upload_html_diagram`, and admins get everything except
`upload_html_diagram`. The role is read from the database on every request, so a
role change applies at once.

Access to the app tools is decided by the server for each account, with the same
rules as the web UI: admins can use every app, creators manage their own, and a
teacher needs the subject granted and its 老師自訂工具 topic opened by the school.
The tool layer only checks argument shapes. A refused call comes back as a tool
error ending in the HTTP status and code, for example `(HTTP 403, topic_closed)`.

Typical flow:

1. `list_html_app_subjects` to see where you can create apps.
2. `create_html_app` with your HTML, or `generate_html_app` with `save: true`.
3. `share_html_app` (teachers: your classes and colleagues) or `assign_html_app`
   (admins: any user, class or school). Sharing is how an app is deployed to
   pupils: they open it under 老師自訂工具 in that subject.

**Share states.** `get_html_app_sharing` and `share_html_app` return `shareState`,
one of `private` (no effective audience: no classes and no colleagues after the
school policy), `paused` (`paused: true`; the classes are kept), `scheduled`
(`startsAt` is in the future), `expired` (`endsAt` has passed) and `active`, in
that order of precedence. The start time is inclusive and the end time
exclusive. Pause and the window affect only the creator's sharing; admin
assignments are never paused. The creator's school can limit sharing
(`sharePolicy`: `studentShareScope` `school_classes` / `own_classes` /
`disabled`, `allowColleagueShare`, `allowCustomLogging`); turning on an option
the school does not allow fails with `(HTTP 403, policy_restricted)`, and
`policyRestricted: true` means part of the stored sharing is not in effect.
`speechEnabled: false` turns speech off for pupils and colleagues; the creator
and admins can still test it.

### Speech in apps

Apps created with `create_html_app` or generated with `generate_html_app` can use
`window.ChatElSpeech` when they run in the chat-el workspace. The workspace injects
it; do not add a script tag for it.

| Method | What it does |
| --- | --- |
| `isAvailable()` | Resolves `true` when speech is configured on the server. Call it first and hide speech buttons when it is `false`. |
| `speak({ text, locale, voice?, rate? })` | Reads text aloud (max 1,000 characters). `rate` is `slow`, `normal` or `fast`. |
| `stop()` | Stops the current read-aloud. |
| `recognize({ locale, maxSeconds? })` | Shows a recording panel; resolves `{ text, durationSeconds, noMatch? }`. |
| `assess({ referenceText, locale: "en-US", maxSeconds? })` | English pronunciation scores: accuracy, fluency, completeness, overall, and per-word results. |

Locales are `en-US`, `zh-HK` and `zh-CN`; `assess` supports `en-US` only.
Recordings are 1 to 30 seconds (default 15). Errors reject with `{ code, message }`.
The pupil presses Record in the workspace's own panel, so an app cannot record
silently. The Azure Speech key stays on the server, and MCP tokens cannot call the
speech routes: speech runs only inside the signed-in workspace. Recording needs
HTTPS. Example `generate_html_app` prompt (subject `english`): "An English
read-aloud app with 5 sentences that plays each one and scores my pronunciation."

### Logging in apps

Apps can also use `window.ChatElLog` in the chat-el workspace to record events
for their teacher, such as scores or completed steps. The workspace injects it;
do not add a script tag for it.

| Method | What it does |
| --- | --- |
| `isAvailable()` | Resolves `true` only for a saved app with custom logging on (and allowed by the school). |
| `log(event, data?, level?)` | Records one event; `level` is `info` (default), `warn` or `error`. |
| `info(event, data?)`, `warn(event, data?)`, `error(event, data?)` | Shorthands for `log` with that level. |

Every call returns a Promise that resolves `{ ok: true }` or `{ ok: false, code }`
and never rejects, so logging cannot break an app. `code` is one of
`logging_unavailable`, `draft`, `validation`, `too_large`, `rate_limited`,
`failed` or `timeout`. `event` uses letters, digits and `_ . : -` (start with a
letter or digit, at most 64 characters). `data` must be plain JSON, at most 4 KB
and 5 levels deep. Drafts (unsaved apps) only print to the browser console.
Each account can write 60 events a minute. The creator and admins read the log
on `/teacher/apps/<id>/logs` or `/admin/custom-tools/<id>/logs`, next to the API
log of the app's speech calls and sharing changes; records expire after 90 days.
Log only what the teacher needs, never passwords, personal details or transcripts.
MCP tokens cannot read or write app logs.

The remote tools take the page content in the `html` argument. They do not accept
`filePath` (`upload_html_*`, `create_html_app`, `update_html_app`), because the
server cannot read files on your machine; ask the agent to read the file and pass
its contents. For local files without copying content, use the stdio server
(section 9).

## 7. Troubleshooting

| Response | Cause and fix |
|---|---|
| 401 | Token missing, wrong, expired or revoked, or the env var is not visible to the client process. Check the token on `/account/access-tokens`, then restart the client so it re-reads the environment. |
| 403 "Forbidden origin" | The request carried an `Origin` header not in `MCP_ALLOWED_ORIGINS`. Desktop clients normally send none; if yours does, ask the operator to add that origin. |
| 403 "HTTPS is required" | The request reached the production app over plain HTTP. Use the HTTPS URL. On the HTTP-only aifite deployment the operator can set `MCP_ALLOW_HTTP=1` as a stopgap; the token then travels unencrypted. |
| 403 (other message) | Your account has no school, or its school is disabled. Ask an admin. |
| JSON-RPC error `-32003` "Tool not available for your account (role: student): create_html_app" | The tool is not in your role's set (section 6). It is refused before anything runs. Use an account with the right role. |
| Tool error `(HTTP 403, topic_closed)` | The subject is not granted to your account, or your school has not opened 老師自訂工具 for it. Ask the school admin to open the topic. |
| Tool error `(HTTP 403, forbidden)` | You can see the app but not do this to it (for example a teacher calling `assign_html_app`, or editing someone else's app). |
| Tool error `(HTTP 404, not_found)` | The app does not exist or is not visible to this account (not yours, not shared with you, not assigned to you). |
| 413 | The request body exceeds the 32 MiB cap. Shrink the HTML (for example, link large images instead of inlining them). |
| 409 "已達 N 個有效權杖上限，請先撤銷舊的" (creating a token) | The account is at its active-token limit (section 1). Revoke a token you no longer use, or ask an admin to raise the account's limit. The token page shows "已達有效權杖上限，未能建立預設權杖" when the default token could not be created for the same reason. |

## Admin token management

Admins manage tokens for every account through JSON APIs. They use the session
cookie only and never accept a token. The token dashboard is built on these
APIs. Every token row records who created it (`createdBy`) and who revoked it
(`revokedBy`), plus when it was last used (`lastUsedAt`).

| Endpoint | What it does |
|---|---|
| `GET /api/admin/access-tokens?userId&role&status&origin&q&page&pageSize` | Tokens across all accounts, newest first, with the owner; filter by owner, owner role, status (`active`, `expired`, `revoked`, `all`), origin (`user`, `default`, `admin`) or `q` (the owner's username, display name or EdCity login id) |
| `DELETE /api/admin/access-tokens/{id}` | Revoke any account's token (takes effect on its next request) |
| `GET /api/admin/users/{id}/access-tokens` | One account: its user summary, limit and tokens |
| `POST /api/admin/users/{id}/access-tokens` | Create a token for the account (`{ name, expiresInDays? }`). The plaintext is returned to the admin once; pass it to the owner over a channel you trust. The row records `origin: "admin"` and the admin as `createdBy`. |
| `PATCH /api/admin/users/{id}/access-tokens` | Set the account's active-token limit (`{ limit: 0–50 }`), or `{ limit: null }` for the role default. Lowering it never revokes tokens. |

Each account manages its own tokens with `GET`/`POST /api/access-tokens`,
`DELETE /api/access-tokens/{id}` and `POST /api/access-tokens/default` (the
default-token claim). The server logs admin creates and revokes of other
accounts' tokens with ids only. Plaintext tokens, hashes and request bodies are
never logged. The full request and response contract, with every status and
error code, is in `.agents/tasks/token-dashboard/api-contract.md`.

The admin dashboard at `/admin/access-tokens` is built on these APIs plus
`GET /api/admin/access-tokens/counts?userIds=<id>,…` (1–200 ids), which returns
each account's active and total token counts and its effective limit.

## 8. Operator environment variables

| Variable | Default | Meaning |
|---|---|---|
| `MCP_ALLOWED_ORIGINS` | empty | Comma-separated origins (for example `https://example.com`) allowed when a request sends an `Origin` header. Requests without `Origin` are allowed. |
| `MCP_ALLOW_HTTP` | unset | `1` or `true` accepts plain-HTTP requests in production (`X-Forwarded-Proto: http`). Use only where HTTPS is not yet available. |

Both are passed through in `docker-compose.yml`. nginx needs no change; `/api/mcp`
is served by the existing app route.

## 9. Local stdio server

For uploading files from your own disk, the local stdio server
`scripts/mcp-html-upload.ts` (`npm run mcp:html-upload`) is still available. It
exposes the same tools as the remote endpoint, including every HTML app tool in
section 6, and lists only your role's tools. Unlike the remote endpoint it
accepts `filePath`. See the header comment in `scripts/mcp-html-upload.ts` for
the client config.

For scripts and terminals without an MCP client, the CLI `scripts/upload-html.ts`
uses the same tool definitions; run `npm run upload:html -- --help` for its
commands and which commands each role can use.

Both sign in one of three ways. The first one that is set wins:

1. `CHAT_EL_MCP_TOKEN`: a personal access token from section 1 (token mode).
   Every tool call and CLI command (including `upload`) goes to `/api/mcp` with
   the token, so the role, tool set and checks are exactly those of the remote
   endpoint. Files named by `filePath` or `--file` are read on your machine and
   sent as `html`. Only `.html`/`.htm` files are read. The token is never
   printed; `--dry-run` shows only its first 12 characters, and a malformed
   value is reported without echoing it. A revoked or expired token fails with
   "Access token rejected".
2. `CHAT_EL_SESSION`: the `session` cookie value from your browser.
3. `CHAT_EL_USERNAME` / `CHAT_EL_PASSWORD`: a local account.

With a session or username/password (cookie mode), the tools call the app's
`/api/custom-tools`, `/api/html-content` and `/api/admin/learning-materials`
routes, and the role for `tools/list` comes from `GET /api/auth/me`. The server
URL is `CHAT_EL_BASE_URL` (default `http://localhost:3000`). Any other host
needs `CHAT_EL_ALLOW_REMOTE=1` and https, so a token or cookie never crosses the
network in clear. See `scripts/lib/html-upload.ts`.

Example stdio entry for token mode. The server reads `CHAT_EL_MCP_TOKEN` from
the OS environment you set in section 1 (or from `.env.local` in
`chat-el-updated`), so the token is not in the client config:

```json
"chat-el-html-upload": {
  "command": "npm",
  "args": ["--prefix", "<path>/chat-el-updated", "run", "--silent", "mcp:html-upload"],
  "env": { "CHAT_EL_BASE_URL": "https://<host>", "CHAT_EL_ALLOW_REMOTE": "1" }
}
```

CLI example: `CHAT_EL_MCP_TOKEN` set, then
`npm run upload:html -- list --subject math`.
