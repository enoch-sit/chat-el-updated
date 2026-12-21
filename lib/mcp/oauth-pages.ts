import { htmlEscape } from "./oauth";

const STYLE = `
body{margin:0;font:16px/1.55 system-ui,"Segoe UI","Microsoft JhengHei",sans-serif;background:#f4f6fb;color:#1b2033}
main{max-width:460px;margin:48px auto;padding:28px;background:#fff;border-radius:16px;box-shadow:0 8px 28px #1b20331a}
h1{font-size:1.3rem;margin:0 0 4px} .zh{color:#555b70;font-size:.92rem}
.who{background:#eef2ff;border-radius:10px;padding:10px 14px;margin:16px 0}
label{display:block;font-weight:600;margin:14px 0 6px}
input[type=text],input[type=password]{width:100%;box-sizing:border-box;padding:10px 12px;border:1px solid #c5cbe0;border-radius:10px;font:inherit}
.row{display:flex;flex-direction:row-reverse;gap:10px;margin-top:18px} button{flex:1;padding:10px;border:0;border-radius:10px;font:inherit;font-weight:600;cursor:pointer}
.allow{background:#4f46e5;color:#fff} .deny{background:#e6e8f0;color:#1b2033}
.err{background:#fde8ea;color:#8a1020;border-radius:10px;padding:10px 14px;margin-top:14px}
small{color:#555b70}
`;

function page(title: string, body: string): string {
  return `<!DOCTYPE html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${htmlEscape(title)}</title><style>${STYLE}</style></head><body><main>${body}</main></body></html>`;
}

export function signInPage(opts: { requestId: string; clientName: string; redirectHost: string; error?: string }): string {
  const err = opts.error ? `<p class="err" role="alert">${htmlEscape(opts.error)}</p>` : "";
  return page(
    "Connect an app to Chat by Subjects",
    `<h1>Connect an app to Chat by Subjects</h1>
<div class="zh">連結應用程式到 Chat by Subjects</div>
<div class="who"><b>${htmlEscape(opts.clientName || "An MCP client")}</b> wants to use Chat by Subjects tools as you.<br>
<small>It will be sent back to <b>${htmlEscape(opts.redirectHost)}</b>.</small></div>
<form method="post" action="/api/mcp/oauth/authorize" autocomplete="off">
<input type="hidden" name="request_id" value="${htmlEscape(opts.requestId)}">
<label for="u">Username 用戶名</label>
<input id="u" name="username" type="text" autocomplete="username" required>
<label for="p">Password 密碼</label>
<input id="p" name="password" type="password" autocomplete="current-password" required>
${err}
<div class="row">
<button class="allow" type="submit" name="decision" value="allow">Allow 允許</button>
<button class="deny" type="submit" name="decision" value="deny" formnovalidate>Cancel 取消</button>
</div>
</form>
<p><small>Sign in with your Chat by Subjects account. Gemini receives its own token, not your password.<br>請用 Chat by Subjects 帳戶登入。Gemini 只會取得自己的權杖，不會取得你的密碼。</small></p>`
  );
}

export function errorPage(message: string): string {
  return page(
    "Chat by Subjects sign-in",
    `<h1>Cannot continue</h1><div class="zh">無法繼續</div><p class="err" role="alert">${htmlEscape(message)}</p><p><small>Go back to the app and start the connection again.<br>請回到應用程式重新連結。</small></p>`
  );
}
