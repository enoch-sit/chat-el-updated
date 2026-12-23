"use client";

import { LayoutGrid } from "lucide-react";
import Header from "@/components/Header";
import { useCopy } from "@/components/LocaleProvider";
import { AppHubList } from "@/components/app-hub/AppHubList";
import { HUB_COPY } from "@/components/app-hub/hub-copy";

/**
 * Teacher App Hub: every 老師自訂工具 app the teacher built, across all five
 * subjects, plus the apps colleagues shared or an admin assigned. proxy.ts
 * admits only teachers to /teacher.
 */
export default function TeacherAppsPage() {
  const copy = useCopy(HUB_COPY);
  return (
    <>
      <Header backHref="/" backLabel={copy.back} />
      <main className="flex-1 overflow-y-auto bg-[#fafafa] text-[#080808]">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-4 py-5 sm:px-6 lg:py-7">
          <div className="flex items-start gap-3">
            <div className="flex size-11 shrink-0 items-center justify-center rounded-[4px] bg-[#146ef5] text-white shadow-[4px_4px_0px_#080808]">
              <LayoutGrid className="size-5" />
            </div>
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-[1.1px] text-[#ababab]">Teacher · App Hub</p>
              <h1 className="truncate text-[24px] font-semibold leading-tight tracking-[-0.03em] sm:text-[30px]">{copy.title}</h1>
              <p className="mt-1 max-w-2xl text-sm text-[#5a5a5a]">{copy.intro}</p>
            </div>
          </div>
          <AppHubList />
        </div>
      </main>
    </>
  );
}
