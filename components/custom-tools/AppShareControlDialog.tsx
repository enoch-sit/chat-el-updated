"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Loader2, Save, X } from "lucide-react";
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
import { ShareStateBadge } from "@/components/app-hub/ShareStateBadge";
import { API_ERROR_COPY, apiErrorMessage, errorCodeOf } from "@/components/app-hub/api-error-copy";
import { SHARE_DIALOG_COPY } from "@/components/custom-tools/share/share-copy";
import { fromLocalInputValue, toLocalInputValue } from "@/components/custom-tools/share/datetime";
import {
  effectiveAudience,
  effectiveShareState,
  type ShareSettingsResponse,
} from "@/lib/share-control";
import { basePath } from "@/lib/utils";

const sameSet = (a: Iterable<string>, b: Iterable<string>) => {
  const sa = new Set(a);
  const sb = new Set(b);
  return sa.size === sb.size && [...sa].every((x) => sb.has(x));
};

function Row({
  id,
  label,
  help,
  checked,
  disabled,
  onChange,
  note,
}: {
  id: string;
  label: string;
  help?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (on: boolean) => void;
  note?: string | null;
}) {
  return (
    <div className="rounded-[8px] border border-[#e5e5e5] bg-white px-3 py-2.5">
      <div className="flex items-center justify-between gap-3">
        <span id={id} className="text-sm font-medium text-[#080808]">
          {label}
        </span>
        <Switch aria-labelledby={id} checked={checked} disabled={disabled} onCheckedChange={(on) => onChange(on)} />
      </div>
      {help && <p className="mt-1 text-xs leading-relaxed text-[#5a5a5a]">{help}</p>}
      {note && <p className="mt-1 text-xs leading-relaxed text-[#92400e]">{note}</p>}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-xs font-semibold tracking-wide text-[#5a5a5a]">{title}</h3>
      {children}
    </section>
  );
}

/**
 * Every share control of one saved 老師自訂工具 app: pupils and classes,
 * colleagues, pause, the sharing window and the speech / logging switches,
 * with the owner's school policy applied. Used by the Teacher App Hub, the
 * Workspace and the sidebar. Mount it only while open.
 */
export function AppShareControlDialog({
  appId,
  appTitle,
  onClose,
  onSaved,
}: {
  appId: string;
  appTitle: string;
  onClose: () => void;
  onSaved: (res: ShareSettingsResponse) => void;
}) {
  const copy = useCopy(SHARE_DIALOG_COPY);
  const errors = useCopy(API_ERROR_COPY);
  const url = `${basePath}/api/custom-tools/${encodeURIComponent(appId)}/share`;
  const [loaded, setLoaded] = useState<ShareSettingsResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [studentsOn, setStudentsOn] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [colleaguesOn, setColleaguesOn] = useState(false);
  const [paused, setPaused] = useState(false);
  const [starts, setStarts] = useState("");
  const [ends, setEnds] = useState("");
  const [speechOn, setSpeechOn] = useState(true);
  const [loggingOn, setLoggingOn] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(url, { credentials: "include", cache: "no-store" });
        if (!res.ok) throw new Error(apiErrorMessage(errors, await errorCodeOf(res)));
        const body = (await res.json()) as ShareSettingsResponse;
        if (cancelled) return;
        setLoaded(body);
        setStudentsOn(body.sharedWithStudents);
        setSelected(new Set(body.selectedClassIds));
        setColleaguesOn(body.sharedWithColleagues);
        setPaused(body.sharePaused);
        setStarts(toLocalInputValue(body.shareStartsAt));
        setEnds(toLocalInputValue(body.shareEndsAt));
        setSpeechOn(body.speechEnabled);
        setLoggingOn(body.customLoggingEnabled);
      } catch (err) {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : copy.loadFailed);
      }
    })();
    return () => {
      cancelled = true;
    };
    // Load once per opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appId]);

  const policy = loaded?.sharePolicy;
  const classIds = useMemo(() => (loaded ? loaded.classes.map((c) => c.id) : []), [loaded]);
  const startsIso = fromLocalInputValue(starts);
  const endsIso = fromLocalInputValue(ends);

  const preview = useMemo(() => {
    if (!loaded || !policy) return null;
    const audience = effectiveAudience(
      {
        sharedWithStudents: studentsOn,
        sharedClassIds: studentsOn ? [...selected] : loaded.sharedClassIds,
        sharedWithColleagues: colleaguesOn,
      },
      policy,
      // Under own_classes the listed classes are exactly the owner's.
      classIds,
    );
    return effectiveShareState(audience, {
      sharePaused: paused,
      shareStartsAt: startsIso ? new Date(startsIso) : null,
      shareEndsAt: endsIso ? new Date(endsIso) : null,
      speechEnabled: speechOn,
      customLoggingEnabled: loggingOn,
    });
  }, [loaded, policy, studentsOn, selected, colleaguesOn, paused, startsIso, endsIso, speechOn, loggingOn, classIds]);

  /** Only changed fields, so an unchanged value the policy now disallows is never "turned on". */
  function changes(): Record<string, unknown> {
    if (!loaded) return {};
    const body: Record<string, unknown> = {};
    const classesChanged = studentsOn && !sameSet(selected, loaded.sharedClassIds);
    if (studentsOn !== loaded.sharedWithStudents || classesChanged) {
      body.sharedWithStudents = studentsOn;
      if (studentsOn) body.classIds = [...selected];
    }
    if (colleaguesOn !== loaded.sharedWithColleagues) body.sharedWithColleagues = colleaguesOn;
    if (paused !== loaded.sharePaused) body.paused = paused;
    // Compared at the input's minute precision, so an untouched field is not sent.
    if (starts !== toLocalInputValue(loaded.shareStartsAt)) body.startsAt = startsIso;
    if (ends !== toLocalInputValue(loaded.shareEndsAt)) body.endsAt = endsIso;
    if (speechOn !== loaded.speechEnabled) body.speechEnabled = speechOn;
    if (loggingOn !== loaded.customLoggingEnabled) body.customLoggingEnabled = loggingOn;
    return body;
  }

  async function save() {
    const body = changes();
    if (Object.keys(body).length === 0) {
      onClose();
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(url, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        setError(apiErrorMessage(errors, await errorCodeOf(res)));
        return;
      }
      onSaved((await res.json()) as ShareSettingsResponse);
      onClose();
    } catch {
      setError(errors.fallback);
    } finally {
      setSaving(false);
    }
  }

  const studentsBlocked = !!policy && policy.studentShareScope === "disabled";
  const colleaguesBlocked = !!policy && !policy.allowColleagueShare;
  const loggingBlocked = !!policy && !policy.allowCustomLogging;
  const allSelected = classIds.length > 0 && classIds.every((id) => selected.has(id));
  const needClass = studentsOn && selected.size === 0;

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader className="pr-8">
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription>{copy.description}</DialogDescription>
          {appTitle && (
            <p className="mt-2 line-clamp-2 rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] px-3 py-2 text-sm font-medium text-[#080808]">
              {appTitle}
            </p>
          )}
        </DialogHeader>
        <DialogBody className="space-y-4 pb-2">
          {!loaded && !loadError && (
            <p className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              {copy.loading}
            </p>
          )}
          {loadError && (
            <p className="rounded-[8px] border border-[#fecaca] bg-[#fef2f2] px-3 py-2 text-sm text-[#b91c1c]">{loadError}</p>
          )}
          {loaded && policy && (
            <>
              {loaded.policyRestricted && (
                <p className="rounded-[8px] border border-[#fde68a] bg-[#fffbeb] px-3 py-2 text-xs leading-relaxed text-[#92400e]">
                  {copy.policyRestricted}
                </p>
              )}
              <Section title={copy.pupils}>
                <Row
                  id="share-pupils"
                  label={copy.pupilsSwitch}
                  checked={studentsOn}
                  disabled={studentsBlocked && !loaded.sharedWithStudents}
                  onChange={setStudentsOn}
                  help={
                    studentsBlocked
                      ? copy.policyStudentsDisabled
                      : policy.studentShareScope === "own_classes"
                        ? copy.policyOwnClasses
                        : undefined
                  }
                  note={studentsBlocked && studentsOn ? copy.inactiveUnderPolicy : null}
                />
                {studentsOn &&
                  (loaded.classes.length === 0 ? (
                    <p className="rounded-[8px] border border-[#e5e5e5] bg-[#fafafa]/60 px-3 py-2.5 text-sm text-[#5a5a5a]">
                      {copy.noClasses}
                    </p>
                  ) : (
                    <div className="flex flex-col gap-2.5 rounded-[8px] border border-[#e5e5e5] bg-[#fafafa]/60 p-3">
                      <div className="flex items-center justify-between text-xs text-[#5a5a5a]">
                        <span className="tabular-nums">{copy.selectedCount(selected.size)}</span>
                        <button
                          type="button"
                          className="rounded-[4px] px-1 font-medium text-[#146ef5] hover:underline focus-visible:outline-2 focus-visible:outline-[#146ef5]"
                          onClick={() => setSelected(allSelected ? new Set() : new Set(classIds))}
                        >
                          {allSelected ? copy.selectNone : copy.selectAll}
                        </button>
                      </div>
                      <ul className="grid grid-cols-2 gap-2 min-[400px]:grid-cols-3 sm:grid-cols-4">
                        {loaded.classes.map((c) => (
                          <li key={c.id}>
                            <label className="flex h-9 cursor-pointer items-center gap-2 rounded-[6px] border border-[#e5e5e5] bg-white px-2.5 transition-colors hover:bg-[#f7f7f7] has-[:checked]:border-[#93c5fd] has-[:checked]:bg-[#eff6ff]">
                              <input
                                type="checkbox"
                                checked={selected.has(c.id)}
                                onChange={(e) =>
                                  setSelected((prev) => {
                                    const next = new Set(prev);
                                    if (e.target.checked) next.add(c.id);
                                    else next.delete(c.id);
                                    return next;
                                  })
                                }
                                className="size-4 shrink-0 accent-[#146ef5]"
                              />
                              <span className="truncate text-sm font-medium">{c.name}</span>
                            </label>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
              </Section>
              <Section title={copy.colleagues}>
                <Row
                  id="share-colleagues"
                  label={copy.colleaguesSwitch}
                  checked={colleaguesOn}
                  disabled={colleaguesBlocked && !loaded.sharedWithColleagues}
                  onChange={setColleaguesOn}
                  help={colleaguesBlocked ? copy.policyColleaguesDisabled : undefined}
                  note={colleaguesBlocked && colleaguesOn ? copy.inactiveUnderPolicy : null}
                />
              </Section>
              <Section title={copy.pause}>
                <Row id="share-paused" label={copy.pauseSwitch} checked={paused} onChange={setPaused} />
              </Section>
              <Section title={copy.window}>
                <div className="flex flex-col gap-2.5 rounded-[8px] border border-[#e5e5e5] bg-[#fafafa]/60 p-3">
                  <div className="grid gap-3 sm:grid-cols-2">
                    {(
                      [
                        ["share-starts", copy.startsAt, starts, setStarts],
                        ["share-ends", copy.endsAt, ends, setEnds],
                      ] as const
                    ).map(([id, label, value, set]) => (
                      <div key={id} className="flex min-w-0 flex-col gap-1">
                        <label htmlFor={id} className="text-xs font-medium text-[#3a3a3a]">
                          {label}
                        </label>
                        <div className="flex items-center gap-1.5">
                          <input
                            id={id}
                            type="datetime-local"
                            value={value}
                            onChange={(e) => set(e.target.value)}
                            className="h-9 min-w-0 flex-1 rounded-[6px] border border-[#d8d8d8] bg-white px-2 text-sm text-[#080808] focus-visible:outline-2 focus-visible:outline-[#146ef5]"
                          />
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            disabled={!value}
                            onClick={() => set("")}
                            className="size-9 shrink-0 rounded-[6px] text-[#5a5a5a] hover:bg-white hover:text-[#080808]"
                            title={copy.clear}
                          >
                            <X className="size-4" />
                            <span className="sr-only">{copy.clear}</span>
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                  <p className="text-xs leading-relaxed text-[#5a5a5a]">{copy.windowHelp}</p>
                </div>
              </Section>
              <Section title={copy.runtime}>
                <Row id="share-speech" label={copy.speechSwitch} help={copy.speechHelp} checked={speechOn} onChange={setSpeechOn} />
                <Row
                  id="share-logging"
                  label={copy.loggingSwitch}
                  help={loggingBlocked ? copy.policyLoggingDisabled : copy.loggingHelp}
                  checked={loggingOn}
                  disabled={loggingBlocked && !loaded.customLoggingEnabled}
                  onChange={setLoggingOn}
                  note={loggingBlocked && loggingOn ? copy.inactiveUnderPolicy : null}
                />
              </Section>
            </>
          )}
        </DialogBody>
        {error && (
          <p role="alert" className="rounded-[8px] border border-[#fecaca] bg-[#fef2f2] px-3 py-2 text-sm text-[#b91c1c]">
            {error}
          </p>
        )}
        <DialogFooter className="flex-row flex-wrap items-center justify-end gap-2 border-t border-[#ececec] pt-4">
          {preview && (
            <p className="mr-auto flex items-center gap-2 text-xs font-medium text-[#5a5a5a]">
              {copy.preview}
              <ShareStateBadge state={preview} startsAt={startsIso} endsAt={endsIso} />
            </p>
          )}
          <Button
            type="button"
            variant="outline"
            disabled={saving}
            onClick={onClose}
            className="rounded-[6px] border-[#d8d8d8] bg-white text-[#080808] hover:bg-[#f7f7f7]"
          >
            {loaded ? copy.cancel : copy.close}
          </Button>
          {loaded && (
            <Button
              type="button"
              disabled={saving || needClass}
              onClick={() => void save()}
              className="rounded-[6px] bg-[#146ef5] text-white hover:bg-[#0055d4]"
            >
              {saving ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
              {saving ? copy.saving : copy.save}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
