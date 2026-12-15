// POST /api/custom-tools/generate, minus the wiring: AI generation of a
// 老師自訂工具 app in one subject.
//
// Everything that touches the database, the session or Azure comes in through
// `deps`, so scripts/checks/html-app-generation.ts can run this handler with a
// mocked model and in-memory fakes. No "server-only" and no mongoose model
// imports here for the same reason; app/api/custom-tools/generate/route.ts
// passes the real implementations.

import { generateObject, streamObject, type LanguageModel, type LanguageModelUsage, type ModelMessage } from "ai";
import { z } from "zod";
import {
  CUSTOM_TOOL_HTML_MAX_BYTES,
  CUSTOM_TOOL_HTML_MAX_LABEL,
  CUSTOM_TOOL_TITLE_MAX,
  jsonError,
  parseSubjectParam,
  utf8ByteLength,
  type CustomToolItem,
} from "@/lib/custom-tools";
import { canCreate, subjectGateOpen, type AppViewer } from "@/lib/custom-tools-policy";
import { buildAppSystemPrompt, buildAppUserText, buildCurrentAppText } from "@/lib/html-app-prompts";
import { ensureHtmlDocument, HTML_GEN_DEPLOYMENT } from "@/lib/html-generation-core";
import { isLocale, type Locale } from "@/lib/i18n/config";
import type { SubjectValue } from "@/lib/subjects";

/** The app being edited, as much of it as generation needs. */
export interface EditableApp {
  id: string;
  subject: SubjectValue;
  title: string;
  html: string;
}

export interface GenerateAppDeps {
  resolveViewer(): Promise<{ ok: true; viewer: AppViewer } | { ok: false; response: Response }>;
  model(): LanguageModel;
  getLocale(): Promise<Locale>;
  /** The app if the caller may edit it, else the 404 / 403 response. */
  loadEditableApp(
    viewer: AppViewer,
    id: string,
  ): Promise<{ ok: true; app: EditableApp } | { ok: false; response: Response }>;
  createApp(viewer: AppViewer, fields: { subject: SubjectValue; title: string; html: string }): Promise<CustomToolItem>;
  updateAppHtml(viewer: AppViewer, id: string, html: string, title?: string): Promise<CustomToolItem>;
  /** Must not block the response; the route defers it with next/server after(). */
  recordUsage(subject: SubjectValue, usage: PromiseLike<LanguageModelUsage> | LanguageModelUsage): void;
}

const PROMPT_MAX = 4000;
const IMAGE_DATA_MAX = 7 * 1024 * 1024;
const IMAGE_DATA = /^data:image\/(png|jpeg|webp|gif);base64,/;
const TARGET_LABEL_MAX = 200;

const APP_SCHEMA = z.object({
  title: z.string().min(1),
  html: z.string().min(1),
});

interface GenerateBody {
  subject: SubjectValue | null;
  prompt: string;
  imageData?: string;
  currentHtml?: string;
  toolId?: string;
  save: boolean;
  stream: boolean;
  locale?: Locale;
  title?: string;
  targetedEdit: boolean;
  targetLabel?: string;
  targetIsDynamic: boolean;
}

type Parsed = { ok: true; body: GenerateBody } | { ok: false; response: Response };

function invalid(message: string): Parsed {
  return { ok: false, response: jsonError(message, 400, "validation") };
}

/** Validate the request body (design 2.6). The subject is resolved later. */
function parseBody(raw: unknown): Parsed {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return invalid("請求格式錯誤");
  const input = raw as Record<string, unknown>;

  let subject: SubjectValue | null = null;
  if (input.subject !== undefined && input.subject !== null && input.subject !== "") {
    const parsed = parseSubjectParam(input.subject, { allowAll: false, fallback: "math" });
    if (!parsed.ok) return { ok: false, response: jsonError("科目無效", 400, "invalid_subject") };
    subject = parsed.subject as SubjectValue;
  }

  const optionalString = (key: string): string | undefined | false => {
    const value = input[key];
    if (value === undefined || value === null) return undefined;
    return typeof value === "string" ? value : false;
  };

  const prompt = optionalString("prompt");
  if (prompt === false) return invalid("prompt 必須是文字");
  if (prompt && prompt.length > PROMPT_MAX) return invalid(`要求最多 ${PROMPT_MAX} 字`);

  const imageData = optionalString("imageData");
  if (imageData === false || (imageData && (!IMAGE_DATA.test(imageData) || imageData.length > IMAGE_DATA_MAX))) {
    return invalid("圖片格式無效或超過 7MB");
  }
  if (!prompt?.trim() && !imageData) return invalid("請輸入要求或附上圖片");

  const currentHtml = optionalString("currentHtml");
  if (currentHtml === false) return invalid("currentHtml 必須是文字");
  if (currentHtml && utf8ByteLength(currentHtml) > CUSTOM_TOOL_HTML_MAX_BYTES) {
    return { ok: false, response: jsonError(`HTML 不可大於 ${CUSTOM_TOOL_HTML_MAX_LABEL}`, 400, "too_large") };
  }

  const toolId = optionalString("toolId");
  if (toolId === false) return invalid("toolId 無效");

  const flags: Record<string, boolean> = {};
  for (const key of ["save", "stream", "targetedEdit", "targetIsDynamic"]) {
    const value = input[key];
    if (value !== undefined && value !== null && typeof value !== "boolean") {
      return invalid(`${key} 必須是 true 或 false`);
    }
    flags[key] = value === true;
  }

  const locale = input.locale === undefined || input.locale === null ? undefined : input.locale;
  if (locale !== undefined && !isLocale(locale)) return invalid("locale 無效");

  const title = optionalString("title");
  if (title === false) return invalid("請輸入工具名稱");
  if (title !== undefined && title.trim().length > CUSTOM_TOOL_TITLE_MAX) {
    return invalid(`工具名稱最多 ${CUSTOM_TOOL_TITLE_MAX} 字`);
  }

  const targetLabel = optionalString("targetLabel");
  if (targetLabel === false || (targetLabel && targetLabel.length > TARGET_LABEL_MAX)) {
    return invalid("targetLabel 無效");
  }

  return {
    ok: true,
    body: {
      subject,
      prompt: prompt?.trim() ?? "",
      imageData: imageData || undefined,
      currentHtml: currentHtml || undefined,
      toolId: toolId || undefined,
      save: flags.save,
      stream: flags.stream,
      locale,
      title: title?.trim() || undefined,
      targetedEdit: flags.targetedEdit,
      targetLabel: targetLabel || undefined,
      targetIsDynamic: flags.targetIsDynamic,
    },
  };
}

function buildMessages(body: GenerateBody, current: { title: string; html: string } | null): ModelMessage[] {
  const text = buildAppUserText({
    prompt: body.prompt || "（見圖片）",
    hasCurrentHtml: !!current,
    targetedEdit: body.targetedEdit,
    targetLabel: body.targetLabel,
    targetIsDynamic: body.targetIsDynamic,
  });
  const messages: ModelMessage[] = [];
  if (current) messages.push({ role: "user", content: buildCurrentAppText(current.title, current.html) });
  if (body.imageData) {
    const match = body.imageData.match(/^data:(image\/\w+);base64,(.+)$/);
    messages.push({
      role: "user",
      content: [
        { type: "text", text },
        { type: "image", image: match ? match[2] : body.imageData, mediaType: match ? match[1] : "image/png" },
      ],
    });
  } else {
    messages.push({ role: "user", content: text });
  }
  return messages;
}

function logModelError(error: unknown, subject: SubjectValue) {
  const err = error as { name?: string; message?: string; statusCode?: number };
  console.error("[custom-tools/generate] model error", {
    name: err?.name,
    message: err?.message,
    statusCode: err?.statusCode,
    deployment: HTML_GEN_DEPLOYMENT,
    subject,
  });
}

export async function handleGenerateApp(req: Request, deps: GenerateAppDeps): Promise<Response> {
  const resolved = await deps.resolveViewer();
  if (!resolved.ok) return resolved.response;
  const { viewer } = resolved;

  const parsed = parseBody(await req.json().catch(() => null));
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;

  // Editing an app: its subject is the one that counts.
  let existing: EditableApp | null = null;
  if (body.toolId) {
    const loaded = await deps.loadEditableApp(viewer, body.toolId);
    if (!loaded.ok) return loaded.response;
    existing = loaded.app;
    if (body.subject && body.subject !== existing.subject) {
      return jsonError("科目與應用不符", 400, "validation");
    }
  }
  const subject: SubjectValue = existing?.subject ?? body.subject ?? "math";

  // Checked before the model is called, so a refused request costs nothing.
  if (!canCreate(viewer, subject)) {
    if (viewer.role !== "student" && !subjectGateOpen(viewer, subject)) {
      return jsonError(viewer.subjects.includes(subject) ? "此主題未開放" : "無權存取此科目", 403, "topic_closed");
    }
    return jsonError("僅老師或管理員可生成應用", 403, "forbidden");
  }

  const locale = body.locale ?? (await deps.getLocale());
  const currentHtml = body.currentHtml ?? existing?.html;
  const current = currentHtml ? { title: body.title ?? existing?.title ?? "", html: currentHtml } : null;
  const messages = buildMessages(body, current);
  const system = buildAppSystemPrompt(subject, locale);
  const lang = locale === "en" || subject === "english" ? "en" : "zh-Hant";

  const save = async (title: string, html: string): Promise<CustomToolItem> => {
    if (existing) return deps.updateAppHtml(viewer, existing.id, html, body.title);
    return deps.createApp(viewer, {
      subject,
      title: (body.title ?? title).slice(0, CUSTOM_TOOL_TITLE_MAX).trim() || "未命名應用",
      html,
    });
  };

  if (!body.stream) {
    let object: z.infer<typeof APP_SCHEMA>;
    try {
      const result = await generateObject({ model: deps.model(), system, schema: APP_SCHEMA, messages });
      object = result.object;
      deps.recordUsage(subject, result.usage);
    } catch (error) {
      logModelError(error, subject);
      const message = (error as { message?: string })?.message ?? "Unknown error";
      return jsonError(message, 502, "generation_failed");
    }

    const title = object.title.trim();
    const html = ensureHtmlDocument(object.html, title, lang);
    const bytes = utf8ByteLength(html);
    if (bytes > CUSTOM_TOOL_HTML_MAX_BYTES) {
      console.warn("[custom-tools/generate] output too large", { bytes, subject });
      return jsonError(`生成的 HTML 大於 ${CUSTOM_TOOL_HTML_MAX_LABEL}，請簡化要求`, 422, "too_large");
    }
    if (!body.save) return Response.json({ title, html });
    try {
      const item = await save(title, html);
      return Response.json({ title, html, item });
    } catch (error) {
      console.error("[custom-tools/generate] save error:", error);
      return Response.json({ error: "儲存失敗", code: "internal", title, html }, { status: 500 });
    }
  }

  const result = streamObject({
    model: deps.model(),
    system,
    schema: APP_SCHEMA,
    messages,
    onError: ({ error }) => {
      logModelError(error, subject);
    },
  });
  deps.recordUsage(subject, result.usage);

  /**
   * The same NDJSON protocol as /api/generate-html: `title`, `delta` (raw
   * HTML for display only), `done` with the sanitised document (and `item`
   * when saved), or `error`. Only the `done` html may be rendered.
   */
  const encoder = new TextEncoder();
  const progressStream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (payload: unknown) => {
        controller.enqueue(encoder.encode(`${JSON.stringify(payload)}\n`));
      };

      let sentTitle = "";
      let sentHtmlLength = 0;

      try {
        let final: z.infer<typeof APP_SCHEMA>;
        try {
          for await (const partial of result.partialObjectStream) {
            const title = typeof partial.title === "string" ? partial.title : "";
            if (title && title !== sentTitle) {
              sentTitle = title;
              send({ type: "title", title });
            }

            const html = typeof partial.html === "string" ? partial.html : "";
            if (html.length > sentHtmlLength) {
              send({ type: "delta", text: html.slice(sentHtmlLength) });
              sentHtmlLength = html.length;
            }
          }
          final = await result.object;
        } catch (error) {
          logModelError(error, subject);
          send({ type: "error", error: (error as { message?: string })?.message ?? "Unknown error", code: "generation_failed" });
          return;
        }

        const title = final.title.trim();
        const html = ensureHtmlDocument(final.html, title, lang);
        const bytes = utf8ByteLength(html);
        if (bytes > CUSTOM_TOOL_HTML_MAX_BYTES) {
          console.warn("[custom-tools/generate] output too large", { bytes, subject });
          send({ type: "error", error: `生成的 HTML 大於 ${CUSTOM_TOOL_HTML_MAX_LABEL}，請簡化要求`, code: "too_large" });
          return;
        }
        if (!body.save) {
          send({ type: "done", title, html });
          return;
        }
        try {
          const item = await save(title, html);
          send({ type: "done", title, html, item });
        } catch (error) {
          console.error("[custom-tools/generate] save error:", error);
          send({ type: "error", error: "儲存失敗", code: "internal" });
        }
      } finally {
        controller.close();
      }
    },
  });

  return new Response(progressStream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      // Stops nginx / other reverse proxies from buffering the whole stream.
      "X-Accel-Buffering": "no",
    },
  });
}
