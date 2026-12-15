"use client";

import { CustomToolsWorkspace } from "@/components/custom-tools/CustomToolsWorkspace";

/** 老師自訂工具 of math. The workspace is shared by every subject. */
export default function MathCustomToolsPage() {
  return <CustomToolsWorkspace subject="math" />;
}