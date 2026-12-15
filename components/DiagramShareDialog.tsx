"use client";

import { useEffect, useState } from "react";
import { Loader2, Share2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { useCopy } from "@/components/LocaleProvider";
import { defineCopy } from "@/lib/i18n/config";
import { basePath } from "@/lib/utils";

const COPY = defineCopy({
  "zh-Hant": {
    title: "分享給學生",
    description: "選擇哪些班別的學生可以在「圖解記錄」看到這個圖解。可選本校本學年的任何班別。",
    loading: "載入班別中…",
    loadFailed: "未能載入班別，請稍後再試。",
    noClasses: "本學年沒有可分享的班別，請聯絡管理員建立班別。",
    selectAll: "全選",
    selectNone: "全不選",
    selectedCount: (n: number) => `已選 ${n} 班`,
    stopSharing: "取消分享",
    cancel: "取消",
    share: "分享",
    update: "更新分享",
    actionFailed: "更新分享狀態失敗，請稍後再試。",
    colleagues: "分享給本校老師",
  },
  en: {
    title: "Share with pupils",
    description:
      "Choose which classes can see this diagram in their diagram list. You can pick any class at your school this school year.",
    loading: "Loading classes…",
    loadFailed: "Couldn't load the classes. Please try again later.",
    noClasses: "There are no classes to share with this school year. Ask the administrator to set up classes.",
    selectAll: "Select all",
    selectNone: "Select none",
    selectedCount: (n: number) => `${n} selected`,
    stopSharing: "Stop sharing",
    cancel: "Cancel",
    share: "Share",
    update: "Update sharing",
    actionFailed: "Couldn't update sharing. Please try again later.",
    colleagues: "Share with teachers at my school",
  },
});

interface ShareClass {
  id: string;
  name: string;
  academicYear: string;
}

async function errorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const body = (await res.json()) as { error?: string };
    return body.error || fallback;
  } catch {
    return fallback;
  }
}

/**
 * Picks the classes a saved AI 生成圖解 is shared with, or stops sharing it.
 * Mount it only while open, so every opening starts from the saved state.
 *
 * 老師自訂工具 reuses it through `endpoints` and `description`: both GET a
 * `{ classes, selectedClassIds, sharedWithStudents }` body and PATCH
 * `{ sharedWithStudents, classIds }`.
 */
export function DiagramShareDialog({
  toolKey,
  diagramTitle,
  onClose,
  onChanged,
  endpoints,
  description,
  colleagues,
}: {
  toolKey: string;
  diagramTitle?: string | null;
  onClose: () => void;
  onChanged: (sharedWithStudents: boolean) => void;
  /** Defaults to the AI 生成圖解 endpoints under /api/html-content. */
  endpoints?: { load: string; save: string };
  /** Replaces the dialog's explanation, which otherwise talks about 圖解. */
  description?: string;
  /**
   * 老師自訂工具 only: also offer sharing with the other teachers at the
   * creator's school (`sharedWithColleagues` in the GET and PATCH bodies).
   * Without it the dialog sends exactly what it always has.
   */
  colleagues?: { enabled: boolean };
}) {
  const copy = useCopy(COPY);
  const loadUrl =
    endpoints?.load ??
    `${basePath}/api/html-content/share-classes?toolKey=${encodeURIComponent(toolKey)}`;
  const saveUrl = endpoints?.save ?? `${basePath}/api/html-content`;
  const [classes, setClasses] = useState<ShareClass[] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [isShared, setIsShared] = useState(false);
  const withColleagues = !!colleagues?.enabled;
  const [colleaguesOn, setColleaguesOn] = useState(false);
  /** As loaded, so "stop sharing" can tell whether anything is still shared. */
  const [colleaguesSaved, setColleaguesSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(loadUrl, { credentials: "include" });
        if (!res.ok) throw new Error(await errorMessage(res, copy.loadFailed));
        const body = (await res.json()) as {
          classes: ShareClass[];
          selectedClassIds: string[];
          sharedWithStudents: boolean;
          sharedWithColleagues?: boolean;
        };
        if (cancelled) return;
        setClasses(body.classes);
        setSelected(new Set(body.selectedClassIds));
        setIsShared(body.sharedWithStudents);
        setColleaguesOn(!!body.sharedWithColleagues);
        setColleaguesSaved(!!body.sharedWithColleagues);
      } catch (err) {
        if (cancelled) return;
        setClasses([]);
        setError(err instanceof Error ? err.message : copy.loadFailed);
      }
    })();
    return () => {
      cancelled = true;
    };
    // Load once per opening; the copy object only changes with the locale.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toolKey]);

  async function submit(sharedWithStudents: boolean, sharedWithColleagues?: boolean) {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(saveUrl, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          toolKey,
          sharedWithStudents,
          ...(sharedWithStudents ? { classIds: [...selected] } : {}),
          ...(withColleagues && sharedWithColleagues !== undefined ? { sharedWithColleagues } : {}),
        }),
      });
      if (!res.ok) {
        setError(await errorMessage(res, copy.actionFailed));
        return;
      }
      onChanged(sharedWithStudents);
      onClose();
    } catch {
      setError(copy.actionFailed);
    } finally {
      setSaving(false);
    }
  }

  function toggle(id: string, on: boolean) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  const loading = classes === null;
  const allSelected = !!classes && classes.length > 0 && classes.every((c) => selected.has(c.id));
  /** Anything shared now, with pupils or (when offered) with colleagues. */
  const anyShared = isShared || (withColleagues && colleaguesSaved);
  // With the colleague switch, sharing with teachers alone (no class) is allowed.
  const primaryDisabled =
    saving ||
    loading ||
    (withColleagues ? selected.size === 0 && !colleaguesOn && !anyShared : selected.size === 0);

  function submitPrimary() {
    if (withColleagues) void submit(selected.size > 0, colleaguesOn);
    else void submit(true);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription>{description ?? copy.description}</DialogDescription>
        </DialogHeader>

        <DialogBody>
          {diagramTitle && (
            <p className="mb-3 line-clamp-2 rounded-lg bg-muted px-3 py-2 text-sm font-medium text-foreground">
              {diagramTitle}
            </p>
          )}

          {withColleagues && !loading && (
            <div className="mb-3 flex items-center justify-between gap-3 rounded-[4px] border border-[#d8d8d8] px-3 py-2">
              <span id="share-colleagues-label" className="text-sm font-medium">
                {copy.colleagues}
              </span>
              <Switch
                aria-labelledby="share-colleagues-label"
                checked={colleaguesOn}
                onCheckedChange={(on) => setColleaguesOn(on)}
              />
            </div>
          )}

          {loading ? (
            <p className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              {copy.loading}
            </p>
          ) : classes.length === 0 ? (
            !error && <p className="py-4 text-sm text-muted-foreground">{copy.noClasses}</p>
          ) : (
            <>
              <div className="mb-2 flex items-center justify-between text-xs text-muted-foreground">
                <span>{copy.selectedCount(selected.size)}</span>
                <button
                  type="button"
                  className="font-medium text-[#146ef5] hover:underline"
                  onClick={() =>
                    setSelected(allSelected ? new Set() : new Set(classes.map((c) => c.id)))
                  }
                >
                  {allSelected ? copy.selectNone : copy.selectAll}
                </button>
              </div>
              <ul className="grid max-h-[50vh] grid-cols-3 gap-2 overflow-y-auto sm:grid-cols-4">
                {classes.map((c) => (
                  <li key={c.id}>
                    <label className="flex cursor-pointer items-center gap-2 rounded-[4px] border border-[#d8d8d8] px-2.5 py-2 hover:bg-[#f7f7f7]">
                      <input
                        type="checkbox"
                        checked={selected.has(c.id)}
                        onChange={(e) => toggle(c.id, e.target.checked)}
                        className="size-4 accent-[#146ef5]"
                      />
                      <span className="text-sm font-medium">{c.name}</span>
                    </label>
                  </li>
                ))}
              </ul>
            </>
          )}

          {error && <p className="mt-3 text-sm text-destructive">{error}</p>}
        </DialogBody>

        <DialogFooter className="flex-row flex-wrap justify-end gap-2">
          {anyShared && (
            <Button
              type="button"
              variant="ghost"
              disabled={saving}
              onClick={() => void submit(false, false)}
              className="mr-auto rounded-[4px] text-[#b91c1c] hover:bg-[#fee2e2] hover:text-[#b91c1c]"
            >
              {copy.stopSharing}
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            disabled={saving}
            onClick={onClose}
            className="rounded-[4px] border-[#d8d8d8] bg-white text-[#080808] hover:bg-[#f7f7f7]"
          >
            {copy.cancel}
          </Button>
          <Button
            type="button"
            disabled={primaryDisabled}
            onClick={submitPrimary}
            className="rounded-[4px] bg-[#146ef5] text-white hover:bg-[#0055d4]"
          >
            {saving ? <Loader2 className="size-4 animate-spin" /> : <Share2 className="size-4" />}
            {anyShared ? copy.update : copy.share}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
