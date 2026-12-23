"use client";

import { useEffect, useState } from "react";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogBody,
  DialogFooter,
} from "@/components/ui/dialog";
import { SUBJECTS, subjectAccent, type SubjectValue } from "@/lib/subjects";
import { StatusBadge, SubjectBadgeList } from "@/components/admin/badges";
import {
  DEFAULT_CLOSED_TOPIC_KEYS,
  SUBJECT_TOPICS,
  effectiveDisabledTopics,
  topicKey,
} from "@/lib/topics";
import { basePath } from "@/lib/utils";
import { SchoolSharePolicyFields } from "@/components/admin/SchoolSharePolicyFields";
import { DEFAULT_SHARE_POLICY, type SchoolSharePolicy } from "@/lib/share-control";

interface SchoolRow {
  id: string;
  name: string;
  code: string;
  enabledSubjects: string[];
  /** `subject:topic` keys this school has closed. Everything else is open. */
  disabledTopics: string[];
  /** Default-closed (測試中) topics opened for this school. */
  enabledTopics: string[];
  active: boolean;
  /** Resolved by the API (defaults for missing fields). */
  appSharePolicy?: SchoolSharePolicy;
  userCount: number;
}

export default function SchoolsPage() {
  const [schools, setSchools] = useState<SchoolRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<SchoolRow | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // form state
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [subjects, setSubjects] = useState<string[]>([]);
  // Stored as a blocklist to match the database: an empty list means every topic
  // of the enabled subjects is open.
  const [disabledTopics, setDisabledTopics] = useState<string[]>([]);
  // The exception: 測試中 topics are closed unless listed here.
  const [enabledTopics, setEnabledTopics] = useState<string[]>([]);
  const [active, setActive] = useState(true);
  const [sharePolicy, setSharePolicy] = useState<SchoolSharePolicy>({ ...DEFAULT_SHARE_POLICY });
  const closedTopics = effectiveDisabledTopics(disabledTopics, enabledTopics);

  async function load() {
    setLoading(true);
    try {
      const res = await fetch(`${basePath}/api/admin/schools`);
      setSchools(res.ok ? await res.json() : []);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  function openCreate() {
    setEditing(null);
    setName("");
    setCode("");
    // A new school starts with every subject and every released topic open;
    // 測試中 topics stay closed until ticked.
    setSubjects(SUBJECTS.map((s) => s.value));
    setDisabledTopics([]);
    setEnabledTopics([]);
    setActive(true);
    setError(null);
    setDialogOpen(true);
  }

  function openEdit(s: SchoolRow) {
    setEditing(s);
    setName(s.name);
    setCode(s.code);
    setSubjects(s.enabledSubjects);
    setDisabledTopics(s.disabledTopics ?? []);
    setEnabledTopics(s.enabledTopics ?? []);
    setActive(s.active);
    setSharePolicy(s.appSharePolicy ?? { ...DEFAULT_SHARE_POLICY });
    setError(null);
    setDialogOpen(true);
  }

  function toggleSubject(value: string) {
    setSubjects((prev) =>
      prev.includes(value) ? prev.filter((s) => s !== value) : [...prev, value]
    );
  }

  function toggleTopic(subject: string, topic: string) {
    const key = topicKey(subject, topic);
    // A 測試中 topic is opened through the allowlist; any other topic is closed
    // through the blocklist.
    const setList = DEFAULT_CLOSED_TOPIC_KEYS.includes(key) ? setEnabledTopics : setDisabledTopics;
    setList((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  }

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const isEdit = Boolean(editing);
      const url = isEdit
        ? `${basePath}/api/admin/schools/${editing!.id}`
        : `${basePath}/api/admin/schools`;
      const res = await fetch(url, {
        method: isEdit ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          code,
          enabledSubjects: subjects,
          disabledTopics,
          enabledTopics,
          active,
          // The share policy is edited on existing schools only.
          ...(isEdit ? { appSharePolicy: sharePolicy } : {}),
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error ?? "儲存失敗");
        return;
      }
      setDialogOpen(false);
      await load();
    } finally {
      setSaving(false);
    }
  }

  async function remove(s: SchoolRow) {
    if (!confirm(`確定刪除「${s.name}」？此操作無法復原。`)) return;
    const res = await fetch(`${basePath}/api/admin/schools/${s.id}`, { method: "DELETE" });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      alert(data.error ?? "刪除失敗");
      return;
    }
    await load();
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">學校管理</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            建立學校，並設定該校開通的科目與主題。
          </p>
        </div>
        <Button onClick={openCreate}>
          <Plus className="size-4" /> 新增學校
        </Button>
      </div>

      {loading ? (
        <div className="flex justify-center py-16">
          <Loader2 className="size-6 animate-spin text-muted-foreground" />
        </div>
      ) : schools.length === 0 ? (
        <p className="rounded-md border border-dashed py-16 text-center text-sm text-muted-foreground">
          尚未建立任何學校。
        </p>
      ) : (
        <div className="overflow-hidden rounded-lg border bg-background">
          <Table>
            <TableHeader>
              <TableRow className="bg-muted/50 hover:bg-muted/50">
                <TableHead className="px-4">學校</TableHead>
                <TableHead className="px-4">代碼</TableHead>
                <TableHead className="px-4">開通科目</TableHead>
                <TableHead className="px-4">使用者</TableHead>
                <TableHead className="px-4">狀態</TableHead>
                <TableHead className="px-4" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {schools.map((s) => (
                <TableRow key={s.id}>
                  <TableCell className="px-4 py-3 font-medium">{s.name}</TableCell>
                  <TableCell className="px-4 py-3 text-muted-foreground">{s.code}</TableCell>
                  <TableCell className="px-4 py-3">
                    <div className="flex flex-wrap gap-1">
                      <SubjectBadgeList subjects={s.enabledSubjects} />
                      {(s.disabledTopics?.length ?? 0) > 0 && (
                        <Badge
                          variant="outline"
                          className="border-amber-300 bg-amber-100 text-amber-700"
                        >
                          已關閉 {s.disabledTopics.length} 個主題
                        </Badge>
                      )}
                      {(() => {
                        const testing = (s.enabledTopics ?? []).filter((k) =>
                          DEFAULT_CLOSED_TOPIC_KEYS.includes(k),
                        );
                        return testing.length > 0 ? (
                          <Badge
                            variant="outline"
                            className="border-sky-300 bg-sky-100 text-sky-700"
                          >
                            已開放 {testing.length} 個測試主題
                          </Badge>
                        ) : null;
                      })()}
                    </div>
                  </TableCell>
                  <TableCell className="px-4 py-3 font-medium tabular-nums">
                    {s.userCount}
                  </TableCell>
                  <TableCell className="px-4 py-3">
                    <StatusBadge active={s.active} />
                  </TableCell>
                  <TableCell className="px-4 py-3">
                    <div className="flex justify-end gap-2">
                      <Button variant="outline" size="sm" onClick={() => openEdit(s)}>
                        編輯
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        onClick={() => remove(s)}
                        aria-label="刪除"
                      >
                        <Trash2 className="size-4 text-destructive" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editing ? "編輯學校" : "新增學校"}</DialogTitle>
          </DialogHeader>

          <DialogBody className="space-y-4">
            <div className="space-y-2">
              <Label>學校名稱</Label>
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="例如：聖保羅書院" />
            </div>
            <div className="space-y-2">
              <Label>學校代碼</Label>
              <Input
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="例如：spc（建立後不可更改）"
                disabled={Boolean(editing)}
              />
            </div>
            <div className="space-y-2">
              <Label>開通科目</Label>
              <div className="flex flex-wrap gap-2">
                {SUBJECTS.map((s) => {
                  const on = subjects.includes(s.value);
                  const accent = subjectAccent(s.value);
                  return (
                    <button
                      key={s.value}
                      type="button"
                      onClick={() => toggleSubject(s.value)}
                      aria-pressed={on}
                      className={
                        "rounded-md border px-3 py-1.5 text-sm font-medium transition-colors " +
                        (on ? "" : "text-muted-foreground hover:bg-muted")
                      }
                      // Each subject in its own colour, matching the badge it
                      // will produce in the table and the pupil-facing tile.
                      style={
                        on
                          ? {
                              backgroundColor: `${accent}1f`,
                              borderColor: accent,
                              color: accent,
                            }
                          : undefined
                      }
                    >
                      {s.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Topics are listed only for the subjects this school holds, since a
                closed subject already hides everything inside it. */}
            {subjects.length > 0 && (
              <div className="space-y-2">
                <Label>開放主題</Label>
                <p className="text-xs text-muted-foreground">
                  取消勾選的主題不會在該科目頁面出現，學生和老師也無法直接開啟。標有「測試中」的主題預設關閉，只有在這裏開啟的學校才看得到。
                </p>
                <div className="max-h-64 space-y-3 overflow-y-auto rounded-md border p-3">
                  {SUBJECTS.filter((s) => subjects.includes(s.value)).map((s) => {
                    const accent = subjectAccent(s.value);
                    return (
                      <div key={s.value} className="space-y-1.5">
                        {/* Subject heading carries a dot in its accent, so a long
                            topic list stays visually grouped by subject. */}
                        <p
                          className="flex items-center gap-1.5 text-xs font-semibold"
                          style={{ color: accent }}
                        >
                          <span
                            aria-hidden
                            className="size-2 rounded-full"
                            style={{ backgroundColor: accent }}
                          />
                          {s.label}
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {(SUBJECT_TOPICS[s.value as SubjectValue] ?? []).map((t) => {
                            const on = !closedTopics.includes(topicKey(s.value, t.key));
                            return (
                              <button
                                key={t.key}
                                type="button"
                                onClick={() => toggleTopic(s.value, t.key)}
                                aria-pressed={on}
                                className={
                                  "rounded-md border px-2.5 py-1 text-xs font-medium transition-colors " +
                                  (on
                                    ? ""
                                    : "text-muted-foreground line-through hover:bg-muted")
                                }
                                style={
                                  on
                                    ? {
                                        backgroundColor: `${accent}1a`,
                                        borderColor: `${accent}80`,
                                        color: accent,
                                      }
                                    : undefined
                                }
                              >
                                {t.label}
                                {t.defaultClosed && (
                                  <span className="ml-1 rounded bg-sky-100 px-1 text-[10px] font-semibold text-sky-700 inline-block">
                                    測試中
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="flex items-center gap-2">
              <Switch
                id="school-active"
                checked={active}
                onCheckedChange={(checked) => setActive(checked)}
              />
              <Label htmlFor="school-active">啟用學校</Label>
            </div>

            {editing && <SchoolSharePolicyFields value={sharePolicy} onChange={setSharePolicy} />}

            {error && <p className="text-sm text-destructive">{error}</p>}
          </DialogBody>

          <DialogFooter className="flex-row justify-end gap-2">
            <Button variant="outline" onClick={() => setDialogOpen(false)}>
              取消
            </Button>
            <Button onClick={save} disabled={saving}>
              {saving && <Loader2 className="size-4 animate-spin" />}
              儲存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
