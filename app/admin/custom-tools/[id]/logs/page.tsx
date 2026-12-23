import { AppLogViewer } from "@/components/app-logs/AppLogViewer";

/** The log of any 老師自訂工具 app, for admins (inside the admin layout). */
export default async function AdminAppLogsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <AppLogViewer appId={id} back={{ href: "/admin/custom-tools", label: "admin" }} />;
}
