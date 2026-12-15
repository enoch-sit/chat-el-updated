import "server-only";
import { connectDB } from "@/lib/mongodb";
import { topicDenial, type SubjectAccess } from "@/lib/subject-access";
import { HtmlContent } from "@/models/HtmlContent";

/**
 * Saving a 圖解 (AI 生成圖解, app/math/diagram), shared by POST /api/html-content
 * and the remote MCP tool upload_html_diagram so both apply the same rules.
 */

export interface SavedMessagePart {
  type: "text" | "file";
  text?: string;
  url?: string;
  mediaType?: string;
  filename?: string;
}

export interface SavedChatMessage {
  id: string;
  role: "user" | "assistant" | "system";
  parts: SavedMessagePart[];
}

export interface SaveHtmlContentInput {
  title: string;
  html: string;
  toolKey?: string;
  chatMessages?: SavedChatMessage[];
  sharedWithStudents?: boolean;
}

export interface SavedHtmlContent {
  toolKey: string;
  title: string;
  sharedWithStudents: boolean;
  updatedAt: Date;
}

export function createToolKey(title: string) {
  const slug = title
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);

  return `${slug || "ai-tool"}-${Date.now().toString(36)}`;
}

/**
 * Why `access` may not save a 圖解, or `null` when it may. Saved 圖解 belong to
 * the AI 生成圖解 topic, and only the author of a 圖解 keeps one: a student
 * reaches a teacher's through the class scope and has nothing of their own to
 * save. The role comes from the database, so a demotion applies immediately.
 */
export function diagramWriteDenial(access: SubjectAccess): { status: number; message: string } | null {
  return (
    topicDenial(access, "math", "ai-diagram") ??
    (access.ok && access.role !== "teacher" ? { status: 403, message: "僅教師可保存圖解" } : null)
  );
}

/**
 * Create or update one of `userId`'s 圖解. An existing toolKey updates that
 * record (scoped to the user); none creates a new key from the title. Throws on
 * a database error.
 */
export async function saveHtmlContent(userId: string, input: SaveHtmlContentInput): Promise<SavedHtmlContent> {
  const { toolKey, title, html, chatMessages, sharedWithStudents } = input;

  await connectDB();

  const nextToolKey = toolKey?.trim() || createToolKey(title);
  const setDoc: Record<string, unknown> = {
    userId,
    toolKey: nextToolKey,
    title: title.trim(),
    html,
    chatMessages: Array.isArray(chatMessages) ? chatMessages : [],
  };
  if (typeof sharedWithStudents === "boolean") {
    setDoc.sharedWithStudents = sharedWithStudents;
  }

  const doc = await HtmlContent.findOneAndUpdate(
    { userId, toolKey: nextToolKey },
    {
      $set: setDoc,
      $setOnInsert: { sharedWithStudents: false },
    },
    { returnDocument: "after", upsert: true }
  );

  return {
    toolKey: doc.toolKey,
    title: doc.title,
    sharedWithStudents: !!doc.sharedWithStudents,
    updatedAt: doc.updatedAt,
  };
}
