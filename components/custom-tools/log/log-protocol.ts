// The message protocol between window.ChatElLog (log-shim.ts) and the
// Workspace bridge (useLogBridge.ts). Pure and client-safe, so the checks can
// run it without a browser.

import { validateCustomLog, type ValidCustomLog } from "@/lib/app-logs/custom-log-validate";
import type { LogLevel, LogResultCode } from "@/lib/app-logs/types";

export interface LogRequestMessage {
  type: "chatel-log";
  requestId: string;
  action: "status" | "log";
  payload: Record<string, never> | { level: LogLevel; event: string; data: unknown };
}

export interface LogResultMessage {
  type: "chatel-log-result";
  requestId: string;
  ok: boolean;
  result?: { available: boolean } | { ok: true };
  error?: { code: LogResultCode };
}

/** At most this many log requests in flight per frame; more answer rate_limited locally. */
export const LOG_MAX_IN_FLIGHT = 20;

/**
 * A valid request, or the code to answer with (and the request id when it is
 * usable). Any app id inside the message is ignored: the bridge uses the
 * Workspace's own.
 */
export function parseLogRequestMessage(
  data: unknown,
):
  | { ok: true; message: LogRequestMessage; payload?: ValidCustomLog }
  | { ok: false; requestId: string | null; code: "validation" | "too_large" } {
  const d = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  const requestId =
    typeof d.requestId === "string" && d.requestId.length >= 1 && d.requestId.length <= 64 ? d.requestId : null;
  if (d.type !== "chatel-log" || requestId === null) return { ok: false, requestId, code: "validation" };
  if (d.action === "status") {
    return { ok: true, message: { type: "chatel-log", requestId, action: "status", payload: {} } };
  }
  if (d.action !== "log") return { ok: false, requestId, code: "validation" };
  const valid = validateCustomLog(d.payload);
  if (!valid.ok) return { ok: false, requestId, code: valid.code };
  return {
    ok: true,
    message: { type: "chatel-log", requestId, action: "log", payload: valid.value },
    payload: valid.value,
  };
}

export type LogRoute = { kind: "reply"; code: LogResultCode } | { kind: "draft" } | { kind: "send"; appId: string };

/** Where a valid log request goes. `appId` only ever comes from the Workspace. */
export function decideLogRoute(ctx: {
  appId: string | null;
  customLogging: boolean;
  backoffUntil: number;
  inFlight: number;
  now: number;
}): LogRoute {
  if (ctx.appId === null) return { kind: "draft" };
  if (!ctx.customLogging) return { kind: "reply", code: "logging_unavailable" };
  if (ctx.now < ctx.backoffUntil || ctx.inFlight >= LOG_MAX_IN_FLIGHT) return { kind: "reply", code: "rate_limited" };
  return { kind: "send", appId: ctx.appId };
}

/** The status reply: available only for a saved app with effective logging on. */
export function statusAvailable(ctx: { appId: string | null; customLogging: boolean }): boolean {
  return ctx.appId !== null && ctx.customLogging;
}

/**
 * HTTP to Log_Result_Code: 201 ok (not mapped here); 400 validation; 413
 * too_large; 429 rate_limited; 403 logging_disabled -> logging_unavailable;
 * anything else (401, redirect, 404, 5xx, network) -> failed.
 */
export function mapLogApiError(res: { status: number; type?: string; code?: unknown }): LogResultCode {
  if (res.type === "opaqueredirect") return "failed";
  if (res.status === 400) return "validation";
  if (res.status === 413) return "too_large";
  if (res.status === 429) return "rate_limited";
  if (res.status === 403 && res.code === "logging_disabled") return "logging_unavailable";
  return "failed";
}

/** The reply message, with only the documented fields. */
export function logResultMessage(
  requestId: string,
  outcome: { ok: true; result: { available: boolean } | { ok: true } } | { ok: false; code: LogResultCode },
): LogResultMessage {
  return outcome.ok
    ? { type: "chatel-log-result", requestId, ok: true, result: outcome.result }
    : { type: "chatel-log-result", requestId, ok: false, error: { code: outcome.code } };
}

/** The request the bridge sends; the app id comes from the Workspace, never from the message. */
export function logApiRequest(appId: string, payload: ValidCustomLog): { path: string; body: string } {
  return {
    path: `/api/custom-tools/${encodeURIComponent(appId)}/logs`,
    body: JSON.stringify({ level: payload.level, event: payload.event, data: payload.data }),
  };
}
