import { AppLogPageHeader, AppLogViewer } from "@/components/app-logs/AppLogViewer";

/** The log of one of the teacher's own apps. proxy.ts admits only teachers to /teacher. */
export default async function TeacherAppLogsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <>
      <AppLogPageHeader backHref="/teacher/apps" />
      <main className="flex-1 overflow-y-auto bg-[#fafafa]">
        <AppLogViewer appId={id} back={{ href: "/teacher/apps", label: "hub" }} />
      </main>
    </>
  );
}
