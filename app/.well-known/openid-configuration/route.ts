import { authorizationServerMetadata, logOauth, oauthJson, oauthOptions, publicOrigin } from "@/lib/mcp/oauth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function OPTIONS() {
  return oauthOptions();
}

export function GET(req: Request) {
  const origin = publicOrigin(req);
  logOauth("discovery", { path: "/.well-known/openid-configuration", origin });
  return oauthJson(200, authorizationServerMetadata(origin));
}
