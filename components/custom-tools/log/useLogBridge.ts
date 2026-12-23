"use client";

// The parent-page side of window.ChatElLog. It answers only the current app
// iframe (checked by source window), takes the app id from the Workspace
// (never from the iframe), validates each event with the same module as the
// server and posts it to /api/custom-tools/[id]/logs with the session cookie.
// Drafts only print to the console. Every error is caught here so logging can
// never break the Workspace.

import { useEffect, useRef, type RefObject } from "react";
import { basePath } from "@/lib/utils";
import type { LogResultCode } from "@/lib/app-logs/types";
import {
  decideLogRoute,
  logApiRequest,
  logResultMessage,
  mapLogApiError,
  parseLogRequestMessage,
  statusAvailable,
  type LogResultMessage,
} from "@/components/custom-tools/log/log-protocol";

export function useLogBridge(opts: {
  iframeRef: RefObject<HTMLIFrameElement | null>;
  /** The Workspace's saved app id; null for a draft. */
  appId: string | null;
  /** item.runtime.customLogging (effective for the caller); false for drafts. */
  customLogging: boolean;
  /** Changes when the iframe gets a new document. */
  frameKey: string;
  enabled: boolean;
}): void {
  const { iframeRef, appId, customLogging, frameKey, enabled } = opts;
  const ctxRef = useRef({ appId, customLogging });
  ctxRef.current = { appId, customLogging };
  /** Bumped on every reset so late results for an old frame are dropped. */
  const generationRef = useRef(0);
  const inFlightRef = useRef(0);
  const backoffUntilRef = useRef(0);

  useEffect(() => {
    if (!enabled) return;
    const generation = generationRef.current;

    const reply = (message: LogResultMessage) => {
      if (generation !== generationRef.current) return;
      const target = iframeRef.current?.contentWindow;
      if (!target) return;
      try {
        // "*" because the sandboxed iframe's origin is "null"; the target
        // window is fixed, so only the current app document receives it.
        target.postMessage(message, "*");
      } catch {
        // The frame went away.
      }
    };
    const fail = (requestId: string, code: LogResultCode) => reply(logResultMessage(requestId, { ok: false, code }));

    const onMessage = (e: MessageEvent) => {
      try {
        const frame = iframeRef.current?.contentWindow;
        if (!frame || e.source !== frame) return;
        const data = e.data as { type?: unknown } | null;
        if (!data || data.type !== "chatel-log") return;
        const parsed = parseLogRequestMessage(data);
        if (!parsed.ok) {
          if (parsed.requestId !== null) fail(parsed.requestId, parsed.code);
          return;
        }
        const { requestId } = parsed.message;
        const ctx = ctxRef.current;
        if (parsed.message.action === "status") {
          reply(logResultMessage(requestId, { ok: true, result: { available: statusAvailable(ctx) } }));
          return;
        }
        const payload = parsed.payload!;
        const route = decideLogRoute({
          appId: ctx.appId,
          customLogging: ctx.customLogging,
          backoffUntil: backoffUntilRef.current,
          inFlight: inFlightRef.current,
          now: Date.now(),
        });
        if (route.kind === "draft") {
          console.info("[ChatElLog draft]", payload.level, payload.event, payload.data);
          fail(requestId, "draft");
          return;
        }
        if (route.kind === "reply") {
          fail(requestId, route.code);
          return;
        }
        const request = logApiRequest(route.appId, payload);
        inFlightRef.current += 1;
        void fetch(`${basePath}${request.path}`, {
          method: "POST",
          credentials: "include",
          redirect: "manual",
          cache: "no-store",
          headers: { "Content-Type": "application/json" },
          body: request.body,
        })
          .then(async (res) => {
            if (res.status === 201) {
              reply(logResultMessage(requestId, { ok: true, result: { ok: true } }));
              return;
            }
            let code: unknown;
            if (res.type !== "opaqueredirect") {
              try {
                code = ((await res.json()) as { code?: unknown })?.code;
              } catch {
                code = undefined;
              }
            }
            if (res.status === 429) {
              const seconds = Number(res.headers.get("Retry-After"));
              backoffUntilRef.current = Date.now() + (Number.isFinite(seconds) && seconds > 0 ? seconds : 1) * 1000;
            }
            fail(requestId, mapLogApiError({ status: res.status, type: res.type, code }));
          })
          .catch(() => fail(requestId, "failed"))
          .finally(() => {
            inFlightRef.current = Math.max(0, inFlightRef.current - 1);
          });
      } catch {
        // Never let logging break the Workspace.
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [enabled, frameKey, iframeRef]);

  useEffect(() => {
    return () => {
      // New app, iframe gone or unmount: drop pending requests (the old
      // document is gone, so there is no one to answer).
      generationRef.current += 1;
    };
  }, [frameKey, enabled]);
}
