"use client";

import Link from "next/link";
import { ExternalLink, ScrollText, Settings2, ShieldAlert, Trash2, Variable } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { useCopy, useLocale } from "@/components/LocaleProvider";
import { ShareStateBadge } from "@/components/app-hub/ShareStateBadge";
import { HUB_COPY } from "@/components/app-hub/hub-copy";
import { toolIconMap } from "@/contexts/ToolboxContext";
import type { HubOwnItem, HubSharedItem } from "@/lib/app-hub/types";
import { COMMON_COPY } from "@/lib/i18n/common";
import { intlLocale } from "@/lib/i18n/config";
import { subjectAccent } from "@/lib/subjects";

const CARD =
  "flex h-full flex-col gap-3 rounded-[10px] border border-[#d8d8d8] bg-white p-4 shadow-[0px_1px_2px_rgba(0,0,0,0.04)] transition hover:border-[#c4c4c4] hover:shadow-[0px_6px_16px_rgba(0,0,0,0.06)] sm:p-5";

const FOOTER = "mt-auto flex flex-wrap items-center gap-2 border-t border-[#efefef] pt-3";

const ACTION = "h-8 whitespace-nowrap rounded-[6px] px-3";

function useFormatDate() {
  const { locale } = useLocale();
  return (iso: string) =>
    new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
}

function Chip({ children, tone = "plain" }: { children: React.ReactNode; tone?: "plain" | "off" | "warn" | "info" }) {
  const cls =
    tone === "off"
      ? "border-[#e4e4e4] bg-[#f7f7f7] text-[#7a7a7a]"
      : tone === "warn"
        ? "border-[#fcd34d] bg-[#fffbeb] text-[#92400e]"
        : tone === "info"
          ? "border-[#bfdbfe] bg-[#eff6ff] text-[#1d4ed8]"
          : "border-[#d8d8d8] bg-white text-[#3a3a3a]";
  return (
    <span className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-medium leading-4 ${cls}`}>
      {children}
    </span>
  );
}

function Head({ item }: { item: HubOwnItem | HubSharedItem }) {
  const copy = useCopy(HUB_COPY);
  const common = useCopy(COMMON_COPY);
  const Icon = toolIconMap[item.icon] ?? Variable;
  const accent = subjectAccent(item.subject);
  return (
    <div className="flex min-w-0 flex-1 items-start gap-3">
      <span className={`inline-flex size-10 shrink-0 items-center justify-center rounded-[10px] ${item.iconBg} text-white shadow-[inset_0_0_0_1px_rgba(0,0,0,0.06)]`}>
        <Icon className="size-5" strokeWidth={2.25} />
      </span>
      <div className="min-w-0 flex-1">
        <p title={item.title} className="line-clamp-2 break-words text-[15px] font-semibold leading-snug text-[#080808]">
          {item.title}
        </p>
        <p className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#5a5a5a]">
          <span
            className="inline-flex shrink-0 items-center whitespace-nowrap rounded-[6px] border px-2 py-0.5 text-[11px] font-semibold leading-4"
            style={{ color: accent, borderColor: `${accent}40`, backgroundColor: `${accent}10` }}
          >
            {common.subjects[item.subject]}
          </span>
          <span className="min-w-0 truncate">{item.group || copy.ungrouped}</span>
        </p>
      </div>
    </div>
  );
}

function Metric({ label, total, errors }: { label: string; total: number; errors: number }) {
  const copy = useCopy(HUB_COPY);
  return (
    <span className="inline-flex items-baseline gap-1.5 whitespace-nowrap">
      <span className="text-[#5a5a5a]">{label}</span>
      <span className="font-semibold tabular-nums text-[#080808]">{total}</span>
      <span aria-hidden className="text-[#d0d0d0]">
        ·
      </span>
      <span className={`tabular-nums ${errors > 0 ? "font-semibold text-[#b91c1c]" : "text-[#8a8a8a]"}`}>
        {copy.logErrors(errors)}
      </span>
    </span>
  );
}

export function AppHubOwnCard({
  item,
  onOpen,
  onShare,
  onDelete,
}: {
  item: HubOwnItem;
  onOpen: () => void;
  onShare: () => void;
  onDelete: () => void;
}) {
  const copy = useCopy(HUB_COPY);
  const fmt = useFormatDate();
  // "Not shared" is already the share state badge; only name an audience when there is one.
  const audience = [
    item.audience.classCount > 0 ? copy.audienceClasses(item.audience.classCount) : null,
    item.audience.colleagues ? copy.audienceColleagues : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const c = item.logCounts;
  return (
    <li className={CARD}>
      <div className="flex items-start justify-between gap-3">
        <Head item={item} />
        <ShareStateBadge state={item.shareState} startsAt={item.shareStartsAt} endsAt={item.shareEndsAt} />
      </div>
      <div className="flex flex-wrap gap-1.5">
        {audience && <Chip tone="info">{audience}</Chip>}
        <Chip tone={item.runtime.speechEnabled ? "plain" : "off"}>{item.runtime.speechEnabled ? copy.speechOn : copy.speechOff}</Chip>
        <Chip tone={!item.runtime.customLoggingEnabled ? "off" : item.runtime.customLoggingEffective ? "plain" : "warn"}>
          {!item.runtime.customLoggingEnabled
            ? copy.loggingOff
            : item.runtime.customLoggingEffective
              ? copy.loggingOn
              : copy.loggingInactive}
        </Chip>
      </div>
      {item.policyRestricted && (
        <p className="flex items-center gap-1.5 rounded-[6px] border border-[#fde68a] bg-[#fffbeb] px-2.5 py-1.5 text-xs text-[#92400e]">
          <ShieldAlert className="size-3.5 shrink-0" />
          {copy.policyNotice}
        </p>
      )}
      <div
        title={copy.counts(c.api, c.apiErrors, c.custom, c.customErrors)}
        className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-[8px] border border-[#efefef] bg-[#fafafa] px-3 py-2 text-xs"
      >
        <span className="whitespace-nowrap text-[11px] font-semibold uppercase tracking-[0.6px] text-[#8a8a8a]">
          {copy.logsWindow}
        </span>
        <Metric label={copy.logApi} total={c.api} errors={c.apiErrors} />
        <Metric label={copy.logCustom} total={c.custom} errors={c.customErrors} />
      </div>
      <p className="text-xs text-[#8a8a8a]">{copy.updated(fmt(item.updatedAt))}</p>
      <div className={FOOTER}>
        <Button size="sm" variant="outline" onClick={onOpen} className={ACTION}>
          <ExternalLink className="size-4" />
          {copy.open}
        </Button>
        <Button size="sm" variant="outline" onClick={onShare} className={ACTION}>
          <Settings2 className="size-4" />
          {copy.shareControls}
        </Button>
        <Link
          href={`/teacher/apps/${encodeURIComponent(item.id)}/logs`}
          className={`${buttonVariants({ variant: "outline", size: "sm" })} ${ACTION}`}
        >
          <ScrollText className="size-4" />
          {copy.viewLogs}
        </Link>
        <Button
          size="sm"
          variant="ghost"
          onClick={onDelete}
          className={`${ACTION} ml-auto text-destructive hover:bg-[#fef2f2] hover:text-destructive`}
        >
          <Trash2 className="size-4" />
          {copy.delete}
        </Button>
      </div>
    </li>
  );
}

export function AppHubSharedCard({ item, onOpen }: { item: HubSharedItem; onOpen: () => void }) {
  const copy = useCopy(HUB_COPY);
  const fmt = useFormatDate();
  return (
    <li className={CARD}>
      <div className="flex items-start justify-between gap-3">
        <Head item={item} />
        <Chip tone={item.source === "assigned" ? "info" : "plain"}>
          {item.source === "assigned" ? copy.sourceAssigned : copy.sourceShared}
        </Chip>
      </div>
      <div className="flex flex-col gap-1">
        <p className="truncate text-xs text-[#5a5a5a]">{copy.owner(item.ownerName)}</p>
        <p className="text-xs text-[#8a8a8a]">{copy.updated(fmt(item.updatedAt))}</p>
      </div>
      <div className={FOOTER}>
        <Button size="sm" variant="outline" onClick={onOpen} className={ACTION}>
          <ExternalLink className="size-4" />
          {copy.open}
        </Button>
      </div>
    </li>
  );
}
