"use client";

import { CustomToolsWorkspace } from "@/components/custom-tools/CustomToolsWorkspace";

/** 老師自訂工具 of chinese. The workspace is shared by every subject. */
export default function ChineseCustomToolsPage() {
  return <CustomToolsWorkspace subject="chinese" />;
}