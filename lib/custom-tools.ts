// Shared rules for 「老師自訂工具」(topic `custom-tools` in every subject).
//
// Client-safe: the editor uses these to build its pickers and to check sizes
// before uploading, and the API uses the same values to validate what it is
// sent. Do NOT import mongoose or anything server-only here.

import type { ShareState } from "@/lib/share-control";
import { SUBJECTS, type SubjectValue } from "@/lib/subjects";

/** Topic key of 老師自訂工具 under every subject (see lib/topics.ts). */
export const CUSTOM_TOOLS_TOPIC = "custom-tools";

/**
 * sessionStorage key holding the open tool of a subject's workspace, so leaving
 * the page and coming back (or 開啟 from the admin list) reopens it. Math keeps
 * its pre-subject key.
 */
export function customToolsSessionKey(subject: SubjectValue): string {
  return subject === "math" ? "math-custom-tools-session" : `${subject}-custom-tools-session`;
}

export type AppAudienceRole = "teacher" | "student";
export type AppTargetKind = "user" | "class" | "school";

/** What the caller may do with one app, computed by lib/custom-tools-policy.ts. */
export interface AppPermissions {
  canRead: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canShare: boolean;
  canAssign: boolean;
}

/** Why the caller can see an app; the strongest reason wins. */
export type AppSource = "admin" | "own" | "shared" | "assigned";

/** Stable `code` values in API error bodies, for programmatic clients. */
export type ApiErrorCode =
  | "unauthorized"
  | "forbidden"
  | "topic_closed"
  | "invalid_subject"
  | "not_found"
  | "validation"
  | "too_large"
  | "generation_failed"
  | "speech_unavailable"
  | "rate_limited"
  | "quota_exceeded"
  | "speech_failed"
  | "policy_restricted"
  | "logging_disabled"
  | "internal";

/** A JSON error response with body `{ error, code }`. */
export function jsonError(message: string, status: number, code?: ApiErrorCode): Response {
  return new Response(JSON.stringify({ error: message, code }), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/**
 * Read a `subject` query/body value. Absent or empty means `fallback` (math,
 * for clients written before subjects existed); `"all"` is accepted only where
 * `allowAll` is set.
 */
export function parseSubjectParam(
  value: unknown,
  opts: { allowAll: boolean; fallback: SubjectValue },
): { ok: true; subject: SubjectValue | "all" } | { ok: false } {
  if (value === null || value === undefined || value === "") return { ok: true, subject: opts.fallback };
  if (typeof value !== "string") return { ok: false };
  if (value === "all") return opts.allowAll ? { ok: true, subject: "all" } : { ok: false };
  const match = SUBJECTS.find((s) => s.value === value);
  return match ? { ok: true, subject: match.value } : { ok: false };
}

/** Icons a teacher can pick, by key into `toolIconMap` (contexts/ToolboxContext). */
export const CUSTOM_TOOL_ICONS = [
  "Variable",
  "Plus",
  "Minus",
  "X",
  "Divide",
  "Layers",
  "Grid3x3",
  "Box",
  "Clock",
  "Timer",
  "ArrowLeftRight",
  "ArrowUpDown",
  "Repeat",
] as const;

/**
 * Icon colours, as the Tailwind class the sidebar puts on the icon chip. They
 * are spelt out in full so Tailwind's source scan generates every one.
 */
export const CUSTOM_TOOL_COLORS = [
  "bg-blue-500",
  "bg-sky-500",
  "bg-teal-500",
  "bg-green-500",
  "bg-amber-500",
  "bg-orange-500",
  "bg-red-500",
  "bg-pink-500",
  "bg-purple-500",
  "bg-slate-500",
] as const;

export const CUSTOM_TOOL_DEFAULT_ICON = CUSTOM_TOOL_ICONS[0];
export const CUSTOM_TOOL_DEFAULT_COLOR = CUSTOM_TOOL_COLORS[0];

export const CUSTOM_TOOL_TITLE_MAX = 80;
export const CUSTOM_TOOL_SUB_MAX = 120;
export const CUSTOM_TOOL_GROUP_MAX = 40;

/**
 * Largest HTML document a tool may hold, in UTF-8 bytes. Well under MongoDB's
 * 16MB document limit and nginx's 32M body limit, while leaving room for a tool
 * that embeds a few pictures as data URLs.
 */
export const CUSTOM_TOOL_HTML_MAX_BYTES = 5 * 1024 * 1024;
export const CUSTOM_TOOL_HTML_MAX_LABEL = "5MB";

/** What the list endpoint returns per tool: everything except the HTML. */
export interface CustomToolSummary {
  id: string;
  subject: SubjectValue;
  title: string;
  sub: string;
  /** Teacher-defined group name; empty means 未分類. */
  group: string;
  icon: string;
  iconBg: string;
  sharedWithStudents: boolean;
  sharedWithColleagues: boolean;
  /** The creator's user id. */
  ownerId: string;
  ownerName: string;
  /** Admins only: the creator's school name. */
  ownerSchoolName?: string;
  source: AppSource;
  permissions: AppPermissions;
  /** Admins only: how many assignment targets the app has. */
  assignmentCount?: number;
  /** Present when the caller may share the app: its share state now. */
  shareState?: ShareState;
  updatedAt: string;
}

/** One tool with its HTML, from GET /api/custom-tools/[id]. */
export interface CustomToolItem extends CustomToolSummary {
  /** Speech and custom logging as they apply to the caller right now. */
  runtime: { speech: boolean; customLogging: boolean };
  html: string;
}

/** Size of a string once encoded as UTF-8, which is what is stored and sent. */
export function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}
