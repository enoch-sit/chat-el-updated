"use client";

import { useCopy, useLocale } from "@/components/LocaleProvider";
import { defineCopy, intlLocale } from "@/lib/i18n/config";
import type { ShareState } from "@/lib/share-control";

export const SHARE_STATE_COPY = defineCopy({
  "zh-Hant": {
    states: { private: "未分享", paused: "已暫停", scheduled: "已排程", expired: "已過期", active: "分享中" } as Record<ShareState, string>,
    startsAt: (t: string) => `開始：${t}`,
    endsAt: (t: string) => `結束：${t}`,
  },
  en: {
    states: { private: "Private", paused: "Paused", scheduled: "Scheduled", expired: "Expired", active: "Active" },
    startsAt: (t: string) => `Starts: ${t}`,
    endsAt: (t: string) => `Ends: ${t}`,
  },
});

const STYLES: Record<ShareState, string> = {
  private: "border-[#d8d8d8] bg-[#f7f7f7] text-[#5a5a5a]",
  paused: "border-[#fcd34d] bg-[#fffbeb] text-[#92400e]",
  scheduled: "border-[#93c5fd] bg-[#eff6ff] text-[#1d4ed8]",
  expired: "border-[#fecaca] bg-[#fef2f2] text-[#b91c1c]",
  active: "border-[#86efac] bg-[#f0fdf4] text-[#15803d]",
};

/** Status dot colour, so the state reads at a glance even before the label. */
const DOTS: Record<ShareState, string> = {
  private: "bg-[#ababab]",
  paused: "bg-[#f59e0b]",
  scheduled: "bg-[#3b82f6]",
  expired: "bg-[#ef4444]",
  active: "bg-[#22c55e]",
};

/** The share state, with the start time (scheduled) or end time (active with an end) as its tooltip. */
export function ShareStateBadge({
  state,
  startsAt,
  endsAt,
}: {
  state: ShareState;
  startsAt?: string | null;
  endsAt?: string | null;
}) {
  const copy = useCopy(SHARE_STATE_COPY);
  const { locale } = useLocale();
  const fmt = (iso: string) =>
    new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
  const tip =
    state === "scheduled" && startsAt
      ? copy.startsAt(fmt(startsAt))
      : state === "active" && endsAt
        ? copy.endsAt(fmt(endsAt))
        : undefined;
  return (
    <span
      title={tip}
      className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-semibold leading-5 ${STYLES[state]}`}
    >
      <span aria-hidden className={`size-1.5 shrink-0 rounded-full ${DOTS[state]}`} />
      {copy.states[state]}
    </span>
  );
}
