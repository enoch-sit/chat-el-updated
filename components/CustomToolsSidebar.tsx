"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, Share2, Trash2, Variable, Wrench } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
} from "@/components/ui/sidebar";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { DiagramShareDialog } from "@/components/DiagramShareDialog";
import { toolIconMap } from "@/contexts/ToolboxContext";
import type { CustomToolSummary } from "@/lib/custom-tools";
import type { SubjectValue } from "@/lib/subjects";
import { defineCopy, type Locale } from "@/lib/i18n/config";
import { basePath } from "@/lib/utils";

const COPY = defineCopy({
  "zh-Hant": {
    heading: "我的工具",
    headingStudent: "老師分享的工具",
    hintTeacher: "按工具在中間編輯；分享後學生才看得到",
    ungrouped: "未分類",
    emptyTeacher: "還沒有工具，按上面的「新增工具」開始。",
    emptyStudent: "老師還沒有分享工具。",
    shared: "已分享",
    shareTitle: "選擇班別分享給學生",
    unshareTitle: "已分享給學生，點擊更改班別或取消分享",
    delete: "刪除",
    deleteTitle: "刪除工具",
    cannotUndo: "此操作無法復原。",
    deleteSharedWarning: "此工具已分享給學生，刪除後他們亦無法再開啟。",
    cancel: "取消",
    deleteFailed: "刪除失敗，請稍後再試。",
    shareDescription: "選擇哪些班別的學生可以在「老師自訂工具」看到這個工具。可選本校本學年的任何班別。",
    sourceShared: "共享",
    sourceAssigned: "指派",
  },
  en: {
    heading: "My tools",
    headingStudent: "Tools from your teacher",
    hintTeacher: "Click a tool to edit it in the middle. Pupils see it only after you share it.",
    ungrouped: "Ungrouped",
    emptyTeacher: "No tools yet. Click “New tool” above to start.",
    emptyStudent: "Your teacher hasn't shared any tools yet.",
    shared: "Shared",
    shareTitle: "Choose classes to share with",
    unshareTitle: "Shared with pupils. Click to change classes or stop sharing",
    delete: "Delete",
    deleteTitle: "Delete tool",
    cannotUndo: "This can't be undone.",
    deleteSharedWarning: "This tool is shared with pupils. Once deleted, they can't open it any more.",
    cancel: "Cancel",
    deleteFailed: "Couldn't delete. Please try again later.",
    shareDescription:
      "Choose which classes can see this tool in Teacher Tools. You can pick any class at your school this school year.",
    sourceShared: "Shared",
    sourceAssigned: "Assigned",
  },
});

/**
 * The tool list of 老師自訂工具, shown in AppSidebar on /<subject>/custom-tools.
 *
 * It lists the subject's tools the caller can read; share and delete appear
 * only where the server's `permissions` allow them, and tools that are not the
 * caller's own carry a 共享 / 指派 label from `source`.
 *
 * It talks to the workspace (components/custom-tools/CustomToolsWorkspace.tsx) through window
 * events, the same way 圖解生成記錄 does:
 *   - "custom-tools:open"   { id }  → the workspace loads that tool
 *   - "custom-tools:new"            → the workspace clears (after a delete)
 *   - "custom-tools:shared" { id, sharedWithStudents } → keep its button in step
 *   - "custom-tools:saved"          ← refetch the list
 *   - "custom-tools:active" { id }  ← highlight the open tool
 */
export function CustomToolsSidebar({
  subject,
  canAuthor,
  locale,
}: {
  subject: SubjectValue;
  canAuthor: boolean;
  locale: Locale;
}) {
  const copy = COPY[locale];
  const [items, setItems] = useState<CustomToolSummary[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [shareTool, setShareTool] = useState<CustomToolSummary | null>(null);
  const [pendingDelete, setPendingDelete] = useState<CustomToolSummary | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const refresh = useCallback(() => {
    fetch(`${basePath}/api/custom-tools?subject=${encodeURIComponent(subject)}`, { credentials: "include" })
      .then((res) => (res.ok ? res.json() : { items: [] }))
      .then((data: { items?: CustomToolSummary[] }) => setItems(data.items ?? []))
      .catch(() => {});
  }, [subject]);

  useEffect(() => {
    refresh();
    function onActive(event: Event) {
      setActiveId((event as CustomEvent<{ id: string | null }>).detail?.id ?? null);
    }
    window.addEventListener("custom-tools:saved", refresh);
    window.addEventListener("custom-tools:active", onActive);
    return () => {
      window.removeEventListener("custom-tools:saved", refresh);
      window.removeEventListener("custom-tools:active", onActive);
    };
  }, [refresh]);

  // Group by the teacher's own group names; 未分類 goes last.
  const groups = new Map<string, CustomToolSummary[]>();
  for (const item of items) {
    const key = item.group.trim();
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  const orderedGroups = [...groups.entries()].sort(([a], [b]) => {
    if (!a) return 1;
    if (!b) return -1;
    return a.localeCompare(b, "zh-Hant", { numeric: true });
  });

  async function confirmDelete() {
    const item = pendingDelete;
    if (!item) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      const res = await fetch(`${basePath}/api/custom-tools/${encodeURIComponent(item.id)}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("delete failed");
      // Clear the workspace if it is showing the tool that just went away, so
      // the teacher cannot keep editing (and re-saving) it.
      if (activeId === item.id) {
        setActiveId(null);
        window.dispatchEvent(new CustomEvent("custom-tools:new"));
      }
      setPendingDelete(null);
      refresh();
    } catch {
      setDeleteError(copy.deleteFailed);
    } finally {
      setDeleting(false);
    }
  }

  return (
    <SidebarGroup>
      <SidebarGroupLabel className="flex items-center gap-1.5">
        <Wrench className="size-3.5" />
        {canAuthor ? copy.heading : copy.headingStudent}
      </SidebarGroupLabel>
      {canAuthor && <p className="px-3 pb-1 text-[10px] text-muted-foreground">{copy.hintTeacher}</p>}

      {items.length === 0 ? (
        <p className="px-3 py-2 text-xs text-muted-foreground">
          {canAuthor ? copy.emptyTeacher : copy.emptyStudent}
        </p>
      ) : (
        <SidebarMenu>
          {orderedGroups.map(([group, tools]) => (
            <SidebarMenuItem key={group || "__ungrouped"}>
              <SidebarMenuButton className="pointer-events-none text-xs font-medium text-muted-foreground">
                {group || copy.ungrouped}
              </SidebarMenuButton>
              <SidebarMenuSub>
                {tools.map((tool) => {
                  const Icon = toolIconMap[tool.icon] ?? Variable;
                  const isActive = activeId === tool.id;
                  const canShare = !!tool.permissions?.canShare;
                  const canDelete = !!tool.permissions?.canDelete;
                  const sourceLabel =
                    tool.source === "shared"
                      ? copy.sourceShared
                      : tool.source === "assigned"
                        ? copy.sourceAssigned
                        : null;
                  return (
                    <SidebarMenuSubItem key={tool.id} className="flex items-center gap-0.5">
                      <SidebarMenuSubButton
                        render={<button type="button" />}
                        onClick={() => {
                          setActiveId(tool.id);
                          window.dispatchEvent(
                            new CustomEvent("custom-tools:open", { detail: { id: tool.id } }),
                          );
                        }}
                        isActive={isActive}
                        title={tool.sub ? `${tool.title} — ${tool.sub}` : tool.title}
                        className={`relative h-auto min-h-7 flex-1 gap-2.5 py-1 text-left ${
                          isActive
                            ? "bg-blue-50 pl-3 font-semibold text-blue-700 ring-1 ring-blue-300 hover:bg-blue-100 hover:text-blue-700 data-active:bg-blue-50 data-active:text-blue-700"
                            : ""
                        }`}
                      >
                        {isActive && (
                          <span
                            aria-hidden
                            className="absolute left-0 top-1/2 h-4 w-[3px] -translate-y-1/2 rounded-r bg-blue-600"
                          />
                        )}
                        <span
                          className={`inline-flex size-5 shrink-0 items-center justify-center rounded-md ${tool.iconBg} text-white ${
                            isActive ? "ring-2 ring-blue-400" : ""
                          }`}
                        >
                          <Icon className="size-3" strokeWidth={2.5} />
                        </span>
                        <span className="flex min-w-0 flex-col">
                          <span className="whitespace-normal break-words text-xs leading-snug">{tool.title}</span>
                          {canShare && tool.sharedWithStudents && (
                            <span className="text-[10px] font-normal text-[#16a34a]">{copy.shared}</span>
                          )}
                          {sourceLabel && (
                            <span className="text-[10px] font-normal text-[#ea580c]">{sourceLabel}</span>
                          )}
                        </span>
                      </SidebarMenuSubButton>
                      {canShare && (
                        <Button
                          type="button"
                          size="icon-sm"
                          variant={tool.sharedWithStudents ? "default" : "ghost"}
                          className={
                            tool.sharedWithStudents
                              ? "size-6 shrink-0 bg-[#146ef5] text-white hover:bg-[#0055d4]"
                              : "size-6 shrink-0 text-muted-foreground"
                          }
                          title={tool.sharedWithStudents ? copy.unshareTitle : copy.shareTitle}
                          onClick={() => setShareTool(tool)}
                        >
                          <Share2 className="size-3" />
                        </Button>
                      )}
                      {canDelete && (
                        <Button
                          type="button"
                          size="icon-sm"
                          variant="ghost"
                          className="size-6 shrink-0 rounded-[4px] text-muted-foreground hover:bg-[#fee2e2] hover:text-[#b91c1c]"
                          title={copy.delete}
                          onClick={() => {
                            setDeleteError(null);
                            setPendingDelete(tool);
                          }}
                        >
                          <Trash2 className="size-3" />
                        </Button>
                      )}
                    </SidebarMenuSubItem>
                  );
                })}
              </SidebarMenuSub>
            </SidebarMenuItem>
          ))}
        </SidebarMenu>
      )}

      <Dialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open && !deleting) setPendingDelete(null);
        }}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{copy.deleteTitle}</DialogTitle>
            <DialogDescription>{copy.cannotUndo}</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <p className="line-clamp-3 rounded-lg bg-muted px-3 py-2 text-sm font-medium text-foreground">
              {pendingDelete?.title}
            </p>
            {pendingDelete?.sharedWithStudents && (
              <p className="rounded-lg bg-[#fee2e2] px-3 py-2 text-xs text-[#b91c1c]">
                {copy.deleteSharedWarning}
              </p>
            )}
            {deleteError && <p className="text-sm text-destructive">{deleteError}</p>}
          </div>
          <DialogFooter className="flex-row justify-end gap-2">
            <Button variant="outline" disabled={deleting} onClick={() => setPendingDelete(null)}>
              {copy.cancel}
            </Button>
            <Button variant="destructive" disabled={deleting} onClick={() => void confirmDelete()}>
              {deleting && <Loader2 className="size-4 animate-spin" />}
              {copy.delete}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {shareTool && (
        <DiagramShareDialog
          toolKey={shareTool.id}
          diagramTitle={shareTool.title}
          description={copy.shareDescription}
          colleagues={{ enabled: true }}
          endpoints={{
            load: `${basePath}/api/custom-tools/${encodeURIComponent(shareTool.id)}/share`,
            save: `${basePath}/api/custom-tools/${encodeURIComponent(shareTool.id)}/share`,
          }}
          onClose={() => setShareTool(null)}
          onChanged={(sharedWithStudents) => {
            window.dispatchEvent(
              new CustomEvent("custom-tools:shared", {
                detail: { id: shareTool.id, sharedWithStudents },
              }),
            );
            refresh();
          }}
        />
      )}
    </SidebarGroup>
  );
}
