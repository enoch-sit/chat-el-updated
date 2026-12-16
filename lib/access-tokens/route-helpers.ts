import "server-only";
import { getSubjectAccess, loadSubjectAccessForUser } from "@/lib/subject-access";
import { errorResult, type Actor, type Result } from "./service";

/**
 * Glue between the access-token route handlers and the pure service: who is
 * calling, how a request body is read, and how a Result becomes a Response.
 * Every response is JSON with Cache-Control: no-store. Request bodies are
 * never logged.
 */

/** A service Result as a JSON Response; no-store is always set. */
export function toResponse(result: Result): Response {
  return Response.json(result.body, {
    status: result.status,
    headers: { "Cache-Control": "no-store", ...result.headers },
  });
}

/**
 * The signed-in account as an Actor, with its role from the database. The
 * cookie session alone is never enough: getSubjectAccess() trusts an admin
 * cookie without a lookup, so admins are re-read and a demoted admin's old
 * cookie cannot reach the admin token operations.
 */
export async function resolveActor(): Promise<{ ok: true; actor: Actor } | { ok: false; response: Response }> {
  let access = await getSubjectAccess();
  if (access.ok && access.role === "admin") access = await loadSubjectAccessForUser(access.userId);
  if (!access.ok) {
    const code = access.status === 401 ? "unauthorized" : "forbidden";
    return { ok: false, response: toResponse(errorResult(access.status, code, access.message)) };
  }
  return { ok: true, actor: { userId: access.userId, role: access.role } };
}

/**
 * The request body as a JSON object. 415 unless Content-Type contains
 * application/json; 400 when the body is not a JSON object. With allowEmpty,
 * an empty body (any Content-Type) reads as {}.
 */
export async function readJson(
  req: Request,
  options: { allowEmpty?: boolean } = {},
): Promise<{ ok: true; body: Record<string, unknown> } | { ok: false; response: Response }> {
  const text = await req.text();
  if (options.allowEmpty && text.trim() === "") return { ok: true, body: {} };
  if (!(req.headers.get("content-type") ?? "").includes("application/json")) {
    return {
      ok: false,
      response: toResponse(errorResult(415, "unsupported_media_type", "Content-Type 必須為 application/json")),
    };
  }
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    body = undefined;
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { ok: false, response: toResponse(errorResult(400, "validation", "請求內容必須是 JSON 物件")) };
  }
  return { ok: true, body: body as Record<string, unknown> };
}

/** Log an unexpected error (never the request) and answer 500. */
export function internalError(err: unknown): Response {
  console.error("[access-tokens]", err);
  return toResponse(errorResult(500, "internal", "伺服器錯誤"));
}
