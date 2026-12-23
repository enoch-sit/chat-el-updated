"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import ReactMarkdown from "react-markdown";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import {
  ArrowUp,
  ChevronLeft,
  Code2,
  Eye,
  ImagePlus,
  Loader2,
  Maximize2,
  MessageSquare,
  Mic,
  MicOff,
  PanelRight,
  Save,
  Share2,
  Sparkles,
  Square,
  Upload,
  Variable,
  Wrench,
  X,
  LayoutGrid,
} from "lucide-react";
import { ChatAttachmentPreview } from "@/components/ChatAttachmentPreview";
import { ChatAvatar } from "@/components/ChatAvatar";
import { AppShareControlDialog } from "@/components/custom-tools/AppShareControlDialog";
import { useAuth } from "@/components/AuthProvider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { toolIconMap } from "@/contexts/ToolboxContext";
import { basePath, stripTextModeLatex } from "@/lib/utils";
import { filterUploadsWithinLimit } from "@/lib/upload-limits";
import { useVoiceInput } from "@/lib/use-voice-input";
import {
  CUSTOM_TOOL_COLORS,
  CUSTOM_TOOL_DEFAULT_COLOR,
  CUSTOM_TOOL_DEFAULT_ICON,
  CUSTOM_TOOL_GROUP_MAX,
  CUSTOM_TOOL_HTML_MAX_BYTES,
  CUSTOM_TOOL_HTML_MAX_LABEL,
  CUSTOM_TOOL_ICONS,
  CUSTOM_TOOL_SUB_MAX,
  CUSTOM_TOOL_TITLE_MAX,
  customToolsSessionKey,
  utf8ByteLength,
  type AppPermissions,
  type CustomToolItem,
  type CustomToolSummary,
} from "@/lib/custom-tools";
import type { ShareState } from "@/lib/share-control";
import type { SubjectValue } from "@/lib/subjects";
import { injectFullscreenShim, sanitizeAiToolHtml } from "@/app/math/_components/diagram-runtime";
import { injectSpeechShim } from "@/components/custom-tools/speech/speech-shim";
import { useSpeechBridge } from "@/components/custom-tools/speech/useSpeechBridge";
import { injectLogShim } from "@/components/custom-tools/log/log-shim";
import { useLogBridge } from "@/components/custom-tools/log/useLogBridge";
import { RecordingPanel } from "@/components/custom-tools/speech/RecordingPanel";
import { SPEECH_PANEL_COPY } from "@/components/custom-tools/speech/speech-copy";
import { SPEECH_STARTER_PROMPT_EN } from "@/lib/speech/prompt";
import { useCopy, useLocale } from "@/components/LocaleProvider";
import { COMMON_COPY } from "@/lib/i18n/common";
import { defineCopy } from "@/lib/i18n/config";

const COPY = defineCopy({
  "zh-Hant": {
    newTool: "新工具",
    editorLabel: "Tool editor",
    viewerLabel: "Teacher tool",
    nameLabel: "工具名稱",
    namePlaceholder: "例如：分數牆",
    groupLabel: "分組",
    groupPlaceholder: "例如：分數概念（可留空）",
    subLabel: "簡介",
    subPlaceholder: "一句話說明這個工具（可留空）",
    iconLabel: "圖示",
    colorLabel: "顏色",
    codeTab: "HTML 代碼",
    previewTab: "預覽",
    upload: "上傳 HTML 檔",
    codePlaceholder: "在這裏貼上工具的 HTML，或按「上傳 HTML 檔」，也可以把 .html 檔拖到這裏。",
    size: (n: string) => `${n}（上限 ${CUSTOM_TOOL_HTML_MAX_LABEL}）`,
    tooLarge: `HTML 不可大於 ${CUSTOM_TOOL_HTML_MAX_LABEL}。`,
    notHtml: "請選擇 .html 或 .htm 檔案。",
    readFailed: "未能讀取檔案，請再試。",
    previewEmpty: "還沒有 HTML，先到「HTML 代碼」上傳或貼上。",
    fullscreen: "全螢幕",
    exitFullscreen: "退出全螢幕",
    save: "保存",
    saved: "已保存",
    saving: "保存中…",
    saveFailed: "保存失敗，請稍後再試。",
    needName: "請輸入工具名稱。",
    needHtml: "請上傳或輸入工具的 HTML。",
    share: "分享",
    shared: "已分享",
    sharePaused: "已暫停",
    shareScheduled: "已排程",
    shareExpired: "已過期",
    myApps: "我的應用",
    shareTitle: "分享設定：學生、本校老師、時段及功能",
    sharedTitle: "已分享，點擊更改分享設定",
    saveBeforeShare: "保存後才可以分享",
    shareDescription: "選擇哪些班別的學生可以在「老師自訂工具」看到這個工具。可選本校本學年的任何班別。",
    unsavedConfirm: "這個工具有未保存的修改，確定要離開嗎？",
    loadFailed: "未能打開這個工具，可能已被刪除。",
    studentTitle: "選擇老師分享的工具",
    studentIntroMath: "左邊列出老師分享給你的工具。打開一個，就可以一邊用，一邊向右邊的 AI 助手提問。",
    studentIntro: "左邊列出老師分享給你的工具。打開一個就可以使用。",
    genLabel: "AI 生成",
    genPlaceholder: "描述想要的工具，例如：一個可以拖動配對詞語的練習。已有 HTML 時，會按描述修改。",
    genImage: "加入圖片",
    genRemoveImage: "移除圖片",
    generate: "生成",
    generating: "生成中…",
    genFailed: "生成失敗，請稍後再試。",
    genNeedPrompt: "請輸入描述或加入圖片。",
    genHint: "生成後要按「保存」才會儲存。",
    showAssistant: "顯示 AI 助手",
    hideAssistant: "隱藏 AI 助手",
    newChatTitle: "新建聊天",
    emptyChat: "有不明白的地方，可以在這裏問 AI 數學助手。",
    thinking: "思考中...",
    placeholder: "向 AI 數學助手提問...（可直接粘貼圖片）",
    uploadImage: "上傳圖片",
    stopVoice: "停止語音輸入",
    voice: "語音輸入",
    listening: "聆聽中…",
  },
  en: {
    newTool: "New tool",
    editorLabel: "Tool editor",
    viewerLabel: "Teacher tool",
    nameLabel: "Tool name",
    namePlaceholder: "e.g. Fraction wall",
    groupLabel: "Group",
    groupPlaceholder: "e.g. Fraction ideas (optional)",
    subLabel: "Description",
    subPlaceholder: "One line about this tool (optional)",
    iconLabel: "Icon",
    colorLabel: "Colour",
    codeTab: "HTML code",
    previewTab: "Preview",
    upload: "Upload HTML file",
    codePlaceholder: "Paste the tool's HTML here, click “Upload HTML file”, or drop an .html file here.",
    size: (n: string) => `${n} (limit ${CUSTOM_TOOL_HTML_MAX_LABEL})`,
    tooLarge: `The HTML can't be bigger than ${CUSTOM_TOOL_HTML_MAX_LABEL}.`,
    notHtml: "Please choose an .html or .htm file.",
    readFailed: "Couldn't read the file. Please try again.",
    previewEmpty: "No HTML yet. Upload or paste it under “HTML code” first.",
    fullscreen: "Full screen",
    exitFullscreen: "Exit full screen",
    save: "Save",
    saved: "Saved",
    saving: "Saving…",
    saveFailed: "Could not save. Please try again later.",
    needName: "Please enter a tool name.",
    needHtml: "Please upload or type the tool's HTML.",
    share: "Share",
    shared: "Shared",
    sharePaused: "Paused",
    shareScheduled: "Scheduled",
    shareExpired: "Expired",
    myApps: "My apps",
    shareTitle: "Share controls: pupils, teachers, time window and features",
    sharedTitle: "Shared. Click to change the share controls",
    saveBeforeShare: "Save the tool before sharing it",
    shareDescription:
      "Choose which classes can see this tool in Teacher Tools. You can pick any class at your school this school year.",
    unsavedConfirm: "This tool has changes that aren't saved. Leave anyway?",
    loadFailed: "Couldn't open this tool. It may have been deleted.",
    studentTitle: "Choose a tool your teacher shared",
    studentIntroMath:
      "The list on the left shows the tools your teacher has shared with you. Open one to use it and ask the AI helper on the right.",
    studentIntro: "The list on the left shows the tools your teacher has shared with you. Open one to use it.",
    genLabel: "AI generate",
    genPlaceholder:
      "Describe the tool you want, e.g. a drag-and-drop word matching practice. If there is HTML already, it is changed as described.",
    genImage: "Add image",
    genRemoveImage: "Remove image",
    generate: "Generate",
    generating: "Generating…",
    genFailed: "Couldn't generate. Please try again later.",
    genNeedPrompt: "Please type a description or add an image.",
    genHint: "Click “Save” afterwards to keep it.",
    showAssistant: "Show AI helper",
    hideAssistant: "Hide AI helper",
    newChatTitle: "New chat",
    emptyChat: "If anything is unclear, ask the AI maths helper here.",
    thinking: "Thinking...",
    placeholder: "Ask the AI maths helper... (you can paste an image)",
    uploadImage: "Upload image",
    stopVoice: "Stop voice input",
    voice: "Voice input",
    listening: "Listening…",
  },
});

interface Draft {
  title: string;
  sub: string;
  group: string;
  icon: string;
  iconBg: string;
  html: string;
}

const EMPTY_DRAFT: Draft = {
  title: "",
  sub: "",
  group: "",
  icon: CUSTOM_TOOL_DEFAULT_ICON,
  iconBg: CUSTOM_TOOL_DEFAULT_COLOR,
  html: "",
};

function draftOf(item: CustomToolItem): Draft {
  return {
    title: item.title,
    sub: item.sub,
    group: item.group,
    icon: item.icon,
    iconBg: item.iconBg,
    html: item.html,
  };
}

function sameDraft(a: Draft, b: Draft): boolean {
  return (
    a.title === b.title &&
    a.sub === b.sub &&
    a.group === b.group &&
    a.icon === b.icon &&
    a.iconBg === b.iconBg &&
    a.html === b.html
  );
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

/** A short FNV-1a hash, so a new iframe document gets a new speech frame key. */
function hashString(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${text.length}-${(h >>> 0).toString(36)}`;
}

function isHtmlFile(file: File): boolean {
  return /\.html?$/i.test(file.name) || file.type === "text/html";
}

function fileToDataURL(file: File): Promise<string> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result as string);
    reader.readAsDataURL(file);
  });
}

function pastedImages(e: React.ClipboardEvent<HTMLTextAreaElement>): File[] {
  const items = e.clipboardData?.items;
  if (!items) return [];
  const files: File[] = [];
  for (let i = 0; i < items.length; i++) {
    if (items[i].type.startsWith("image/")) {
      const file = items[i].getAsFile();
      if (file) files.push(file);
    }
  }
  return files;
}

/**
 * 老師自訂工具 (topic `custom-tools`) of one subject.
 *
 * The tool list lives in the app sidebar (CustomToolsSidebar, which talks to
 * this workspace through window events) and the workspace is in the middle.
 * Math also has the AI 數學助手 on the right.
 *
 * Roles: a teacher or admin creates tools here (name, group, icon, HTML, typed,
 * uploaded or AI generated) and shares or assigns them; whoever only reads a
 * tool (a pupil, or a teacher opening a colleague's or an assigned tool) just
 * runs it. The server decides through `item.permissions`. The tools themselves
 * have no AI in them. They are HTML run in a sandboxed iframe without
 * `allow-same-origin`, so a tool cannot read the viewer's session or call this
 * site's API as them.
 */
export function CustomToolsWorkspace({ subject }: { subject: SubjectValue }) {
  const copy = useCopy(COPY);
  const common = useCopy(COMMON_COPY);
  const { locale } = useLocale();
  const { user } = useAuth();
  /** Which tool was open, so leaving for /<subject> and coming back reopens it. */
  const SESSION_KEY = customToolsSessionKey(subject);
  const isMath = subject === "math";
  /** Teachers and admins may create tools; what they may do with an open one comes from the server. */
  const canAuthor = user?.role === "teacher" || user?.role === "admin";

  // ── The open tool ────────────────────────────────────────────────────────
  const [toolId, setToolId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  /** The last saved version, to tell whether the draft has unsaved edits. */
  const [savedDraft, setSavedDraft] = useState<Draft | null>(null);
  const [isShared, setIsShared] = useState(false);
  /** The open tool's share state (present when the caller may share it). */
  const [shareState, setShareState] = useState<ShareState | null>(null);
  /** Speech and custom logging as they apply to the caller for the open saved tool. */
  const [runtime, setRuntime] = useState<{ speech: boolean; customLogging: boolean }>({
    speech: true,
    customLogging: false,
  });
  const [isLoadingTool, setIsLoadingTool] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const [view, setView] = useState<"code" | "preview">("code");
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [groupOptions, setGroupOptions] = useState<string[]>([]);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const htmlFileInputRef = useRef<HTMLInputElement>(null);
  const loadRequestRef = useRef(0);
  /** Permissions of the open saved tool; null while editing a new one. */
  const [perms, setPerms] = useState<AppPermissions | null>(null);
  /** Edit UI for a new tool (authors) or a saved one the server lets us edit. */
  const canEdit = toolId ? !!perms?.canEdit : canAuthor;
  const canShare = toolId ? !!perms?.canShare : canAuthor;

  // ── AI generation ────────────────────────────────────────────────────────
  const [genPrompt, setGenPrompt] = useState("");
  const [genImage, setGenImage] = useState<string | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  /** Live code from the model while generating; replaces the code view until done. */
  const [genCode, setGenCode] = useState<string | null>(null);
  const genImageInputRef = useRef<HTMLInputElement>(null);

  const isDirty = canEdit && !sameDraft(draft, savedDraft ?? EMPTY_DRAFT);
  const htmlBytes = useMemo(() => utf8ByteLength(draft.html), [draft.html]);
  // The speech shim (window.ChatElSpeech) and the log shim (window.ChatElLog)
  // go in after sanitizing and only for rendering; saved HTML is never modified.
  const previewDoc = useMemo(
    () => injectLogShim(injectFullscreenShim(injectSpeechShim(sanitizeAiToolHtml(draft.html || null)))),
    [draft.html],
  );
  /** Changes whenever the iframe gets a new document, so the speech bridge resets. */
  const frameKey = useMemo(() => `${toolId ?? "draft"}:${hashString(previewDoc ?? "")}`, [toolId, previewDoc]);
  const speechFrameMounted = !!previewDoc && (canAuthor || !!toolId) && !(canEdit && view === "code");
  const speech = useSpeechBridge({
    iframeRef,
    appId: toolId,
    subject,
    locale,
    frameKey,
    enabled: speechFrameMounted,
  });
  useLogBridge({
    iframeRef,
    appId: toolId,
    customLogging: !!toolId && runtime.customLogging,
    frameKey,
    enabled: speechFrameMounted,
  });

  // ── The chatbot ──────────────────────────────────────────────────────────
  const { messages, setMessages, sendMessage, status, stop } = useChat({
    transport: new DefaultChatTransport({
      api: `${basePath}/api/chat`,
      prepareSendMessagesRequest: ({ id, messages, body, trigger, messageId }) => ({
        body: {
          ...body,
          id,
          messages,
          trigger,
          messageId,
          // An ordinary maths tutor for everyone: the tools carry no AI.
          mode: "question",
          hasQuestion: false,
          topic: "custom-tools",
        },
      }),
    }),
    onError: (error) => console.error("[custom-tools-chat] Error:", error),
  });
  const [chatVisible, setChatVisible] = useState(true);
  const [input, setInput] = useState("");
  const [chatFiles, setChatFiles] = useState<File[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const chatScrollRef = useRef<HTMLDivElement>(null);
  const isAtBottomRef = useRef(true);
  const isLoading = status === "submitted" || status === "streaming";
  const canSend = (!!input.trim() || chatFiles.length > 0) && !isLoading;

  const {
    isListening,
    error: voiceError,
    stop: stopListening,
    toggle: toggleVoice,
    rebase: rebaseDictation,
  } = useVoiceInput({
    lang: "zh-HK",
    messageLang: locale === "en" ? "en" : "zh",
    separator: "",
    getBaseText: () => input,
    onTranscript: setInput,
  });

  const handleInputChange = useCallback(
    (value: string) => {
      setInput(value);
      if (isListening) rebaseDictation(value);
    },
    [isListening, rebaseDictation],
  );

  // useChat's helpers can change identity between renders; the window-event
  // handlers below read them through refs so they don't re-subscribe.
  const setMessagesRef = useRef(setMessages);
  const stopRef = useRef(stop);
  const statusRef = useRef(status);
  const isDirtyRef = useRef(isDirty);
  const toolIdRef = useRef(toolId);
  useEffect(() => {
    setMessagesRef.current = setMessages;
    stopRef.current = stop;
    statusRef.current = status;
    isDirtyRef.current = isDirty;
    toolIdRef.current = toolId;
  });

  const resetChat = useCallback(() => {
    const s = statusRef.current;
    if (s === "streaming" || s === "submitted") stopRef.current?.();
    stopListening();
    setMessagesRef.current?.([]);
    setInput("");
    setChatFiles([]);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }, [stopListening]);

  // ── Opening, clearing, persisting ────────────────────────────────────────
  const refreshGroups = useCallback(() => {
    fetch(`${basePath}/api/custom-tools?subject=${encodeURIComponent(subject)}`, { credentials: "include" })
      .then((res) => (res.ok ? res.json() : { items: [] }))
      .then((data: { items?: CustomToolSummary[] }) => {
        const names = new Set(
          (data.items ?? [])
            .filter((t) => t.permissions?.canEdit)
            .map((t) => t.group.trim())
            .filter(Boolean),
        );
        setGroupOptions([...names].sort((a, b) => a.localeCompare(b, "zh-Hant", { numeric: true })));
      })
      .catch(() => {});
  }, [subject]);

  useEffect(() => {
    if (canAuthor) refreshGroups();
  }, [canAuthor, refreshGroups]);

  const clearTool = useCallback(() => {
    loadRequestRef.current++;
    setToolId(null);
    setDraft(EMPTY_DRAFT);
    setSavedDraft(null);
    setPerms(null);
    setIsShared(false);
    setShareState(null);
    setRuntime({ speech: true, customLogging: false });
    setIsLoadingTool(false);
    setNotice(null);
    setView("code");
    setIsFullscreen(false);
    resetChat();
  }, [resetChat]);

  const openTool = useCallback(
    async (id: string) => {
      const request = ++loadRequestRef.current;
      setIsLoadingTool(true);
      setNotice(null);
      try {
        const res = await fetch(`${basePath}/api/custom-tools/${encodeURIComponent(id)}`, {
          credentials: "include",
        });
        if (!res.ok) throw new Error("load failed");
        const { item } = (await res.json()) as { item: CustomToolItem };
        if (loadRequestRef.current !== request) return;
        setToolId(item.id);
        setDraft(draftOf(item));
        setSavedDraft(draftOf(item));
        setPerms(item.permissions);
        setIsShared(item.sharedWithStudents);
        setShareState(item.shareState ?? null);
        setRuntime(item.runtime ?? { speech: true, customLogging: false });
        // A saved tool opens on its preview; the code is one click away.
        setView("preview");
        setIsFullscreen(false);
        resetChat();
      } catch {
        if (loadRequestRef.current !== request) return;
        setNotice(copy.loadFailed);
        try {
          sessionStorage.removeItem(SESSION_KEY);
        } catch {}
      } finally {
        if (loadRequestRef.current === request) setIsLoadingTool(false);
      }
    },
    [SESSION_KEY, copy.loadFailed, resetChat],
  );

  // Reopen the tool that was open before leaving the page.
  useEffect(() => {
    let id: string | null = null;
    try {
      id = sessionStorage.getItem(SESSION_KEY);
    } catch {}
    if (id) void openTool(id);
    // Mount only: this is the session hand-off.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    try {
      if (toolId) sessionStorage.setItem(SESSION_KEY, toolId);
      else sessionStorage.removeItem(SESSION_KEY);
    } catch {}
    window.dispatchEvent(new CustomEvent("custom-tools:active", { detail: { id: toolId } }));
  }, [SESSION_KEY, toolId]);

  useEffect(() => {
    function confirmLeave(): boolean {
      return !isDirtyRef.current || window.confirm(copy.unsavedConfirm);
    }
    function onOpen(event: Event) {
      const id = (event as CustomEvent<{ id?: string }>).detail?.id;
      if (!id) return;
      if (!confirmLeave()) {
        // Put the highlight back on the tool that is still open.
        window.dispatchEvent(new CustomEvent("custom-tools:active", { detail: { id: toolIdRef.current } }));
        return;
      }
      void openTool(id);
    }
    function onNew() {
      if (!confirmLeave()) return;
      clearTool();
    }
    function onShared(event: Event) {
      const detail = (event as CustomEvent<{ id?: string; sharedWithStudents?: boolean; shareState?: ShareState }>).detail;
      if (detail?.id && detail.id === toolIdRef.current) {
        setIsShared(!!detail.sharedWithStudents);
        if (detail.shareState) setShareState(detail.shareState);
      }
    }
    window.addEventListener("custom-tools:open", onOpen);
    window.addEventListener("custom-tools:new", onNew);
    window.addEventListener("custom-tools:shared", onShared);
    return () => {
      window.removeEventListener("custom-tools:open", onOpen);
      window.removeEventListener("custom-tools:new", onNew);
      window.removeEventListener("custom-tools:shared", onShared);
    };
  }, [clearTool, copy.unsavedConfirm, openTool]);

  // A reload or closing the tab would drop unsaved edits without a word.
  useEffect(() => {
    if (!isDirty) return;
    function onBeforeUnload(e: BeforeUnloadEvent) {
      e.preventDefault();
    }
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [isDirty]);

  // ── Fullscreen from inside the tool ──────────────────────────────────────
  // The sandboxed iframe's origin is "null", so the message is authenticated by
  // its source window instead. See FULLSCREEN_SHIM in diagram-runtime.
  useEffect(() => {
    function onMessage(e: MessageEvent) {
      if (e.source !== iframeRef.current?.contentWindow) return;
      const d = e.data as { source?: string; type?: string };
      if (d?.source !== "math-ai-fullscreen") return;
      if (d.type === "enter") setIsFullscreen(true);
      else if (d.type === "exit") setIsFullscreen(false);
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  const exitFullscreen = useCallback(() => {
    setIsFullscreen(false);
    iframeRef.current?.contentWindow?.postMessage(
      { source: "math-ai-fullscreen-parent", type: "exited" },
      "*",
    );
  }, []);

  useEffect(() => {
    if (!isFullscreen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") exitFullscreen();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isFullscreen, exitFullscreen]);

  // ── Editing ──────────────────────────────────────────────────────────────
  function patchDraft(patch: Partial<Draft>) {
    setDraft((prev) => ({ ...prev, ...patch }));
    setNotice(null);
  }

  async function loadHtmlFile(file: File) {
    if (!isHtmlFile(file)) {
      setNotice(copy.notHtml);
      return;
    }
    if (file.size > CUSTOM_TOOL_HTML_MAX_BYTES) {
      setNotice(copy.tooLarge);
      return;
    }
    try {
      const text = await file.text();
      setDraft((prev) => ({
        ...prev,
        html: text,
        // A fresh tool takes its name from the file until the teacher types one.
        title: prev.title || file.name.replace(/\.html?$/i, "").slice(0, CUSTOM_TOOL_TITLE_MAX),
      }));
      setNotice(null);
      setView("preview");
    } catch {
      setNotice(copy.readFailed);
    }
  }

  async function save() {
    if (!draft.title.trim()) {
      setNotice(copy.needName);
      return;
    }
    if (!draft.html.trim()) {
      setNotice(copy.needHtml);
      return;
    }
    if (htmlBytes > CUSTOM_TOOL_HTML_MAX_BYTES) {
      setNotice(copy.tooLarge);
      return;
    }
    setIsSaving(true);
    setNotice(null);
    try {
      const res = await fetch(
        toolId ? `${basePath}/api/custom-tools/${encodeURIComponent(toolId)}` : `${basePath}/api/custom-tools`,
        {
          method: toolId ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          // The subject is fixed at creation; PATCH must not send it.
          body: JSON.stringify(toolId ? draft : { ...draft, subject }),
        },
      );
      const body = (await res.json().catch(() => ({}))) as { item?: CustomToolItem; error?: string };
      if (!res.ok || !body.item) {
        setNotice(body.error || copy.saveFailed);
        return;
      }
      setToolId(body.item.id);
      setDraft(draftOf(body.item));
      setSavedDraft(draftOf(body.item));
      setPerms(body.item.permissions);
      setIsShared(body.item.sharedWithStudents);
      setShareState(body.item.shareState ?? null);
      setRuntime(body.item.runtime ?? { speech: true, customLogging: false });
      window.dispatchEvent(new CustomEvent("custom-tools:saved"));
      refreshGroups();
    } catch {
      setNotice(copy.saveFailed);
    } finally {
      setIsSaving(false);
    }
  }

  /**
   * Ask the model for a new tool, or for a change to the current HTML. The
   * NDJSON stream is the one /api/generate-html speaks: deltas only feed the
   * live code view, and the draft takes the sanitised HTML from "done".
   * Nothing is saved until 保存.
   */
  async function generate() {
    const prompt = genPrompt.trim();
    if (!prompt && !genImage) {
      setNotice(copy.genNeedPrompt);
      return;
    }
    const request = loadRequestRef.current;
    setIsGenerating(true);
    setNotice(null);
    setView("code");
    setGenCode("");
    try {
      const res = await fetch(`${basePath}/api/custom-tools/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          subject,
          prompt,
          imageData: genImage ?? undefined,
          currentHtml: draft.html || undefined,
          stream: true,
        }),
      });
      if (!res.ok || !res.body) {
        const detail = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(detail.error || copy.genFailed);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let code = "";
      let lastFlush = 0;
      let finalHtml: string | null = null;
      let finalTitle: string | null = null;
      let streamError: string | null = null;

      const handleEvent = (line: string) => {
        if (!line.trim()) return;
        let evt: { type?: string; text?: string; title?: string; html?: string; error?: string };
        try {
          evt = JSON.parse(line);
        } catch {
          return; // partial or malformed line: ignore
        }
        if (evt.type === "delta" && typeof evt.text === "string") {
          code += evt.text;
          // Throttle re-renders: the model emits many small deltas.
          const now = Date.now();
          if (now - lastFlush > 80 && loadRequestRef.current === request) {
            lastFlush = now;
            setGenCode(code);
          }
        } else if (evt.type === "done") {
          finalHtml = typeof evt.html === "string" ? evt.html : null;
          finalTitle = typeof evt.title === "string" ? evt.title : null;
        } else if (evt.type === "error") {
          streamError = evt.error ?? copy.genFailed;
        }
      };

      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let newline = buffer.indexOf("\n");
        while (newline !== -1) {
          handleEvent(buffer.slice(0, newline));
          buffer = buffer.slice(newline + 1);
          newline = buffer.indexOf("\n");
        }
      }
      handleEvent(buffer);

      // Another tool was opened (or a new one started) meanwhile: drop the result.
      if (loadRequestRef.current !== request) return;
      if (streamError) throw new Error(streamError);
      if (finalHtml === null) throw new Error(copy.genFailed);
      const html: string = finalHtml;
      const title = (finalTitle ?? "").slice(0, CUSTOM_TOOL_TITLE_MAX);
      setDraft((prev) => ({ ...prev, html, title: prev.title || title }));
      setGenPrompt("");
      setGenImage(null);
      setView("preview");
    } catch (err) {
      if (loadRequestRef.current === request) {
        setNotice(err instanceof Error && err.message ? err.message : copy.genFailed);
      }
    } finally {
      setIsGenerating(false);
      setGenCode(null);
    }
  }

  // ── Chat ─────────────────────────────────────────────────────────────────
  const handleChatScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    isAtBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  }, []);

  useEffect(() => {
    const el = chatScrollRef.current;
    if (el && isAtBottomRef.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  async function doSend() {
    if (!canSend) return;
    if (isListening) stopListening();
    const fileParts = await Promise.all(
      chatFiles.map(async (file) => ({
        type: "file" as const,
        mediaType: file.type,
        filename: file.name,
        url: await fileToDataURL(file),
      })),
    );
    sendMessage({
      text: input.trim() || "（見圖片）",
      ...(fileParts.length > 0 ? { files: fileParts } : {}),
    });
    setInput("");
    setChatFiles([]);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  function handleChatFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const files = e.target.files;
    if (files) {
      const incoming = Array.from(files).filter((f) => f.type.startsWith("image/"));
      setChatFiles((prev) => [...prev, ...filterUploadsWithinLimit(prev, incoming)]);
    }
    e.target.value = "";
  }

  // ── Render ───────────────────────────────────────────────────────────────
  const HeaderIcon = toolIconMap[draft.icon] ?? Variable;
  const hasTool = canAuthor || !!toolId;

  const iframe = previewDoc ? (
    <iframe
      // Remount per tool so a previous tool's state never leaks into the next.
      key={toolId ?? "draft"}
      ref={iframeRef}
      srcDoc={previewDoc}
      sandbox="allow-scripts"
      allow="fullscreen"
      allowFullScreen
      className={
        isFullscreen
          ? "fixed inset-0 z-[2147483647] h-screen w-screen border-0 bg-white"
          : "h-full min-h-0 w-full rounded-b-[8px]"
      }
      title={draft.title || copy.newTool}
    />
  ) : null;

  return (
    <div className="relative flex flex-1 overflow-hidden bg-white text-[#080808]">
      <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(160deg,_#ffffff_0%,_#fff8f3_45%,_#ffffff_100%)]" />

      {/* ── Middle: the workspace ─────────────────────────────────────── */}
      <div className="relative flex min-w-0 flex-1 flex-col border-r border-[#d8d8d8]">
        <div className="flex h-[57px] shrink-0 items-center justify-between border-b border-[#d8d8d8] bg-white/95 px-4">
          <div className="flex items-center gap-1">
            <SidebarTrigger />
            <Link
              href={`/${subject}`}
              // Client-side navigation never fires beforeunload, so unsaved
              // edits need their own warning here.
              onClick={(e) => {
                if (isDirty && !window.confirm(copy.unsavedConfirm)) e.preventDefault();
              }}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <ChevronLeft className="size-4" />
              {common.subjects[subject]}
            </Link>
            {user?.role === "teacher" && (
              <Link
                href="/teacher/apps"
                onClick={(e) => {
                  if (isDirty && !window.confirm(copy.unsavedConfirm)) e.preventDefault();
                }}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <LayoutGrid className="size-4" />
                {copy.myApps}
              </Link>
            )}
          </div>
          {isMath && !chatVisible && (
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => setChatVisible(true)}
              className="rounded-[4px] border border-[#d8d8d8] bg-white/90 shadow-sm"
              title={copy.showAssistant}
            >
              <PanelRight className="size-4" />
            </Button>
          )}
        </div>

        {!hasTool ? (
          /* ── Pupil, nothing open yet ───────────────────────────────── */
          <div className="flex flex-1 items-center justify-center p-6">
            <div className="flex max-w-md flex-col items-center rounded-[8px] border border-dashed border-[#d8d8d8] bg-white/70 px-6 py-12 text-center">
              <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-[8px] bg-[#ea580c]/10 text-[#ea580c]">
                {isLoadingTool ? <Loader2 className="size-7 animate-spin" /> : <Wrench className="size-7" />}
              </div>
              <p className="text-lg font-semibold">{copy.studentTitle}</p>
              <p className="mt-1.5 text-sm text-[#5a5a5a]">{isMath ? copy.studentIntroMath : copy.studentIntro}</p>
              {notice && <p className="mt-3 text-sm text-destructive">{notice}</p>}
            </div>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col overflow-auto p-4">
            <div className="mx-auto flex min-h-0 w-full flex-1 flex-col rounded-[8px] border border-[#d8d8d8] bg-white shadow-[0px_13px_13px_rgba(0,0,0,0.06),0px_3px_7px_rgba(0,0,0,0.08)]">
              {/* Card header: name and actions */}
              <div className="flex items-start justify-between gap-3 border-b border-[#d8d8d8] px-4 py-3">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span
                    className={`inline-flex size-8 shrink-0 items-center justify-center rounded-md ${draft.iconBg} text-white`}
                  >
                    <HeaderIcon className="size-4" strokeWidth={2.5} />
                  </span>
                  <div className="min-w-0">
                    <p className="text-[10px] font-semibold uppercase tracking-[1px] text-[#ababab]">
                      {canEdit ? copy.editorLabel : copy.viewerLabel}
                      {draft.group && ` · ${draft.group}`}
                    </p>
                    <p className="truncate text-sm font-semibold">{draft.title || copy.newTool}</p>
                    {!canEdit && draft.sub && (
                      <p className="truncate text-xs text-[#5a5a5a]">{draft.sub}</p>
                    )}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {isLoadingTool && <Loader2 className="size-4 animate-spin text-muted-foreground" />}
                  {previewDoc && (!canEdit || view === "preview") && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setIsFullscreen(true)}
                      className="rounded-[4px] border-[#d8d8d8] bg-white"
                      title={copy.fullscreen}
                    >
                      <Maximize2 className="size-4" />
                    </Button>
                  )}
                  {canEdit && (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        variant={isDirty || !toolId ? "default" : "outline"}
                        onClick={() => void save()}
                        disabled={isSaving || isGenerating || (!isDirty && !!toolId)}
                        className={
                          isDirty || !toolId
                            ? "rounded-[4px] bg-[#146ef5] text-white hover:bg-[#0055d4]"
                            : "rounded-[4px] border-[#d8d8d8] bg-white text-[#080808] hover:bg-[#f7f7f7]"
                        }
                      >
                        {isSaving ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
                        {isSaving ? copy.saving : isDirty || !toolId ? copy.save : copy.saved}
                      </Button>
                    </>
                  )}
                  {canEdit && canShare && (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        variant={shareState && shareState !== "private" ? "default" : "outline"}
                        onClick={() => setShareOpen(true)}
                        disabled={!toolId}
                        title={
                          !toolId
                            ? copy.saveBeforeShare
                            : shareState && shareState !== "private"
                              ? copy.sharedTitle
                              : copy.shareTitle
                        }
                        className={
                          shareState === "active"
                            ? "rounded-[4px] bg-[#16a34a] text-white hover:bg-[#15803d]"
                            : shareState === "paused" || shareState === "scheduled" || shareState === "expired"
                              ? "rounded-[4px] bg-[#d97706] text-white hover:bg-[#b45309]"
                              : "rounded-[4px] border-[#d8d8d8] bg-white text-[#080808] hover:bg-[#f7f7f7]"
                        }
                      >
                        <Share2 className="size-4" />
                        {shareState === "active"
                          ? copy.shared
                          : shareState === "paused"
                            ? copy.sharePaused
                            : shareState === "scheduled"
                              ? copy.shareScheduled
                              : shareState === "expired"
                                ? copy.shareExpired
                                : copy.share}
                      </Button>
                    </>
                  )}
                </div>
              </div>

              {notice && (
                <p role="alert" className="border-b border-[#fecaca] bg-[#fef2f2] px-4 py-2 text-sm text-[#b91c1c]">
                  {notice}
                </p>
              )}

              {canEdit && (
                /* ── Tool details ─────────────────────────────────────── */
                <div className="grid gap-3 border-b border-[#d8d8d8] px-4 py-3 sm:grid-cols-[2fr_1fr]">
                  <label className="flex flex-col gap-1 text-xs font-medium text-[#5a5a5a]">
                    {copy.nameLabel}
                    <Input
                      value={draft.title}
                      maxLength={CUSTOM_TOOL_TITLE_MAX}
                      placeholder={copy.namePlaceholder}
                      onChange={(e) => patchDraft({ title: e.target.value })}
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-xs font-medium text-[#5a5a5a]">
                    {copy.groupLabel}
                    <Input
                      value={draft.group}
                      maxLength={CUSTOM_TOOL_GROUP_MAX}
                      placeholder={copy.groupPlaceholder}
                      list="custom-tool-groups"
                      onChange={(e) => patchDraft({ group: e.target.value })}
                    />
                    <datalist id="custom-tool-groups">
                      {groupOptions.map((g) => (
                        <option key={g} value={g} />
                      ))}
                    </datalist>
                  </label>
                  <label className="flex flex-col gap-1 text-xs font-medium text-[#5a5a5a] sm:col-span-2">
                    {copy.subLabel}
                    <Input
                      value={draft.sub}
                      maxLength={CUSTOM_TOOL_SUB_MAX}
                      placeholder={copy.subPlaceholder}
                      onChange={(e) => patchDraft({ sub: e.target.value })}
                    />
                  </label>
                  <div className="flex flex-wrap items-center gap-x-5 gap-y-2 sm:col-span-2">
                    <div className="flex flex-wrap items-center gap-1">
                      <span className="mr-1 text-xs font-medium text-[#5a5a5a]">{copy.iconLabel}</span>
                      {CUSTOM_TOOL_ICONS.map((key) => {
                        const Icon = toolIconMap[key] ?? Variable;
                        const selected = draft.icon === key;
                        return (
                          <button
                            key={key}
                            type="button"
                            aria-label={key}
                            aria-pressed={selected}
                            onClick={() => patchDraft({ icon: key })}
                            className={`flex size-7 items-center justify-center rounded-md border ${
                              selected
                                ? "border-[#146ef5] bg-[#146ef5]/10 text-[#146ef5]"
                                : "border-[#d8d8d8] text-[#5a5a5a] hover:bg-[#f7f7f7]"
                            }`}
                          >
                            <Icon className="size-3.5" strokeWidth={2.5} />
                          </button>
                        );
                      })}
                    </div>
                    <div className="flex flex-wrap items-center gap-1">
                      <span className="mr-1 text-xs font-medium text-[#5a5a5a]">{copy.colorLabel}</span>
                      {CUSTOM_TOOL_COLORS.map((color) => (
                        <button
                          key={color}
                          type="button"
                          aria-label={color}
                          aria-pressed={draft.iconBg === color}
                          onClick={() => patchDraft({ iconBg: color })}
                          className={`size-6 rounded-full ${color} ${
                            draft.iconBg === color ? "ring-2 ring-[#146ef5] ring-offset-2" : ""
                          }`}
                        />
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {canEdit && (
                /* ── AI generation ─────────────────────────────────────── */
                <div className="flex flex-col gap-2 border-b border-[#d8d8d8] px-4 py-3">
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#5a5a5a]">
                    <Sparkles className="size-3.5 text-[#ea580c]" />
                    {copy.genLabel}
                  </span>
                  {subject === "english" && (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={isGenerating}
                        onClick={() => setGenPrompt(SPEECH_STARTER_PROMPT_EN)}
                        className="h-7 rounded-full border-[#d8d8d8] bg-white px-3 text-xs"
                      >
                        <Mic className="size-3.5" />
                        {SPEECH_PANEL_COPY[locale].starterChip}
                      </Button>
                    </div>
                  )}
                  <Textarea
                    value={genPrompt}
                    disabled={isGenerating}
                    placeholder={copy.genPlaceholder}
                    onChange={(e) => setGenPrompt(e.target.value)}
                    onPaste={(e) => {
                      const image = pastedImages(e)[0];
                      if (!image) return;
                      e.preventDefault();
                      void fileToDataURL(image).then(setGenImage);
                    }}
                    className="min-h-[60px] resize-y text-sm"
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={isGenerating}
                      onClick={() => genImageInputRef.current?.click()}
                      className="rounded-[4px] border-[#d8d8d8] bg-white"
                    >
                      <ImagePlus className="size-4" />
                      {copy.genImage}
                    </Button>
                    <input
                      ref={genImageInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void fileToDataURL(file).then(setGenImage);
                        e.target.value = "";
                      }}
                    />
                    {genImage && (
                      <span className="relative inline-flex">
                        <img
                          src={genImage}
                          alt=""
                          className="h-9 w-9 rounded-[4px] border border-[#d8d8d8] object-cover"
                        />
                        <button
                          type="button"
                          aria-label={copy.genRemoveImage}
                          title={copy.genRemoveImage}
                          disabled={isGenerating}
                          onClick={() => setGenImage(null)}
                          className="absolute -right-1.5 -top-1.5 flex size-4 items-center justify-center rounded-full bg-[#080808] text-white"
                        >
                          <X className="size-3" />
                        </button>
                      </span>
                    )}
                    <span className="text-xs text-[#ababab]">{copy.genHint}</span>
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => void generate()}
                      disabled={isGenerating || (!genPrompt.trim() && !genImage)}
                      className="ml-auto rounded-[4px] bg-[#ea580c] text-white hover:bg-[#c2410c]"
                    >
                      {isGenerating ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
                      {isGenerating ? copy.generating : copy.generate}
                    </Button>
                  </div>
                </div>
              )}

              {canEdit && (
                /* ── Code / preview switch ─────────────────────────────── */
                <div className="flex flex-wrap items-center gap-2 border-b border-[#d8d8d8] px-4 py-2">
                  <div className="inline-flex rounded-[6px] border border-[#d8d8d8] p-0.5">
                    {(["code", "preview"] as const).map((v) => (
                      <button
                        key={v}
                        type="button"
                        onClick={() => setView(v)}
                        className={`inline-flex items-center gap-1.5 rounded-[4px] px-3 py-1 text-xs font-medium ${
                          view === v ? "bg-[#146ef5] text-white" : "text-[#5a5a5a] hover:bg-[#f7f7f7]"
                        }`}
                      >
                        {v === "code" ? <Code2 className="size-3.5" /> : <Eye className="size-3.5" />}
                        {v === "code" ? copy.codeTab : copy.previewTab}
                      </button>
                    ))}
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => htmlFileInputRef.current?.click()}
                    className="rounded-[4px] border-[#d8d8d8] bg-white"
                  >
                    <Upload className="size-4" />
                    {copy.upload}
                  </Button>
                  <input
                    ref={htmlFileInputRef}
                    type="file"
                    accept=".html,.htm,text/html"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void loadHtmlFile(file);
                      e.target.value = "";
                    }}
                  />
                  <span
                    className={`ml-auto text-xs tabular-nums ${
                      htmlBytes > CUSTOM_TOOL_HTML_MAX_BYTES ? "text-[#b91c1c]" : "text-[#ababab]"
                    }`}
                  >
                    {copy.size(formatBytes(htmlBytes))}
                  </span>
                </div>
              )}

              {/* ── The tool ──────────────────────────────────────────────── */}
              <div className="relative min-h-[360px] flex-1">
                {canEdit && view === "code" ? (
                  <textarea
                    value={genCode ?? draft.html}
                    readOnly={genCode !== null}
                    spellCheck={false}
                    placeholder={copy.codePlaceholder}
                    onChange={(e) => patchDraft({ html: e.target.value })}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      const file = e.dataTransfer.files?.[0];
                      if (!file) return;
                      e.preventDefault();
                      void loadHtmlFile(file);
                    }}
                    className="absolute inset-0 h-full w-full resize-none rounded-b-[8px] bg-[#0f172a] p-4 font-mono text-xs leading-relaxed text-[#e2e8f0] outline-none placeholder:text-[#64748b]"
                  />
                ) : iframe ? (
                  <>
                    <div className="absolute inset-0">{iframe}</div>
                    {/* After the iframe, so it paints above it in pseudo-fullscreen too. */}
                    <RecordingPanel
                      state={speech.panel}
                      locale={locale}
                      fullscreen={isFullscreen}
                      onRecord={speech.onRecord}
                      onStop={speech.onStop}
                      onCancel={speech.onCancel}
                      onPlay={speech.onPlay}
                    />
                  </>
                ) : (
                  <p className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-[#5a5a5a]">
                    {isLoadingTool ? <Loader2 className="size-5 animate-spin" /> : copy.previewEmpty}
                  </p>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ── Right: the AI maths assistant ───────────────────────────────── */}
      {isMath && chatVisible && (
        <div className="relative flex w-[360px] shrink-0 flex-col min-h-0 bg-white/95">
          <div className="border-b border-[#d8d8d8] px-4 py-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="flex h-8 w-8 items-center justify-center rounded-[4px] bg-[#146ef5] text-white">
                  <MessageSquare className="size-4" />
                </div>
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-[1px] text-[#ababab]">
                    Math assistant
                  </p>
                  <p className="text-sm font-semibold">AI Chatbot</p>
                </div>
              </div>
              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  size="sm"
                  onClick={resetChat}
                  className="rounded-[4px] bg-[#146ef5] px-2.5 text-xs font-semibold text-white hover:bg-[#0055d4]"
                  title={copy.newChatTitle}
                >
                  New Chat
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => setChatVisible(false)}
                  className="rounded-[4px]"
                  title={copy.hideAssistant}
                >
                  <PanelRight className="size-4" />
                </Button>
              </div>
            </div>
          </div>

          <div
            ref={chatScrollRef}
            onScroll={handleChatScroll}
            className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4"
          >
            {messages.length === 0 && (
              <p className="px-1 py-6 text-center text-sm text-[#5a5a5a]">{copy.emptyChat}</p>
            )}
            {messages.map((message) => (
              <div
                key={message.id}
                className={`flex items-start gap-2 ${message.role === "user" ? "justify-end" : "justify-start"}`}
              >
                {message.role === "assistant" && (
                  <ChatAvatar role="assistant" className="h-8 w-8 rounded-[4px] shadow-[2px_2px_0px_#080808]" />
                )}
                <div
                  className={`min-w-0 max-w-[85%] rounded-[8px] px-3 py-2 text-sm leading-relaxed shadow-[2px_2px_0px_#080808] ${
                    message.role === "user"
                      ? "bg-[#146ef5] text-white"
                      : "border border-[#d8d8d8] bg-white text-[#080808]"
                  }`}
                >
                  {message.parts.some((p) => p.type === "file") && (
                    <div className="not-prose mb-1.5 flex flex-wrap gap-1.5">
                      {message.parts
                        .filter(
                          (p): p is { type: "file"; mediaType: string; url: string; filename?: string } =>
                            p.type === "file" && p.mediaType.startsWith("image/"),
                        )
                        .map((filePart, i) => (
                          <img
                            key={i}
                            src={filePart.url}
                            alt={filePart.filename ?? "uploaded image"}
                            className="max-h-[200px] max-w-[200px] rounded-[4px] border border-white/30 object-contain"
                          />
                        ))}
                    </div>
                  )}
                  {message.parts
                    .filter((part): part is { type: "text"; text: string } => part.type === "text")
                    .map((part, i) => (
                      <div
                        key={i}
                        className={`prose prose-sm max-w-none break-words [overflow-wrap:anywhere] prose-p:my-2 prose-li:my-1 prose-headings:my-2 [&_.katex-display]:max-w-full [&_.katex-display]:overflow-x-auto [&_.katex-display]:overflow-y-hidden ${
                          message.role === "user" ? "prose-invert prose-p:my-1 [&_.katex]:text-white" : ""
                        }`}
                      >
                        <ReactMarkdown
                          remarkPlugins={[remarkMath]}
                          rehypePlugins={[[rehypeKatex, { strict: false }]]}
                        >
                          {message.role === "user" ? stripTextModeLatex(part.text) : part.text}
                        </ReactMarkdown>
                      </div>
                    ))}
                </div>
                {message.role === "user" && (
                  <ChatAvatar role="user" className="h-8 w-8 rounded-[4px] border border-[#d8d8d8] bg-white" />
                )}
              </div>
            ))}
            {isLoading && messages[messages.length - 1]?.role !== "assistant" && (
              <div className="flex items-start gap-2">
                <ChatAvatar role="assistant" className="h-8 w-8 rounded-[4px] shadow-[2px_2px_0px_#080808]" />
                <div className="rounded-[8px] border border-[#d8d8d8] bg-white px-3 py-2 text-sm text-[#5a5a5a]">
                  <span className="animate-pulse">{copy.thinking}</span>
                </div>
              </div>
            )}
          </div>

          <div className="border-t border-[#d8d8d8] bg-white px-3 py-3">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void doSend();
              }}
            >
              <div className="relative w-full rounded-[8px] border border-[#d8d8d8] bg-white shadow-[0px_13px_13px_rgba(0,0,0,0.06),0px_3px_7px_rgba(0,0,0,0.08)]">
                <ChatAttachmentPreview
                  files={chatFiles}
                  onRemove={(index) => setChatFiles((prev) => prev.filter((_, i) => i !== index))}
                  variant="square"
                />
                <Textarea
                  placeholder={copy.placeholder}
                  value={input}
                  onChange={(e) => handleInputChange(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      void doSend();
                    }
                  }}
                  onPaste={(e) => {
                    const images = pastedImages(e);
                    if (images.length === 0) return;
                    e.preventDefault();
                    setChatFiles((prev) => [...prev, ...filterUploadsWithinLimit(prev, images)]);
                  }}
                  className="max-h-[160px] min-h-[58px] resize-none overflow-y-auto border-0 bg-transparent px-3 pb-10 pt-3 text-sm shadow-none focus-visible:ring-0"
                />
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  onChange={handleChatFileChange}
                  className="hidden"
                />
                <div className="absolute bottom-1.5 left-1.5 right-1.5 flex items-center justify-between">
                  <div className="flex items-center gap-1">
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      onClick={() => fileInputRef.current?.click()}
                      className="rounded-[4px] border border-[#d8d8d8] bg-white"
                      title={copy.uploadImage}
                    >
                      <ImagePlus className="size-3.5 text-[#5a5a5a]" />
                    </Button>
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      onClick={toggleVoice}
                      className={`rounded-[4px] border bg-white ${
                        isListening ? "border-red-400 text-red-500" : "border-[#d8d8d8] text-[#080808]"
                      }`}
                      title={isListening ? copy.stopVoice : copy.voice}
                      aria-label={isListening ? copy.stopVoice : copy.voice}
                    >
                      {isListening ? <MicOff className="size-3.5" /> : <Mic className="size-3.5 text-[#5a5a5a]" />}
                    </Button>
                    {isListening && (
                      <span aria-live="polite" className="animate-pulse text-[11px] font-medium text-red-500">
                        {copy.listening}
                      </span>
                    )}
                    {!isListening && voiceError && (
                      <span role="alert" className="text-[11px] font-medium text-red-500">
                        {voiceError.message}
                      </span>
                    )}
                  </div>
                  {isLoading ? (
                    <Button type="button" size="icon-sm" variant="outline" className="rounded-[4px]" onClick={stop}>
                      <Square className="size-3" />
                    </Button>
                  ) : (
                    <Button
                      type="submit"
                      size="icon-sm"
                      className="rounded-[4px] bg-[#146ef5] text-white hover:bg-[#0055d4]"
                      disabled={!canSend}
                    >
                      <ArrowUp className="size-3.5" />
                    </Button>
                  )}
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Pseudo-fullscreen has to be leavable without a keyboard (iPad). Placed
          last so it paints above the iframe at the same z-index. */}
      {isFullscreen && (
        <Button
          type="button"
          size="sm"
          onClick={exitFullscreen}
          className="fixed right-3 top-3 z-[2147483647] rounded-[4px] bg-[#080808]/80 text-white hover:bg-[#080808]"
        >
          <X className="size-4" />
          {copy.exitFullscreen}
        </Button>
      )}

      {shareOpen && toolId && (
        <AppShareControlDialog
          appId={toolId}
          appTitle={draft.title}
          onClose={() => setShareOpen(false)}
          onSaved={(res) => {
            setIsShared(res.sharedWithStudents);
            setShareState(res.shareState);
            // Only the owner or an admin can open this dialog: their own school
            // policy is the owner's (or none), so the effective logging flag
            // follows the saved switch and the owner's school policy. Speech
            // always stays allowed for an editor.
            setRuntime((prev) => ({
              speech: prev.speech,
              customLogging: res.customLoggingEnabled && res.sharePolicy.allowCustomLogging,
            }));
            window.dispatchEvent(
              new CustomEvent("custom-tools:shared", {
                detail: { id: res.id, sharedWithStudents: res.sharedWithStudents, shareState: res.shareState },
              }),
            );
            window.dispatchEvent(new CustomEvent("custom-tools:saved"));
          }}
        />
      )}
    </div>
  );
}
