"use client";

import { useEffect, useState } from "react";
import { Loader2, Plus, Search, X } from "lucide-react";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { AppAudienceRole, AppTargetKind } from "@/lib/custom-tools";
import { basePath } from "@/lib/utils";

/** One target as edited here; `roles` is ignored for users. */
interface Target {
  kind: AppTargetKind;
  id: string;
  roles: AppAudienceRole[];
  label: string;
  schoolName?: string;
  missing?: boolean;
}

interface AssignmentsBody {
  assignments: Target[];
  warnings: string[];
}

interface SchoolRow {
  id: string;
  name: string;
}

interface ClassRow {
  id: string;
  name: string;
  academicYear: string;
  active: boolean;
}

interface UserRow {
  id: string;
  username: string;
  displayName?: string;
  role: string;
  schoolName: string | null;
}

const KIND_LABELS: Record<AppTargetKind, string> = { school: "學校", class: "班別", user: "用戶" };
const ROLE_OPTIONS: { value: AppAudienceRole; label: string }[] = [
  { value: "teacher", label: "老師" },
  { value: "student", label: "學生" },
];
const BOTH_ROLES: AppAudienceRole[] = ["teacher", "student"];

/**
 * 指派 for one HTML 應用 (admin only): who sees the app besides its creator's
 * own sharing. Schools and classes take 老師 / 學生 checkboxes; a user target
 * always means that one account. Saves the whole list with PUT and shows the
 * API's `warnings` (targets whose school has the subject or topic closed) and
 * `invalid` ids.
 */
export function AppAssignmentDialog({
  toolId,
  toolTitle,
  onClose,
  onSaved,
}: {
  toolId: string;
  toolTitle: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const url = `${basePath}/api/custom-tools/${encodeURIComponent(toolId)}/assignments`;
  const [targets, setTargets] = useState<Target[] | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [invalid, setInvalid] = useState<{ kind: string; id: string }[]>([]);
  const [saving, setSaving] = useState(false);

  const [schools, setSchools] = useState<SchoolRow[]>([]);
  const [schoolPick, setSchoolPick] = useState("");
  const [classSchool, setClassSchool] = useState("");
  const [classes, setClasses] = useState<ClassRow[]>([]);
  const [classPick, setClassPick] = useState("");
  const [userQuery, setUserQuery] = useState("");
  const [userResults, setUserResults] = useState<UserRow[] | null>(null);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(url, { credentials: "include" });
        const body = (await res.json().catch(() => ({}))) as Partial<AssignmentsBody> & { error?: string };
        if (cancelled) return;
        if (!res.ok) {
          setTargets([]);
          setError(body.error ?? "未能載入指派");
          return;
        }
        setTargets(body.assignments ?? []);
        setWarnings(body.warnings ?? []);
      } catch {
        if (cancelled) return;
        setTargets([]);
        setError("未能載入指派");
      }
    })();
    fetch(`${basePath}/api/admin/schools`)
      .then((r) => (r.ok ? r.json() : []))
      .then((rows: SchoolRow[]) => !cancelled && setSchools(rows))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [url]);

  useEffect(() => {
    setClassPick("");
    if (!classSchool) {
      setClasses([]);
      return;
    }
    let cancelled = false;
    fetch(`${basePath}/api/admin/classes?school=${encodeURIComponent(classSchool)}`)
      .then((r) => (r.ok ? r.json() : []))
      .then((rows: ClassRow[]) => !cancelled && setClasses(rows))
      .catch(() => !cancelled && setClasses([]));
    return () => {
      cancelled = true;
    };
  }, [classSchool]);

  const has = (kind: AppTargetKind, id: string) => !!targets?.some((t) => t.kind === kind && t.id === id);

  function add(target: Target) {
    if (has(target.kind, target.id)) return;
    setTargets((prev) => [...(prev ?? []), target]);
  }

  function removeTarget(kind: AppTargetKind, id: string) {
    setTargets((prev) => (prev ?? []).filter((t) => !(t.kind === kind && t.id === id)));
  }

  function toggleRole(kind: AppTargetKind, id: string, role: AppAudienceRole, on: boolean) {
    setTargets((prev) =>
      (prev ?? []).map((t) => {
        if (t.kind !== kind || t.id !== id) return t;
        const roles = on ? [...new Set([...t.roles, role])] : t.roles.filter((r) => r !== role);
        // A school or class target needs at least one role.
        return roles.length === 0 ? t : { ...t, roles: BOTH_ROLES.filter((r) => roles.includes(r)) };
      }),
    );
  }

  async function searchUsers() {
    const q = userQuery.trim();
    if (!q) return;
    setSearching(true);
    try {
      const res = await fetch(`${basePath}/api/admin/users?q=${encodeURIComponent(q)}&pageSize=20`);
      const body = (await res.json().catch(() => ({}))) as { items?: UserRow[] };
      setUserResults(res.ok ? (body.items ?? []) : []);
    } catch {
      setUserResults([]);
    } finally {
      setSearching(false);
    }
  }

  async function save() {
    if (!targets) return;
    setSaving(true);
    setError(null);
    setInvalid([]);
    try {
      const res = await fetch(url, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          assignments: targets.map((t) =>
            t.kind === "user" ? { kind: t.kind, id: t.id } : { kind: t.kind, id: t.id, roles: t.roles },
          ),
        }),
      });
      const body = (await res.json().catch(() => ({}))) as Partial<AssignmentsBody> & {
        error?: string;
        invalid?: { kind: string; id: string }[];
      };
      if (!res.ok) {
        setError(body.error ?? "儲存失敗");
        setInvalid(body.invalid ?? []);
        return;
      }
      setTargets(body.assignments ?? []);
      setWarnings(body.warnings ?? []);
      onSaved();
      // Keep the dialog open when there are warnings, so the admin reads them.
      if ((body.warnings ?? []).length === 0) onClose();
    } catch {
      setError("儲存失敗");
    } finally {
      setSaving(false);
    }
  }

  const loading = targets === null;
  const isInvalid = (t: Target) => invalid.some((i) => i.kind === t.kind && i.id.toLowerCase() === t.id.toLowerCase());

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>指派應用</DialogTitle>
          <DialogDescription>
            指派後，所選學校或班別的老師／學生，或所選用戶，可以在該科的「老師自訂工具」開啟這個應用（學校須已開通該科及此課題）。
          </DialogDescription>
        </DialogHeader>

        <DialogBody className="space-y-5">
          <p className="line-clamp-2 rounded-lg bg-muted px-3 py-2 text-sm font-medium text-foreground">{toolTitle}</p>

          {/* ── Current targets ─────────────────────────────────────────── */}
          <section className="space-y-2">
            <h3 className="text-sm font-semibold">已指派</h3>
            {loading ? (
              <p className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" /> 載入中…
              </p>
            ) : targets.length === 0 ? (
              <p className="py-2 text-sm text-muted-foreground">尚未指派任何對象。</p>
            ) : (
              <ul className="max-h-[30vh] space-y-1.5 overflow-y-auto">
                {targets.map((t) => (
                  <li
                    key={`${t.kind}:${t.id}`}
                    className={`flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-sm ${
                      isInvalid(t) ? "border-destructive bg-destructive/5" : ""
                    }`}
                  >
                    <span className="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                      {KIND_LABELS[t.kind]}
                    </span>
                    <span className="font-medium">{t.label}</span>
                    {t.schoolName && <span className="text-xs text-muted-foreground">{t.schoolName}</span>}
                    {t.missing && <span className="text-xs text-destructive">（已不存在）</span>}
                    <span className="ml-auto flex items-center gap-3">
                      {t.kind !== "user" &&
                        ROLE_OPTIONS.map((r) => (
                          <label key={r.value} className="flex cursor-pointer items-center gap-1 text-xs">
                            <input
                              type="checkbox"
                              className="size-3.5 accent-[#146ef5]"
                              checked={t.roles.includes(r.value)}
                              onChange={(e) => toggleRole(t.kind, t.id, r.value, e.target.checked)}
                            />
                            {r.label}
                          </label>
                        ))}
                      <button
                        type="button"
                        aria-label="移除"
                        title="移除"
                        onClick={() => removeTarget(t.kind, t.id)}
                        className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                      >
                        <X className="size-4" />
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* ── Add a school ────────────────────────────────────────────── */}
          <section className="space-y-2">
            <h3 className="text-sm font-semibold">學校</h3>
            <div className="flex flex-wrap items-center gap-2">
              <Select value={schoolPick} onValueChange={(v) => setSchoolPick((v as string) ?? "")}>
                <SelectTrigger className="h-9 w-56">
                  <SelectValue placeholder="選擇學校">
                    {(v) => schools.find((s) => s.id === v)?.name ?? "選擇學校"}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {schools.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={loading || !schoolPick || has("school", schoolPick)}
                onClick={() => {
                  const s = schools.find((x) => x.id === schoolPick);
                  if (s) add({ kind: "school", id: s.id, roles: BOTH_ROLES, label: s.name });
                  setSchoolPick("");
                }}
              >
                <Plus className="size-4" /> 加入
              </Button>
            </div>
          </section>

          {/* ── Add a class ─────────────────────────────────────────────── */}
          <section className="space-y-2">
            <h3 className="text-sm font-semibold">班別</h3>
            <div className="flex flex-wrap items-center gap-2">
              <Select value={classSchool} onValueChange={(v) => setClassSchool((v as string) ?? "")}>
                <SelectTrigger className="h-9 w-48">
                  <SelectValue placeholder="先選學校">
                    {(v) => schools.find((s) => s.id === v)?.name ?? "先選學校"}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {schools.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={classPick} onValueChange={(v) => setClassPick((v as string) ?? "")}>
                <SelectTrigger className="h-9 w-48" disabled={!classSchool}>
                  <SelectValue placeholder="選擇班別">
                    {(v) => {
                      const c = classes.find((x) => x.id === v);
                      return c ? `${c.name} ${c.academicYear}` : "選擇班別";
                    }}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {classes.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.name} {c.academicYear}
                      {!c.active && "（停用）"}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={loading || !classPick || has("class", classPick)}
                onClick={() => {
                  const c = classes.find((x) => x.id === classPick);
                  const s = schools.find((x) => x.id === classSchool);
                  if (c) {
                    add({
                      kind: "class",
                      id: c.id,
                      roles: BOTH_ROLES,
                      label: `${c.name} ${c.academicYear}`,
                      schoolName: s?.name,
                    });
                  }
                  setClassPick("");
                }}
              >
                <Plus className="size-4" /> 加入
              </Button>
            </div>
          </section>

          {/* ── Add a user ──────────────────────────────────────────────── */}
          <section className="space-y-2">
            <h3 className="text-sm font-semibold">用戶</h3>
            <form
              className="flex flex-wrap items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void searchUsers();
              }}
            >
              <Input
                value={userQuery}
                onChange={(e) => setUserQuery(e.target.value)}
                placeholder="搜尋用戶名稱或顯示名稱"
                className="h-9 w-64"
              />
              <Button type="submit" variant="outline" size="sm" disabled={searching || !userQuery.trim()}>
                {searching ? <Loader2 className="size-4 animate-spin" /> : <Search className="size-4" />} 搜尋
              </Button>
            </form>
            {userResults !== null &&
              (userResults.length === 0 ? (
                <p className="text-sm text-muted-foreground">找不到用戶。</p>
              ) : (
                <ul className="max-h-[24vh] space-y-1 overflow-y-auto">
                  {userResults.map((u) => {
                    const label = `${u.displayName ?? ""} (${u.username})`;
                    return (
                      <li key={u.id} className="flex items-center gap-2 rounded-md border px-3 py-1.5 text-sm">
                        <span className="font-medium">{label}</span>
                        <span className="text-xs text-muted-foreground">
                          {u.role}
                          {u.schoolName ? ` · ${u.schoolName}` : ""}
                        </span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="ml-auto"
                          disabled={loading || has("user", u.id)}
                          onClick={() =>
                            add({
                              kind: "user",
                              id: u.id,
                              roles: BOTH_ROLES,
                              label,
                              schoolName: u.schoolName ?? undefined,
                            })
                          }
                        >
                          <Plus className="size-4" /> {has("user", u.id) ? "已加入" : "加入"}
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              ))}
          </section>

          {warnings.length > 0 && (
            <div className="space-y-1 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              <p className="font-semibold">注意：以下對象目前看不到這個應用</p>
              <ul className="list-disc pl-4">
                {warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            </div>
          )}

          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
              {invalid.length > 0 && `（${invalid.length} 個對象無效，已在上方標示）`}
            </p>
          )}
        </DialogBody>

        <DialogFooter className="flex-row justify-end gap-2">
          <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
            關閉
          </Button>
          <Button type="button" disabled={saving || loading} onClick={() => void save()}>
            {saving && <Loader2 className="size-4 animate-spin" />}
            儲存指派
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
