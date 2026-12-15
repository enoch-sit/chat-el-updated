"use client";

import { CustomToolsWorkspace } from "@/components/custom-tools/CustomToolsWorkspace";

/** 老師自訂工具 of english. The workspace is shared by every subject. */
export default function EnglishCustomToolsPage() {
  return <CustomToolsWorkspace subject="english" />;
}