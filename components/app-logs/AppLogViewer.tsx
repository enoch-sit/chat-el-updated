"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ChevronLeft, Inbox, Loader2, RefreshCw } from "lucide-react";

import Header from "@/components/Header";
import { Button } from "@/components/ui/button";
import { useCopy, useLocale } from "@/components/LocaleProvider";
import { LOG_COPY } from "@/components/app-logs/log-copy";
import { API_ERROR_COPY, apiErrorMessage, errorCodeOf } from "@/components/app-hub/api-error-copy";
import { fromLocalInputValue } from "@/components/custom-tools/share/datetime";
import { buildLogQueryString, type LogRole, type LogType } from "@/lib/app-logs/query";
import type { LogItem, LogLevel, LogPageResponse } from "@/lib/app-logs/types";
import { COMMON_COPY } from "@/lib/i18n/common";
import { intlLocale } from "@/lib/i18n/config";
import { basePath } from "@/lib/utils";

const FIELD =
  "h-9 rounded-[6px] border border-[#d8d8d8] bg-white px-2.5 text-sm text-[#080808] focus-visible:outline-2 focus-visible:outline-[#146ef5]";
const SELECT = FIELD;
const INPUT = FIELD;

const CARD = "rounded-[10px] border border-[#e5e5e5] bg-white shadow-[0px_2px_6px_rgba(0,0,0,0.04)]";
const PILL = "inline-flex shrink-0 items-center rounded-[4px] border px-1.5 py-0.5 text-[11px] font-semibold leading-4";
const TYPE_STYLES = {
  api: "border-[#bfdbfe] bg-[#eff6ff] text-[#1d4ed8]",
  custom: "border-[#ddd6fe] bg-[#f5f3ff] text-[#6d28d9]",
};
const STATUS_STYLES = {
  ok: "border-[#86efac] bg-[#f0fdf4] text-[#15803d]",
  error: "border-[#fecaca] bg-[#fef2f2] text-[#b91c1c]",
};
const LEVEL_STYLES: Record<string, string> = {
  info: "border-[#e2e8f0] bg-[#f8fafc] text-[#475569]",
  warn: "border-[#fcd34d] bg-[#fffbeb] text-[#92400e]",
  error: "border-[#fecaca] bg-[#fef2f2] text-[#b91c1c]",
};

interface Filters {
  type: LogType;
  level: LogLevel | null;
  ok: boolean | null;
  role: LogRole | null;
  from: string;
  to: string;
}

const INITIAL: Filters = { type: "all", level: null, ok: null, role: null, from: "", to: "" };

/** A datetime-local value as a Date; null when empty or invalid. */
function toDate(local: string): Date | null {
  const iso = local ? fromLocalInputValue(local) : null;
  return iso ? new Date(iso) : null;
}

/**
 * The API and custom log of one app, newest first, for its owner
 * (/teacher/apps/[id]/logs) or an admin (/admin/custom-tools/[id]/logs).
 * Custom `data` is shown as indented JSON text, never as HTML.
 */
export function AppLogViewer({ appId, back }: { appId: string; back: { href: string; label: "hub" | "admin" } }) {
  const copy = useCopy(LOG_COPY);
  const common = useCopy(COMMON_COPY);
  const errors = useCopy(API_ERROR_COPY);
  const { locale } = useLocale();
  const fmt = (iso: string) =>
    new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: "medium", timeStyle: "medium" }).format(new Date(iso));

  const [draft, setDraft] = useState<Filters>(INITIAL);
  const [applied, setApplied] = useState<Filters>(INITIAL);
  const [app, setApp] = useState<LogPageResponse["app"] | null>(null);
  const [items, setItems] = useState<LogItem[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [moreError, setMoreError] = useState<string | null>(null);

  const fetchPage = useCallback(
    async (f: Filters, after: string | null) => {
      const qs = buildLogQueryString({
        type: f.type,
        level: f.type === "custom" ? f.level : null,
        ok: f.type === "api" ? f.ok : null,
        role: f.role,
        from: toDate(f.from),
        to: toDate(f.to),
        cursor: after,
      });
      const res = await fetch(`${basePath}/api/custom-tools/${encodeURIComponent(appId)}/logs${qs ? `?${qs}` : ""}`, {
        credentials: "include",
        cache: "no-store",
      });
      return res;
    },
    [appId],
  );

  const loadFirst = useCallback(
    async (f: Filters) => {
      setLoading(true);
      setError(null);
      setMoreError(null);
      try {
        const res = await fetchPage(f, null);
        if (res.status === 403 || res.status === 404) {
          setUnavailable(true);
          return;
        }
        if (!res.ok) {
          setError(apiErrorMessage(errors, await errorCodeOf(res)));
          return;
        }
        const body = (await res.json()) as LogPageResponse;
        setApp(body.app);
        setItems(body.items);
        setCursor(body.nextCursor);
      } catch {
        setError(errors.fallback);
      } finally {
        setLoading(false);
      }
    },
    [errors, fetchPage],
  );

  useEffect(() => {
    void loadFirst(applied);
  }, [applied, loadFirst]);

  async function loadMore() {
    if (!cursor) return;
    setLoading(true);
    setMoreError(null);
    try {
      const res = await fetchPage(applied, cursor);
      if (!res.ok) {
        setMoreError(copy.loadMoreFailed);
        return;
      }
      const body = (await res.json()) as LogPageResponse;
      setItems((prev) => [...prev, ...body.items]);
      setCursor(body.nextCursor);
    } catch {
      setMoreError(copy.loadMoreFailed);
    } finally {
      setLoading(false);
    }
  }

  const backLabel = back.label === "hub" ? copy.backHub : copy.backAdmin;
  const roleLabel = (r: string | null) => (r ? (common.roles[r] ?? r) : "—");

  function details(it: LogItem): string {
    if (it.type === "custom") return "";
    const parts: string[] = [];
    if (it.latencyMs !== null) parts.push(copy.latency(it.latencyMs));
    if (it.locale) parts.push(it.locale);
    if (it.characters) parts.push(copy.chars(it.characters));
    if (it.audioSeconds) parts.push(copy.seconds(it.audioSeconds));
    if (it.changedFields.length > 0) parts.push(copy.fields(it.changedFields.join(", ")));
    if (it.targetCount !== null) parts.push(copy.targets(it.targetCount));
    if (it.changes) parts.push(JSON.stringify(it.changes));
    return parts.join(" · ");
  }

  const typeLabel = (it: LogItem) => (it.type === "api" ? copy.api : copy.custom);

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-6 text-[#080808] sm:px-6">
      {back.label === "admin" && (
        <Link
          href={back.href}
          className="inline-flex w-fit items-center gap-1 rounded-lg px-2 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <ChevronLeft className="size-4" />
          {backLabel}
        </Link>
      )}
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{copy.title}</h1>
        {app && (
          <p className="mt-1 text-sm text-[#5a5a5a]">
            {app.title} · {common.subjects[app.subject]}
          </p>
        )}
      </div>

      {unavailable ? (
        <div role="alert" className={`${CARD} p-6 text-sm text-[#5a5a5a]`}>
          <p>{copy.notAvailable}</p>
          <Link href={back.href} className="mt-3 inline-block font-medium text-[#146ef5] hover:underline">
            {backLabel}
          </Link>
        </div>
      ) : (
        <>
          <div className={`${CARD} flex flex-col gap-3 p-3.5`}>
            <div className="flex flex-wrap items-center gap-2">
              <div role="tablist" className="inline-flex h-9 items-center rounded-[8px] border border-[#e5e5e5] bg-[#f7f7f7] p-0.5">
                {(
                  [
                    ["all", copy.tabAll],
                    ["api", copy.tabApi],
                    ["custom", copy.tabCustom],
                  ] as const
                ).map(([t, label]) => (
                  <button
                    key={t}
                    type="button"
                    role="tab"
                    aria-selected={applied.type === t}
                    onClick={() => {
                      const next = { ...draft, type: t };
                      setDraft(next);
                      setApplied(next);
                    }}
                    className={`h-full rounded-[6px] px-3 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-[#146ef5] ${applied.type === t ? "bg-white text-[#080808] shadow-[0px_1px_2px_rgba(0,0,0,0.08)]" : "text-[#5a5a5a] hover:text-[#080808]"}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <span aria-hidden className="mx-1 hidden h-6 w-px bg-[#e5e5e5] md:block" />
              {draft.type === "custom" && (
                <select
                  aria-label={copy.level}
                  value={draft.level ?? ""}
                  onChange={(e) => setDraft({ ...draft, level: (e.target.value || null) as LogLevel | null })}
                  className={SELECT}
                >
                  <option value="">{copy.allLevels}</option>
                  <option value="info">info</option>
                  <option value="warn">warn</option>
                  <option value="error">error</option>
                </select>
              )}
              {draft.type === "api" && (
                <select
                  aria-label={copy.result}
                  value={draft.ok === null ? "" : String(draft.ok)}
                  onChange={(e) => setDraft({ ...draft, ok: e.target.value === "" ? null : e.target.value === "true" })}
                  className={SELECT}
                >
                  <option value="">{copy.allResults}</option>
                  <option value="true">{copy.okOnly}</option>
                  <option value="false">{copy.errorsOnly}</option>
                </select>
              )}
              <select
                aria-label={copy.role}
                value={draft.role ?? ""}
                onChange={(e) => setDraft({ ...draft, role: (e.target.value || null) as LogRole | null })}
                className={SELECT}
              >
                <option value="">{copy.allRoles}</option>
                {(["student", "teacher", "admin"] as const).map((r) => (
                  <option key={r} value={r}>
                    {roleLabel(r)}
                  </option>
                ))}
              </select>
              <label className="flex items-center gap-1.5 text-sm text-[#5a5a5a]">
                {copy.from}
                <input
                  type="datetime-local"
                  value={draft.from}
                  onChange={(e) => setDraft({ ...draft, from: e.target.value })}
                  className={INPUT}
                />
              </label>
              <label className="flex items-center gap-1.5 text-sm text-[#5a5a5a]">
                {copy.to}
                <input
                  type="datetime-local"
                  value={draft.to}
                  onChange={(e) => setDraft({ ...draft, to: e.target.value })}
                  className={INPUT}
                />
              </label>
              <Button onClick={() => setApplied({ ...draft })} className="h-9 rounded-[6px] bg-[#146ef5] px-4 text-white hover:bg-[#0055d4]">
                {copy.apply}
              </Button>
            </div>
            <p className="text-xs text-[#5a5a5a]">{copy.rangeHelp}</p>
          </div>

          {error ? (
            <div role="alert" className="flex flex-col items-start gap-3 rounded-[10px] border border-[#fecaca] bg-[#fef2f2] p-4 text-sm text-[#b91c1c]">
              {error}
              <Button variant="outline" onClick={() => void loadFirst(applied)} className="h-9 rounded-[6px] border-[#fecaca] bg-white text-[#b91c1c] hover:bg-[#fff5f5]">
                <RefreshCw className="size-4" />
                {copy.retry}
              </Button>
            </div>
          ) : loading && items.length === 0 ? (
            <div className={`${CARD} flex items-center justify-center gap-2 px-6 py-12 text-sm text-[#5a5a5a]`}>
              <Loader2 className="size-4 animate-spin" />
              {copy.loading}
            </div>
          ) : items.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 rounded-[10px] border border-dashed border-[#d8d8d8] bg-white px-6 py-12 text-center">
              <Inbox className="size-6 text-[#a3a3a3]" aria-hidden />
              <p className="text-sm text-[#5a5a5a]">{copy.empty}</p>
            </div>
          ) : (
            <div className={`${CARD} overflow-x-auto`}>
              <table className="w-full text-left text-sm">
                <thead className="bg-[#fafafa] text-xs font-semibold text-[#5a5a5a]">
                  <tr className="border-b border-[#e5e5e5]">
                    <th className="whitespace-nowrap px-4 py-3 font-semibold">{copy.colTime}</th>
                    <th className="whitespace-nowrap px-4 py-3 font-semibold">{copy.colActor}</th>
                    <th className="whitespace-nowrap px-4 py-3 font-semibold">{copy.colRole}</th>
                    <th className="whitespace-nowrap px-4 py-3 font-semibold">{copy.colWhat}</th>
                    <th className="whitespace-nowrap px-4 py-3 font-semibold">{copy.colStatus}</th>
                    <th className="whitespace-nowrap px-4 py-3 font-semibold">{copy.colDetails}</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((it) => (
                    <tr key={`${it.type}:${it.id}`} className="border-t border-[#ececec] align-top transition-colors first:border-t-0 hover:bg-[#fafafa]">
                      <td className="whitespace-nowrap px-4 py-3 tabular-nums text-[#3a3a3a]">{fmt(it.createdAt)}</td>
                      <td className="px-4 py-3">
                        {it.displayName ?? <span className="text-[#8a8a8a]">{copy.hiddenActor}</span>}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-[#3a3a3a]">{roleLabel(it.role)}</td>
                      <td className="px-4 py-3">
                        <div className="flex items-start gap-2">
                          <span className={`${PILL} ${it.type === "api" ? TYPE_STYLES.api : TYPE_STYLES.custom}`}>{typeLabel(it)}</span>
                          <span className="break-all font-medium">{it.type === "api" ? it.operation : it.event}</span>
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        {it.type === "api" ? (
                          <span className={`${PILL} tabular-nums ${it.ok ? STATUS_STYLES.ok : STATUS_STYLES.error}`}>
                            {it.status ?? (it.ok ? "ok" : "—")}
                            {it.errorCode ? ` · ${it.errorCode}` : ""}
                          </span>
                        ) : (
                          <span className={`${PILL} ${LEVEL_STYLES[it.level] ?? LEVEL_STYLES.info}`}>{it.level}</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {it.type === "custom" && (it.data === null || it.data === undefined) ? (
                          <span className="text-xs text-[#8a8a8a]">—</span>
                        ) : it.type === "custom" ? (
                          <pre className="max-h-48 max-w-md overflow-auto whitespace-pre-wrap break-all rounded-[6px] border border-[#ececec] bg-[#fafafa] p-2 font-mono text-xs leading-relaxed text-[#3a3a3a]">
                            {JSON.stringify(it.data, null, 2)}
                          </pre>
                        ) : (
                          <span className="text-xs leading-relaxed text-[#5a5a5a]">{details(it) || "—"}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {moreError && (
            <p role="alert" className="text-sm text-destructive">
              {moreError}
            </p>
          )}
          {cursor && !error && (
            <Button
              variant="outline"
              disabled={loading}
              onClick={() => void loadMore()}
              className="h-9 w-fit self-center rounded-[6px] border-[#d8d8d8] bg-white px-4 hover:bg-[#f7f7f7]"
            >
              {loading && <Loader2 className="size-4 animate-spin" />}
              {copy.loadMore}
            </Button>
          )}
        </>
      )}
    </div>
  );
}

/** The teacher page's top bar, with the localized way back to the Teacher App Hub. */
export function AppLogPageHeader({ backHref }: { backHref: string }) {
  const copy = useCopy(LOG_COPY);
  return <Header backHref={backHref} backLabel={copy.backHub} />;
}
