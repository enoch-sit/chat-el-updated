import { SidebarProvider } from "@/components/ui/sidebar";
import { AppSidebar } from "@/components/AppSidebar";
import { CUSTOM_TOOLS_TOPIC } from "@/lib/custom-tools";
import { requireTopicPage } from "@/lib/subject-access";

export const runtime = "nodejs";

/**
 * 老師自訂工具 of humanities — its own topic (closed until 學校管理 opens it).
 *
 * No ToolboxProvider: the tool list comes from teachers and admins, and
 * AppSidebar renders it through CustomToolsSidebar.
 */
export default async function HumanitiesCustomToolsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  await requireTopicPage("humanities", CUSTOM_TOOLS_TOPIC);
  return (
    <SidebarProvider>
      <AppSidebar />
      <main className="flex flex-1 flex-col min-h-0 overflow-hidden">{children}</main>
    </SidebarProvider>
  );
}