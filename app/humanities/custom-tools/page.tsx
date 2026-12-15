"use client";

import { CustomToolsWorkspace } from "@/components/custom-tools/CustomToolsWorkspace";

/** 老師自訂工具 of humanities. The workspace is shared by every subject. */
export default function HumanitiesCustomToolsPage() {
  return <CustomToolsWorkspace subject="humanities" />;
}