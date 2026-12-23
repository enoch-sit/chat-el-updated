"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronDown, Loader2, RefreshCw, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useCopy } from "@/components/LocaleProvider";
import { AppShareControlDialog } from "@/components/custom-tools/AppShareControlDialog";
import { AppHubOwnCard, AppHubSharedCard } from "@/components/app-hub/AppHubCard";
import { HUB_COPY } from "@/components/app-hub/hub-copy";
import { SHARE_STATE_COPY } from "@/components/app-hub/ShareStateBadge";
import { API_ERROR_COPY, apiErrorMessage, errorCodeOf } from "@/components/app-hub/api-error-copy";
import { filterHubItems } from "@/lib/app-hub/filter";
import type { HubOwnItem, HubResponse, HubSharedItem } from "@/lib/app-hub/types";
import { customToolsSessionKey } from "@/lib/custom-tools";
import { COMMON_COPY } from "@/lib/i18n/common";
import { SHARE_STATES, type ShareSettingsResponse, type ShareState } from "@/lib/share-control";
import { SUBJECTS, subjectAccent, type SubjectValue } from "@/lib/subjects";
import { basePath } from "@/lib/utils";

type Tab = "mine" | "shared";

const SELECT_WRAP = "relative inline-flex flex-1 sm:flex-none";

const SELECT =
  "h-9 w-full min-w-[8.5rem] cursor-pointer appearance-none rounded-[6px] border border-[#d8d8d8] bg-white pl-3 pr-8 text-sm text-[#080808] transition-colors hover:border-[#c4c4c4] focus-visible:border-[#146ef5] focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-[#146ef5]/20";

const SELECT_ICON = "pointer-events-none absolute right-2.5 top-1/2 size-4 -translate-y-1/2 text-[#8a8a8a]";

/** Two roomy columns from laptop width up, so titles and the action row never squeeze. */
const GRID = "grid grid-cols-1 gap-4 lg:grid-cols-2";

/** The Teacher App Hub: own apps across subjects and apps shared with the teacher. */
export function AppHubList() {
  const copy = useCopy(HUB_COPY);
  const common = useCopy(COMMON_COPY);
  const states = useCopy(SHARE_STATE_COPY);
  const errors = useCopy(API_ERROR_COPY);
  const router = useRouter();
  const [data, setData] = useState<HubResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("mine");
  const [search, setSearch] = useState("");
  const [subject, setSubject] = useState<SubjectValue | "all">("all");
  const [state, setState] = useState<ShareState | "all">("all");
  const [shareItem, setShareItem] = useState<HubOwnItem | null>(null);
  const [deleteItem, setDeleteItem] = useState<HubOwnItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [creatable, setCreatable] = useState<SubjectValue[] | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${basePath}/api/teacher/apps`, { credentials: "include", cache: "no-store" });
      if (!res.ok) {
        setError(apiErrorMessage(errors, await errorCodeOf(res)));
        return;
      }
      setData((await res.json()) as HubResponse);
    } catch {
      setError(errors.fallback);
    } finally {
      setLoading(false);
    }
  }, [errors]);

  useEffect(() => {
    void load();
  }, [load]);

  // The empty "My apps" state links to the subjects the teacher can create in.
  useEffect(() => {
    if (!data || data.mine.length > 0 || creatable !== null) return;
    fetch(`${basePath}/api/custom-tools/subjects`, { credentials: "include" })
      .then((res) => (res.ok ? res.json() : { items: [] }))
      .then((body: { items?: { subject: SubjectValue; canCreate: boolean }[] }) =>
        setCreatable((body.items ?? []).filter((s) => s.canCreate).map((s) => s.subject)),
      )
      .catch(() => setCreatable([]));
  }, [data, creatable]);

  const mine = useMemo(
    () => (data ? filterHubItems(data.mine, { search, subject, state }) : []),
    [data, search, subject, state],
  );
  const shared = useMemo(
    () => (data ? filterHubItems<HubSharedItem>(data.shared, { search, subject, state: "all" }) : []),
    [data, search, subject],
  );

  function open(item: { id: string; subject: SubjectValue }) {
    try {
      sessionStorage.setItem(customToolsSessionKey(item.subject), item.id);
    } catch {
      // Without storage the workspace still opens, just without this app.
    }
    router.push(`/${item.subject}/custom-tools`);
  }

  function patchShared(id: string, res: ShareSettingsResponse) {
    setData((prev) =>
      prev
        ? {
            ...prev,
            mine: prev.mine.map((m) =>
              m.id !== id
                ? m
                : {
                    ...m,
                    shareState: res.shareState,
                    policyRestricted: res.policyRestricted,
                    audience: { classCount: res.effectiveAudience.classCount, colleagues: res.effectiveAudience.colleagues },
                    shareStartsAt: res.shareStartsAt,
                    shareEndsAt: res.shareEndsAt,
                    runtime: {
                      speechEnabled: res.speechEnabled,
                      customLoggingEnabled: res.customLoggingEnabled,
                      // The teacher is the owner: their school policy is the owner's.
                      customLoggingEffective: res.customLoggingEnabled && res.sharePolicy.allowCustomLogging,
                    },
                  },
            ),
          }
        : prev,
    );
  }

  async function confirmDelete() {
    if (!deleteItem) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      const res = await fetch(`${basePath}/api/custom-tools/${encodeURIComponent(deleteItem.id)}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (!res.ok) {
        setDeleteError(apiErrorMessage(errors, await errorCodeOf(res)));
        return;
      }
      const id = deleteItem.id;
      setData((prev) => (prev ? { ...prev, mine: prev.mine.filter((m) => m.id !== id) } : prev));
      setDeleteItem(null);
    } catch {
      setDeleteError(errors.fallback);
    } finally {
      setDeleting(false);
    }
  }

  const list = tab === "mine" ? data?.mine : data?.shared;
  const shown = tab === "mine" ? mine : shared;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2 rounded-[10px] border border-[#e4e4e4] bg-white p-2 shadow-[0px_1px_2px_rgba(0,0,0,0.04)] md:flex-row md:items-center md:justify-between">
        <div
          role="tablist"
          aria-label={copy.title}
          className="inline-flex h-9 w-full shrink-0 items-center gap-0.5 rounded-[6px] bg-[#f3f3f3] p-0.5 sm:w-fit"
        >
          {(["mine", "shared"] as const).map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={tab === t}
              onClick={() => setTab(t)}
              className={`inline-flex h-8 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-[5px] px-3 text-sm font-medium transition sm:flex-none ${
                tab === t ? "bg-[#080808] text-white shadow-[0px_1px_2px_rgba(0,0,0,0.12)]" : "text-[#3a3a3a] hover:bg-white"
              }`}
            >
              {t === "mine" ? copy.tabMine : copy.tabShared}
              {data && (
                <span
                  className={`min-w-5 rounded-full px-1.5 text-center text-[11px] font-semibold tabular-nums leading-4 ${
                    tab === t ? "bg-white/20 text-white" : "bg-[#e4e4e4] text-[#5a5a5a]"
                  }`}
                >
                  {t === "mine" ? data.mine.length : data.shared.length}
                </span>
              )}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 md:flex-nowrap md:justify-end">
          <div className="relative w-full sm:w-64 md:w-56 lg:w-72">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-[#8a8a8a]" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={copy.search}
              aria-label={copy.search}
              className="h-9 rounded-[6px] border-[#d8d8d8] bg-white pl-8 text-sm"
            />
          </div>
          <span className={SELECT_WRAP}>
            <select aria-label={copy.subjectFilter} value={subject} onChange={(e) => setSubject(e.target.value as SubjectValue | "all")} className={SELECT}>
              <option value="all">{copy.allSubjects}</option>
              {SUBJECTS.map((s) => (
                <option key={s.value} value={s.value}>
                  {common.subjects[s.value]}
                </option>
              ))}
            </select>
            <ChevronDown aria-hidden className={SELECT_ICON} />
          </span>
          {tab === "mine" && (
            <span className={SELECT_WRAP}>
              <select aria-label={copy.stateFilter} value={state} onChange={(e) => setState(e.target.value as ShareState | "all")} className={SELECT}>
                <option value="all">{copy.allStates}</option>
                {SHARE_STATES.map((s) => (
                  <option key={s} value={s}>
                    {states.states[s]}
                  </option>
                ))}
              </select>
              <ChevronDown aria-hidden className={SELECT_ICON} />
            </span>
          )}
        </div>
      </div>

      {loading && !data ? (
        <div aria-busy>
          <ul className={GRID}>
            {[0, 1, 2, 3].map((i) => (
              <li key={i} className="h-60 animate-pulse rounded-[10px] border border-[#ececec] bg-white/70" />
            ))}
          </ul>
          <span className="sr-only">{copy.loading}</span>
        </div>
      ) : error ? (
        <div role="alert" className="flex flex-col items-start gap-3 rounded-[10px] border border-[#fecaca] bg-[#fef2f2] p-4 text-sm text-[#b91c1c]">
          {error}
          <Button size="sm" variant="outline" onClick={() => void load()} className="h-8 rounded-[6px] px-3">
            {loading ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
            {copy.retry}
          </Button>
        </div>
      ) : list && list.length === 0 ? (
        <div className="rounded-[10px] border border-dashed border-[#d8d8d8] bg-white/70 p-8 text-center text-sm text-[#5a5a5a]">
          {tab === "mine" ? (
            <>
              <p>{copy.emptyMine}</p>
              {creatable && creatable.length > 0 && (
                <p className="mt-3 flex flex-wrap items-center justify-center gap-2">
                  {copy.emptyMineCreate}
                  {creatable.map((s) => {
                    const accent = subjectAccent(s);
                    return (
                      <Link
                        key={s}
                        href={`/${s}/custom-tools`}
                        className="inline-flex items-center whitespace-nowrap rounded-[6px] border px-2 py-0.5 text-xs font-semibold transition hover:opacity-80"
                        style={{ color: accent, borderColor: `${accent}40`, backgroundColor: `${accent}10` }}
                      >
                        {common.subjects[s]}
                      </Link>
                    );
                  })}
                </p>
              )}
            </>
          ) : (
            <p>{copy.emptyShared}</p>
          )}
        </div>
      ) : shown.length === 0 ? (
        <p className="rounded-[10px] border border-dashed border-[#d8d8d8] bg-white/70 p-6 text-center text-sm text-[#5a5a5a]">{copy.noMatch}</p>
      ) : tab === "mine" ? (
        <ul className={GRID}>
          {mine.map((item) => (
            <AppHubOwnCard
              key={item.id}
              item={item}
              onOpen={() => open(item)}
              onShare={() => setShareItem(item)}
              onDelete={() => {
                setDeleteError(null);
                setDeleteItem(item);
              }}
            />
          ))}
        </ul>
      ) : (
        <ul className={GRID}>
          {shared.map((item) => (
            <AppHubSharedCard key={item.id} item={item} onOpen={() => open(item)} />
          ))}
        </ul>
      )}

      {shareItem && (
        <AppShareControlDialog
          appId={shareItem.id}
          appTitle={shareItem.title}
          onClose={() => setShareItem(null)}
          onSaved={(res) => patchShared(shareItem.id, res)}
        />
      )}

      <Dialog open={!!deleteItem} onOpenChange={(o) => !o && !deleting && setDeleteItem(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{copy.deleteTitle}</DialogTitle>
            <DialogDescription>{copy.deleteBody}</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <p className="rounded-lg bg-muted px-3 py-2 text-sm font-medium">{deleteItem?.title}</p>
            {deleteError && (
              <p role="alert" className="mt-3 text-sm text-destructive">
                {deleteError}
              </p>
            )}
          </DialogBody>
          <DialogFooter className="flex-row justify-end gap-2">
            <Button variant="outline" disabled={deleting} onClick={() => setDeleteItem(null)}>
              {copy.cancel}
            </Button>
            <Button variant="destructive" disabled={deleting} onClick={() => void confirmDelete()}>
              {deleting && <Loader2 className="size-4 animate-spin" />}
              {deleting ? copy.deleting : copy.delete}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
