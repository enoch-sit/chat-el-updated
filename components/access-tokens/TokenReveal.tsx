"use client";

import { AlertTriangle } from "lucide-react";
import CopyButton from "@/components/access-tokens/CopyButton";

/** One-time display of a plaintext token. The value lives only in the caller's state. */
export default function TokenReveal({
  token,
  title,
  warning,
  note,
  copyLabel,
  copiedLabel,
  dismissLabel,
  onDismiss,
}: {
  token: string;
  title: string;
  warning: string;
  note?: string;
  copyLabel: string;
  copiedLabel: string;
  dismissLabel: string;
  onDismiss: () => void;
}) {
  return (
    <div role="alert" className="flex flex-col gap-2 rounded-[8px] border border-amber-300 bg-amber-50 p-3">
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-800">
        <AlertTriangle className="size-4 shrink-0" />
        {title}
      </span>
      {note && <p className="text-xs text-amber-800">{note}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <input
          readOnly
          value={token}
          autoComplete="off"
          spellCheck={false}
          onFocus={(e) => e.currentTarget.select()}
          className="min-w-0 flex-1 basis-48 rounded-[6px] border border-[#d8d8d8] bg-white px-3 py-2 font-mono text-xs"
        />
        <CopyButton text={token} label={copyLabel} doneLabel={copiedLabel} />
      </div>
      <p className="text-xs text-amber-800">{warning}</p>
      <div>
        <button
          type="button"
          onClick={onDismiss}
          className="rounded-[6px] border border-amber-300 bg-white px-3 py-1.5 text-xs font-medium text-amber-800 transition hover:border-amber-500"
        >
          {dismissLabel}
        </button>
      </div>
    </div>
  );
}
