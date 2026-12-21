import { logOauth, oauthJson, oauthOptions, protectedResourceMetadata, publicOrigin } from "@/lib/mcp/oauth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function OPTIONS() {
  return oauthOptions();
}

export function GET(req: Request) {
  const origin = publicOrigin(req);
  logOauth("discovery", { path: "/.well-known/oauth-protected-resource/api/mcp", origin });
  return oauthJson(200, protectedResourceMetadata(origin));
}
