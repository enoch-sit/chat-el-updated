"use client";

import { CustomToolsWorkspace } from "@/components/custom-tools/CustomToolsWorkspace";

/** 老師自訂工具 of science. The workspace is shared by every subject. */
export default function ScienceCustomToolsPage() {
  return <CustomToolsWorkspace subject="science" />;
}