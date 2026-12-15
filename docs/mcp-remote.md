# Remote MCP endpoint: setup for Kiro, Cursor and Gemini CLI

The app exposes a remote MCP server over Streamable HTTP at `/api/mcp`. It speaks
protocol 2026-07-28 and also accepts the legacy `initialize` handshake
(2024-11-05 to 2025-11-25), so current and older clients both connect. Requests
authenticate with a personal access token sent as `Authorization: Bearer <token>`.
OAuth is not supported yet.

## 1. Create a token

1. Sign in as a teacher or admin and open **MCP tokens** in the header
   (`/account/access-tokens`).
2. Enter a name (for example "Kiro on my laptop"), pick an expiry (7, 30, 90 or
   365 days; default 90) and click **Create**.
3. Copy the token. It is shown only once; the server stores only its SHA-256 hash.
4. Store it in an OS environment variable named `CHAT_EL_MCP_TOKEN`. Never put it
   in a committed or workspace config file.

   - Windows (PowerShell, user scope): `[Environment]::SetEnvironmentVariable("CHAT_EL_MCP_TOKEN", "<token>", "User")`
   - macOS / Linux: add `export CHAT_EL_MCP_TOKEN=<token>` to `~/.zshrc` or `~/.bashrc`

   Restart the client afterwards so it sees the variable.

Limits: at most 10 active tokens per user. Revoking a token on the same page takes
effect on the next request. A token acts as you, with your role and subject access.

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

| Tool | Who can use it | What it does |
|---|---|---|
| `upload_html_diagram` | Teachers, when the school has `math:ai-diagram` open | Saves an HTML page as a 圖解 (AI diagram), private until shared from the web UI |
| `upload_html_material` | Admins | Adds an HTML file to the learning-material pool |

The remote tools take the page content in the `html` argument. They do not accept
`filePath`, because the server cannot read files on your machine; ask the agent to
read the file and pass its contents. For local files without copying content, use
the stdio server (section 9).

## 7. Troubleshooting

| Response | Cause and fix |
|---|---|
| 401 | Token missing, wrong, expired or revoked, or the env var is not visible to the client process. Check the token on `/account/access-tokens`, then restart the client so it re-reads the environment. |
| 403 "Forbidden origin" | The request carried an `Origin` header not in `MCP_ALLOWED_ORIGINS`. Desktop clients normally send none; if yours does, ask the operator to add that origin. |
| 403 "HTTPS is required" | The request reached the production app over plain HTTP. Use the HTTPS URL. On the HTTP-only aifite deployment the operator can set `MCP_ALLOW_HTTP=1` as a stopgap; the token then travels unencrypted. |
| 403 (other message) | Your account lacks the role or subject access the tool needs (see section 6). |
| 413 | The request body exceeds the 32 MiB cap. Shrink the HTML (for example, link large images instead of inlining them). |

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
accepts `filePath` and authenticates with a session cookie (`CHAT_EL_SESSION`) or
local account credentials (`CHAT_EL_USERNAME` / `CHAT_EL_PASSWORD`); see
`scripts/lib/html-upload.ts`. See the header comment
in `scripts/mcp-html-upload.ts` for the client config.
