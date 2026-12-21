import { logOauth, oauthOptions, publicOrigin } from "@/lib/mcp/oauth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function OPTIONS() {
  return oauthOptions();
}

function page(title: string, body: string): Response {
  const html = `<!DOCTYPE html>
<html lang="zh-Hant">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <style>
    body { font-family: "Segoe UI", "PingFang TC", "Microsoft JhengHei", sans-serif; margin: 0; background: #f6f7fb; color: #1f2430; }
    main { max-width: 36rem; margin: 12vh auto; background: #fff; padding: 1.5rem 1.75rem; border-radius: 12px; box-shadow: 0 8px 24px rgb(15 23 42 / 8%); }
    h1 { font-size: 1.25rem; margin: 0 0 0.75rem; }
    p { line-height: 1.5; }
  </style>
</head>
<body>
  <main>
    <h1>${title}</h1>
    <p>${body}</p>
  </main>
</body>
</html>`;
  return new Response(html, {
    status: 200,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
}

export function GET(req: Request) {
  const url = new URL(req.url);
  const query = Object.fromEntries(url.searchParams.entries());
  logOauth("authorize", {
    origin: publicOrigin(req),
    client_id: query.client_id,
    redirect_uri: query.redirect_uri,
    response_type: query.response_type,
    scope: query.scope,
    state_len: query.state?.length ?? 0,
    code_challenge: query.code_challenge,
    code_challenge_method: query.code_challenge_method,
    resource: query.resource,
  });
  return page(
    "Connect an app to Chat by Subjects",
    "Gemini reached the sign-in step. The callback URL from this request is in the server log. Sign-in and Allow come in the next turn."
  );
}
