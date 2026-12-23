"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Loader2, ScrollText, Search, Trash2 } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { AppAssignmentDialog } from "@/components/admin/AppAssignmentDialog";
import { customToolsSessionKey, type CustomToolSummary } from "@/lib/custom-tools";
import { SUBJECTS, SUBJECT_LABELS, subjectAccent } from "@/lib/subjects";
import { basePath } from "@/lib/utils";
import { useCopy } from "@/components/LocaleProvider";
import { defineCopy } from "@/lib/i18n/config";

/** The one new action on this page; its other strings are fixed Chinese. */
const LOGS_COPY = defineCopy({ "zh-Hant": { logs: "記錄" }, en: { logs: "Logs" } });

const ALL = "all";

function formatDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleString("zh-HK", { dateStyle: "medium", timeStyle: "short" });
}

/**
 * HTML 應用: every 老師自訂工具 app across subjects, for admins. 開啟 hands the
 * id to the subject's workspace through the same sessionStorage key it
 * restores on mount; 指派 edits who the app is assigned to.
 */
export default function AdminCustomToolsPage() {
  const router = useRouter();
  const logsCopy = useCopy(LOGS_COPY);
  const [subject, setSubject] = useState<string>(ALL);
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<CustomToolSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [assignTool, setAssignTool] = useState<CustomToolSummary | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${basePath}/api/custom-tools?subject=${encodeURIComponent(subject)}`, {
        credentials: "include",
      });
      const body = (await res.json().catch(() => ({}))) as { items?: CustomToolSummary[]; error?: string };
      if (!res.ok) {
        setItems([]);
        setError(body.error ?? "載入失敗");
        return;
      }
      setItems(body.items ?? []);
    } catch {
      setItems([]);
      setError("載入失敗");
    } finally {
      setLoading(false);
    }
  }, [subject]);

  useEffect(() => {
    void load();
  }, [load]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? items.filter((t) => t.title.toLowerCase().includes(q)) : items;
  }, [items, query]);

  function open(tool: CustomToolSummary) {
    try {
      sessionStorage.setItem(customToolsSessionKey(tool.subject), tool.id);
    } catch {}
    router.push(`/${tool.subject}/custom-tools`);
  }

  async function remove(tool: CustomToolSummary) {
    if (!confirm(`確定刪除應用「${tool.title}」？此操作無法復原。`)) return;
    const res = await fetch(`${basePath}/api/custom-tools/${encodeURIComponent(tool.id)}`, { method: "DELETE" });
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      alert(data.error ?? "刪除失敗");
      return;
    }
    await load();
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">HTML 應用</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          各科「老師自訂工具」的 HTML 應用。可開啟編輯、指派給學校、班別或用戶，或刪除。
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Select value={subject} onValueChange={(v) => setSubject((v as string) || ALL)}>
          <SelectTrigger className="h-9 w-44">
            <SelectValue placeholder="全部科目">
              {(v) => (!v || v === ALL ? "全部科目" : SUBJECT_LABELS[v as string] ?? "全部科目")}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>全部科目</SelectItem>
            {SUBJECTS.map((s) => (
              <SelectItem key={s.value} value={s.value}>
                {s.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜尋名稱"
            className="h-9 w-56 pl-8"
          />
        </div>
      </div>

      {error && <p className="text-sm text-destructive">{error}</p>}

      {loading ? (
        <div className="flex justify-center py-16">
          <Loader2 className="size-6 animate-spin text-muted-foreground" />
        </div>
      ) : visible.length === 0 ? (
        <p className="rounded-md border border-dashed py-16 text-center text-sm text-muted-foreground">
          {items.length === 0 ? "尚未有任何應用。" : "沒有符合的應用。"}
        </p>
      ) : (
        <div className="overflow-hidden rounded-lg border bg-background">
          <Table>
            <TableHeader>
              <TableRow className="bg-muted/50 hover:bg-muted/50">
                <TableHead className="px-4">名稱</TableHead>
                <TableHead className="px-4">科目</TableHead>
                <TableHead className="px-4">建立者</TableHead>
                <TableHead className="px-4">學校</TableHead>
                <TableHead className="px-4">指派</TableHead>
                <TableHead className="px-4">更新時間</TableHead>
                <TableHead className="px-4" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map((tool) => {
                const accent = subjectAccent(tool.subject);
                return (
                  <TableRow key={tool.id}>
                    <TableCell className="px-4 py-3 font-medium">
                      {tool.title}
                      {tool.group && <span className="ml-2 text-xs text-muted-foreground">{tool.group}</span>}
                    </TableCell>
                    <TableCell className="px-4 py-3">
                      <Badge
                        variant="outline"
                        className="font-medium"
                        style={{ color: accent, borderColor: `${accent}40`, backgroundColor: `${accent}10` }}
                      >
                        {SUBJECT_LABELS[tool.subject] ?? tool.subject}
                      </Badge>
                    </TableCell>
                    <TableCell className="px-4 py-3">{tool.ownerName || "—"}</TableCell>
                    <TableCell className="px-4 py-3 text-muted-foreground">{tool.ownerSchoolName ?? "—"}</TableCell>
                    <TableCell className="px-4 py-3 tabular-nums">{tool.assignmentCount ?? 0}</TableCell>
                    <TableCell className="px-4 py-3 text-muted-foreground">{formatDate(tool.updatedAt)}</TableCell>
                    <TableCell className="px-4 py-3">
                      <div className="flex justify-end gap-2">
                        <Button variant="outline" size="sm" onClick={() => open(tool)}>
                          開啟
                        </Button>
                        <Button variant="outline" size="sm" onClick={() => setAssignTool(tool)}>
                          指派
                        </Button>
                        <Link
                          href={`/admin/custom-tools/${encodeURIComponent(tool.id)}/logs`}
                          className={buttonVariants({ variant: "outline", size: "sm" })}
                        >
                          <ScrollText className="size-4" /> {logsCopy.logs}
                        </Link>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="text-destructive hover:text-destructive"
                          onClick={() => void remove(tool)}
                        >
                          <Trash2 className="size-4" /> 刪除
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      {assignTool && (
        <AppAssignmentDialog
          toolId={assignTool.id}
          toolTitle={assignTool.title}
          onClose={() => setAssignTool(null)}
          onSaved={() => void load()}
        />
      )}
    </div>
  );
}
