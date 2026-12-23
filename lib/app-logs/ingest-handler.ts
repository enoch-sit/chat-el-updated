// POST /api/custom-tools/[id]/logs minus the wiring: one window.ChatElLog
// event from the Workspace bridge. Everything that touches the session, the
// database or the clock comes in through `deps`, so the checks run it with
// fakes. No "server-only" and no model imports here.
//
// Check order (first failure wins): Bearer header -> session -> viewer ->
// rate limit -> body size -> content type, JSON and payload -> read
// permission -> effective custom logging -> write.

import { jsonError, type ApiErrorCode } from "@/lib/custom-tools";
import type { AppViewer } from "@/lib/custom-tools-policy";
import { effectiveCustomLogging, type SchoolSharePolicy } from "@/lib/share-control";
import type { SessionPayload } from "@/lib/session";
import type { RateLimitFn } from "@/lib/speech/rate-limit-core";
import type { SubjectValue } from "@/lib/subjects";
import type { UsageIdentity } from "@/lib/usage-identity";
import { CUSTOM_LOG_LIMITS, validateCustomLog, type JsonValue } from "@/lib/app-logs/custom-log-validate";
import type { LogLevel } from "@/lib/app-logs/types";

/** One stored custom log record (createdAt comes from the schema). */
export interface CustomLogDoc {
  appId: string;
  subject: SubjectValue;
  userId: string;
  displayName: string | null;
  role: string | null;
  schoolId: string | null;
  level: LogLevel;
  event: string;
  data: JsonValue;
}

export interface LogIngestDeps {
  /** Cookie session only. */
  session(): Promise<SessionPayload | null>;
  resolveViewer(): Promise<{ ok: true; viewer: AppViewer } | { ok: false; response: Response }>;
  /** 60 per 60 s per account, apart from speech. */
  rateLimit: RateLimitFn;
  /** Failure = loadAppForViewer's 404 `not_found`, passed through unchanged. */
  loadApp(
    viewer: AppViewer,
    id: string,
  ): Promise<
    | {
        ok: true;
        appId: string;
        subject: SubjectValue;
        customLoggingEnabled: boolean;
        ownerPolicy: SchoolSharePolicy;
        callerPolicy: SchoolSharePolicy | null;
      }
    | { ok: false; response: Response }
  >;
  write(record: CustomLogDoc): Promise<void>;
  identity(session: SessionPayload): Promise<UsageIdentity>;
  now(): number;
}

const NO_STORE = "no-store";

function err(message: string, status: number, code: ApiErrorCode): Response {
  const res = jsonError(message, status, code);
  res.headers.set("Cache-Control", NO_STORE);
  return res;
}

function noStore(res: Response): Response {
  if (!res.headers.has("Cache-Control")) res.headers.set("Cache-Control", NO_STORE);
  return res;
}

export async function handleLogIngest(req: Request, id: string, deps: LogIngestDeps): Promise<Response> {
  // 1. Cookie only: MCP tokens cannot write logs.
  const auth = req.headers.get("authorization");
  if (auth && /^bearer\s/i.test(auth.trim())) return err("未登錄", 401, "unauthorized");
  // 2. Session.
  const session = await deps.session();
  if (!session) return err("未登錄", 401, "unauthorized");
  // 3. DB-fresh viewer.
  const resolved = await deps.resolveViewer();
  if (!resolved.ok) return noStore(resolved.response);
  const viewer = resolved.viewer;
  // 4. Rate limit.
  const limited = await deps.rateLimit(viewer.userId, deps.now());
  if (!limited.allowed) {
    const res = err("請稍後再試", 429, "rate_limited");
    res.headers.set("Retry-After", String(limited.retryAfterSeconds));
    return res;
  }
  // 5. Body size, declared and actual.
  const cap = CUSTOM_LOG_LIMITS.bodyMaxBytes;
  const declared = Number(req.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > cap) return err("內容太大", 413, "too_large");
  let body: ArrayBuffer;
  try {
    body = await req.arrayBuffer();
  } catch {
    return err("請求格式錯誤", 400, "validation");
  }
  if (body.byteLength > cap) return err("內容太大", 413, "too_large");
  // 6. JSON only (a cross-site form post cannot send it without a preflight), then the payload rules.
  const type = req.headers.get("content-type") ?? "";
  if (!/^application\/json\s*(;|$)/i.test(type.trim())) return err("請求格式錯誤", 400, "validation");
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(body));
  } catch {
    return err("請求格式錯誤", 400, "validation");
  }
  const valid = validateCustomLog(raw);
  if (!valid.ok) {
    return valid.code === "too_large" ? err("記錄資料太大", 413, "too_large") : err("記錄格式無效", 400, "validation");
  }
  // 7. Read permission (unreadable and missing are one 404).
  const app = await deps.loadApp(viewer, id);
  if (!app.ok) return noStore(app.response);
  // 8. Effective custom logging.
  if (
    !effectiveCustomLogging({
      saved: true,
      controls: { customLoggingEnabled: app.customLoggingEnabled },
      ownerPolicy: app.ownerPolicy,
      callerPolicy: app.callerPolicy,
    })
  ) {
    return err("此應用未開啟記錄功能", 403, "logging_disabled");
  }
  // 9. Write, then 201: the event is stored.
  const identity = await deps.identity(session);
  await deps.write({
    appId: app.appId,
    subject: app.subject,
    userId: viewer.userId,
    displayName: identity.displayName,
    role: identity.role,
    schoolId: identity.schoolId,
    level: valid.value.level,
    event: valid.value.event,
    data: valid.value.data,
  });
  return new Response(JSON.stringify({ ok: true }), {
    status: 201,
    headers: { "Content-Type": "application/json", "Cache-Control": NO_STORE },
  });
}
