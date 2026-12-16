"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { KeyRound, Loader2 } from "lucide-react";
import Header from "@/components/Header";
import { useAuth } from "@/components/AuthProvider";
import { useCopy, useLocale } from "@/components/LocaleProvider";
import CopyButton from "@/components/access-tokens/CopyButton";
import TokenReveal from "@/components/access-tokens/TokenReveal";
import { COMMON_COPY } from "@/lib/i18n/common";
import { defineCopy } from "@/lib/i18n/config";
import {
  apiFetch,
  buildSnippets,
  DEFAULT_EXPIRY,
  ENV_VAR,
  EXPIRY_OPTIONS,
  formatDateTime,
  mcpEndpoint,
  TOOL_LABELS,
  toolListFor,
  type LimitInfo,
  type McpRole,
  type TokenItem,
} from "@/lib/access-tokens/client";

const COPY = defineCopy({
  "zh-Hant": {
    backToSubjects: "返回科目",
    title: "MCP 存取權杖",
    intro:
      "建立個人存取權杖，讓 Kiro、Cursor、Gemini CLI 或 chat-el 命令列工具（環境變數 CHAT_EL_MCP_TOKEN）透過遠端 MCP 以你的身分使用工具。可用的工具取決於你的帳戶角色。權杖擁有與你相同的權限，請妥善保管。",
    signInRequired: "請先登入。",
    signIn: "登入",
    manageAll: "管理所有帳戶的權杖 →",
    defaultIssued: "已為你的帳戶建立預設權杖，它只會顯示這一次。",
    defaultLimit: "已達有效權杖上限，未能建立預設權杖。請先撤銷舊的權杖。",
    defaultInactive: "預設權杖已撤銷或過期，請建立新的權杖。",
    activeCount: (active: number, max: number) => `有效權杖：${active} / ${max}`,
    createdBy: "建立者",
    created: "建立於",
    revokedAt: "撤銷於",
    revokedBy: "撤銷者",
    defaultBadge: "預設",
    adminBadge: "由管理員建立",
    createHeading: "建立權杖",
    atLimit: "已達有效權杖上限，請先撤銷舊的權杖。",
    nameLabel: "名稱",
    namePlaceholder: "例如：我的筆電 Kiro",
    expiryLabel: "有效期",
    days: (n: number) => `${n} 日`,
    create: "建立",
    creating: "建立中…",
    newToken: "新權杖",
    defaultTokenTitle: "你的預設權杖",
    newTokenWarning: `此權杖只會顯示這一次。請立即複製並存放在環境變數 ${ENV_VAR} 中，不要寫入共用或提交到版本庫的設定檔。`,
    dismiss: "我已複製並妥善保存",
    copy: "複製",
    copied: "已複製",
    listHeading: "我的權杖",
    empty: "尚未建立任何權杖。",
    status: { active: "有效", expired: "已過期", revoked: "已撤銷" },
    lastUsed: "最近使用",
    never: "從未",
    expires: "到期",
    revoke: "撤銷",
    confirmRevoke: (name: string) => `確定撤銷權杖「${name}」？使用它的用戶端將立即失去存取權。`,
    toolsHeading: "可用工具",
    toolCount: (n: number) => `${n} 個工具`,
    toolsNote: "伺服器會在每次呼叫時再次檢查權限。",
    endpointHeading: "連線設定",
    endpointLabel: "MCP 端點",
    snippetsNote: `以下設定從環境變數 ${ENV_VAR} 讀取權杖。完整說明見 docs/mcp-remote.md。`,
    cliNote: "命令列工具及本機 stdio 伺服器的用法見 docs/mcp-remote.md 第 9 節。",
    requestFailed: "請求失敗",
  },
  en: {
    backToSubjects: "Back to subjects",
    title: "MCP access tokens",
    intro:
      "Create a personal access token so Kiro, Cursor, Gemini CLI or the chat-el CLI (environment variable CHAT_EL_MCP_TOKEN) can use tools as you through the remote MCP endpoint. Which tools you get depends on your account's role. A token has the same permissions as you, so keep it safe.",
    signInRequired: "Please sign in.",
    signIn: "Sign in",
    manageAll: "Manage all accounts' tokens →",
    defaultIssued: "A default token was created for your account. It is shown only this once.",
    defaultLimit: "Your account is at its active-token limit, so no default token was created. Revoke an old token first.",
    defaultInactive: "Your default token was revoked or has expired. Create a new token.",
    activeCount: (active: number, max: number) => `Active tokens: ${active} / ${max}`,
    createdBy: "Created by",
    created: "Created",
    revokedAt: "Revoked",
    revokedBy: "Revoked by",
    defaultBadge: "Default",
    adminBadge: "Created by an admin",
    createHeading: "Create a token",
    atLimit: "You are at your active-token limit. Revoke an old token first.",
    nameLabel: "Name",
    namePlaceholder: "e.g. Kiro on my laptop",
    expiryLabel: "Expires in",
    days: (n: number) => `${n} days`,
    create: "Create",
    creating: "Creating…",
    newToken: "New token",
    defaultTokenTitle: "Your default token",
    newTokenWarning: `This token is shown only once. Copy it now and store it in the environment variable ${ENV_VAR}, not in a shared or committed config file.`,
    dismiss: "I have copied and stored it",
    copy: "Copy",
    copied: "Copied",
    listHeading: "Your tokens",
    empty: "No tokens yet.",
    status: { active: "Active", expired: "Expired", revoked: "Revoked" },
    lastUsed: "Last used",
    never: "never",
    expires: "Expires",
    revoke: "Revoke",
    confirmRevoke: (name: string) =>
      `Revoke the token "${name}"? Clients using it lose access immediately.`,
    toolsHeading: "Available tools",
    toolCount: (n: number) => `${n} tools`,
    toolsNote: "The server checks permissions again on every call.",
    endpointHeading: "Connection settings",
    endpointLabel: "MCP endpoint",
    snippetsNote: `These configs read the token from the environment variable ${ENV_VAR}. See docs/mcp-remote.md for details.`,
    cliNote: "The CLI and the local stdio server are described in docs/mcp-remote.md section 9.",
    requestFailed: "Request failed",
  },
});

type ListBody = { items?: TokenItem[]; limit?: LimitInfo; role?: McpRole };
type ClaimBody = { issued?: boolean; token?: string | null; reason?: string };

function Notice({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-[10px] border border-[#d8d8d8] bg-white p-6 text-center text-sm text-[#5a5a5a]">
      {children}
    </div>
  );
}

function Card({ children }: { children: React.ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col gap-3 rounded-[10px] border border-[#d8d8d8] bg-white p-5">
      {children}
    </section>
  );
}

export default function AccessTokensPage() {
  const { user, loading: authLoading } = useAuth();
  const copy = useCopy(COPY);
  const common = useCopy(COMMON_COPY);
  const { locale } = useLocale();
  const signedIn = Boolean(user);

  const [items, setItems] = useState<TokenItem[]>([]);
  const [limit, setLimit] = useState<LimitInfo | null>(null);
  const [role, setRole] = useState<McpRole | null>(null);
  const [defaultNotice, setDefaultNotice] = useState<"issued" | "limit" | null>(null);
  // The default token is claimed once per page load; the server issues it at
  // most once per account, so a repeat claim only answers issued:false.
  const claimed = useRef(false);
  const [listLoading, setListLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [signedOut, setSignedOut] = useState(false);
  const [name, setName] = useState("");
  const [expiresInDays, setExpiresInDays] = useState<number>(DEFAULT_EXPIRY);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  // Plaintext lives only here, in component state; it is never stored elsewhere.
  const [newToken, setNewToken] = useState<{ value: string; kind: "default" | "created" } | null>(null);
  const [origin, setOrigin] = useState("");

  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);

  const load = useCallback(async (): Promise<boolean> => {
    setListLoading(true);
    try {
      const res = await apiFetch<ListBody>("/api/access-tokens");
      if (res.kind === "signedOut") {
        setSignedOut(true);
        return false;
      }
      if (res.kind === "error") {
        setError(res.message);
        return false;
      }
      setItems(res.data?.items ?? []);
      setLimit(res.data?.limit ?? null);
      setRole(res.data?.role ?? null);
      return true;
    } finally {
      setListLoading(false);
    }
  }, []);

  const claimDefault = useCallback(async () => {
    const res = await apiFetch<ClaimBody>("/api/access-tokens/default", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    if (res.kind === "signedOut") {
      setSignedOut(true);
      return;
    }
    if (res.kind === "error") {
      setError(res.message);
      return;
    }
    if (res.data?.issued && res.data.token) {
      setNewToken({ value: res.data.token, kind: "default" });
      setDefaultNotice("issued");
      await load();
    } else if (res.data?.reason === "limit") {
      setDefaultNotice("limit");
    }
  }, [load]);

  useEffect(() => {
    if (authLoading) return;
    if (!signedIn) {
      setListLoading(false);
      return;
    }
    void (async () => {
      const loaded = await load();
      if (loaded && !claimed.current) {
        claimed.current = true;
        await claimDefault();
      }
    })();
  }, [authLoading, signedIn, load, claimDefault]);

  const atLimit = Boolean(limit && limit.active >= limit.maxActive);

  async function onCreate(event: React.FormEvent) {
    event.preventDefault();
    if (!name.trim() || creating || atLimit) return;
    setCreating(true);
    setError(null);
    setCreateError(null);
    try {
      const res = await apiFetch<{ token: string }>("/api/access-tokens", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), expiresInDays }),
      });
      if (res.kind === "signedOut") {
        setSignedOut(true);
        return;
      }
      if (res.kind === "error") {
        if (res.status === 409 || res.status === 400) setCreateError(res.message);
        else setError(res.message);
        return;
      }
      if (res.data?.token) setNewToken({ value: res.data.token, kind: "created" });
      setDefaultNotice(null);
      setName("");
      await load();
    } finally {
      setCreating(false);
    }
  }

  async function onRevoke(item: TokenItem) {
    if (!window.confirm(copy.confirmRevoke(item.name))) return;
    setError(null);
    const res = await apiFetch<unknown>(`/api/access-tokens/${item.id}`, { method: "DELETE" });
    if (res.kind === "signedOut") {
      setSignedOut(true);
      return;
    }
    if (res.kind === "error") {
      setError(res.message);
      return;
    }
    await load();
  }

  const formatDate = (iso: string | null) => formatDateTime(iso, locale, copy.never);
  const localeKey = locale === "en" ? "en" : "zh-Hant";

  const endpoint = origin ? mcpEndpoint(origin) : "";
  const snippets = origin ? buildSnippets(origin) : [];
  const tools = role ? toolListFor(role) : [];
  const defaultItem = items.find((item) => item.isDefault);
  const defaultInactive = defaultItem !== undefined && defaultItem.status !== "active";
  const showSignedOut = !authLoading && (!signedIn || signedOut);

  return (
    <>
      <Header backHref="/" backLabel={copy.backToSubjects} />
      <main className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-[#f8f7f4] text-[#080808]">
        <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 px-4 py-5 sm:px-6 lg:py-7">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[4px] bg-[#146ef5] text-white shadow-[4px_4px_0px_#080808]">
              <KeyRound className="size-5" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-semibold uppercase tracking-[1.1px] text-[#ababab]">
                Account · Remote MCP
              </p>
              <h1 className="truncate text-[24px] font-semibold leading-tight tracking-[-0.03em] sm:text-[30px]">
                {copy.title}
              </h1>
            </div>
            {!showSignedOut && role === "admin" && (
              <Link
                href="/admin/access-tokens"
                className="shrink-0 text-sm font-medium text-[#146ef5] hover:underline"
              >
                {copy.manageAll}
              </Link>
            )}
          </div>

          {authLoading ? (
            <Notice>
              <span className="inline-flex items-center gap-2">
                <Loader2 className="size-4 animate-spin" /> {common.loading}
              </span>
            </Notice>
          ) : showSignedOut ? (
            <Notice>
              <span className="flex flex-col items-center gap-3">
                {copy.signInRequired}
                <Link
                  href="/login?from=/account/access-tokens"
                  className="inline-flex items-center rounded-[6px] bg-[#080808] px-4 py-2 text-sm font-medium text-white"
                >
                  {copy.signIn}
                </Link>
              </span>
            </Notice>
          ) : (
            <>
              <p className="text-sm text-[#5a5a5a]">{copy.intro}</p>

              {error && (
                <div className="rounded-[8px] border border-red-300 bg-red-50 px-4 py-2 text-sm text-red-700">
                  {error}
                </div>
              )}

              {(defaultNotice === "limit" || defaultInactive) && (
                <div className="rounded-[8px] border border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-800">
                  {defaultNotice === "limit" ? copy.defaultLimit : copy.defaultInactive}
                </div>
              )}

              {newToken && (
                <TokenReveal
                  token={newToken.value}
                  title={newToken.kind === "default" ? copy.defaultTokenTitle : copy.newToken}
                  note={newToken.kind === "default" ? copy.defaultIssued : undefined}
                  warning={copy.newTokenWarning}
                  copyLabel={copy.copy}
                  copiedLabel={copy.copied}
                  dismissLabel={copy.dismiss}
                  onDismiss={() => setNewToken(null)}
                />
              )}

              <Card>
                <h2 className="text-base font-semibold">{copy.createHeading}</h2>
                {atLimit && <p className="text-xs text-amber-800">{copy.atLimit}</p>}
                <form onSubmit={onCreate} className="flex flex-wrap items-end gap-3">
                  <label className="flex min-w-[12rem] flex-1 flex-col gap-1 text-xs font-medium text-[#5a5a5a]">
                    {copy.nameLabel}
                    <input
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      maxLength={60}
                      required
                      disabled={atLimit}
                      placeholder={copy.namePlaceholder}
                      className="rounded-[6px] border border-[#d8d8d8] px-3 py-2 text-sm text-[#080808] outline-none focus:border-[#080808] disabled:opacity-50"
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-xs font-medium text-[#5a5a5a]">
                    {copy.expiryLabel}
                    <select
                      value={expiresInDays}
                      onChange={(e) => setExpiresInDays(Number(e.target.value))}
                      disabled={atLimit}
                      className="rounded-[6px] border border-[#d8d8d8] px-3 py-2 text-sm text-[#080808] outline-none focus:border-[#080808] disabled:opacity-50"
                    >
                      {EXPIRY_OPTIONS.map((days) => (
                        <option key={days} value={days}>
                          {copy.days(days)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="submit"
                    disabled={creating || !name.trim() || atLimit}
                    className="inline-flex items-center gap-2 rounded-[6px] bg-[#080808] px-4 py-2 text-sm font-medium text-white transition disabled:opacity-50"
                  >
                    {creating && <Loader2 className="size-4 animate-spin" />}
                    {creating ? copy.creating : copy.create}
                  </button>
                </form>
                {createError && <p className="text-xs text-red-700">{createError}</p>}
              </Card>

              <Card>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="text-base font-semibold">{copy.listHeading}</h2>
                  {limit && (
                    <span
                      className={`text-xs ${limit.active > limit.maxActive ? "text-red-700" : "text-[#5a5a5a]"}`}
                    >
                      {copy.activeCount(limit.active, limit.maxActive)}
                    </span>
                  )}
                </div>
                {listLoading ? (
                  <span className="inline-flex items-center gap-2 text-sm text-[#5a5a5a]">
                    <Loader2 className="size-4 animate-spin" /> {common.loading}
                  </span>
                ) : items.length === 0 ? (
                  <p className="text-sm text-[#5a5a5a]">{copy.empty}</p>
                ) : (
                  <ul className="flex flex-col divide-y divide-[#ececec]">
                    {items.map((item) => (
                      <li key={item.id} className="flex flex-wrap items-center gap-3 py-2.5">
                        <div className="min-w-0 flex-1">
                          <div className="flex min-w-0 flex-wrap items-center gap-2">
                            <span className="min-w-0 truncate text-sm font-medium">{item.name}</span>
                            <span
                              className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                                item.status === "active"
                                  ? "bg-green-100 text-green-800"
                                  : "bg-[#ececec] text-[#5a5a5a]"
                              }`}
                            >
                              {copy.status[item.status]}
                            </span>
                            {item.isDefault && (
                              <span className="rounded-full bg-[#e8f0fe] px-2 py-0.5 text-[11px] font-medium text-[#146ef5]">
                                {copy.defaultBadge}
                              </span>
                            )}
                            {item.origin === "admin" && (
                              <span className="rounded-full bg-[#ececec] px-2 py-0.5 text-[11px] font-medium text-[#5a5a5a]">
                                {copy.adminBadge}
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-[#5a5a5a]">
                            <span className="break-all font-mono">{item.displayPrefix}…</span>
                            {" · "}
                            {copy.created}: {formatDate(item.createdAt)}
                            {" · "}
                            {copy.expires}: {formatDate(item.expiresAt)}
                            {" · "}
                            {copy.lastUsed}: {formatDate(item.lastUsedAt)}
                            {item.createdBy?.displayName && (
                              <>
                                {" · "}
                                {copy.createdBy}: {item.createdBy.displayName}
                              </>
                            )}
                            {item.status === "revoked" && item.revokedAt && (
                              <>
                                {" · "}
                                {copy.revokedAt}: {formatDate(item.revokedAt)}
                                {item.revokedBy?.displayName && (
                                  <>
                                    {" · "}
                                    {copy.revokedBy}: {item.revokedBy.displayName}
                                  </>
                                )}
                              </>
                            )}
                          </p>
                        </div>
                        {item.status === "active" && (
                          <button
                            type="button"
                            onClick={() => onRevoke(item)}
                            className="rounded-[6px] border border-red-300 px-3 py-1.5 text-xs font-medium text-red-700 transition hover:bg-red-50"
                          >
                            {copy.revoke}
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </Card>

              {role && (
                <Card>
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h2 className="text-base font-semibold">{copy.toolsHeading}</h2>
                    <span className="text-xs text-[#5a5a5a]">
                      {common.roles[role] ?? role} · {copy.toolCount(tools.length)}
                    </span>
                  </div>
                  <ul className="flex flex-col gap-1.5">
                    {tools.map((tool) => (
                      <li key={tool} className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-xs">
                        <code className="break-all rounded-[4px] bg-[#f3f3f3] px-1.5 py-0.5">{tool}</code>
                        <span className="text-[#5a5a5a]">{TOOL_LABELS[tool]?.[localeKey] ?? ""}</span>
                      </li>
                    ))}
                  </ul>
                  <p className="text-xs text-[#5a5a5a]">{copy.toolsNote}</p>
                </Card>
              )}

              <Card>
                <h2 className="text-base font-semibold">{copy.endpointHeading}</h2>
                <div className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-[#5a5a5a]">{copy.endpointLabel}</span>
                  <div className="flex items-center gap-2">
                    <code className="min-w-0 flex-1 truncate rounded-[6px] bg-[#f3f3f3] px-3 py-2 text-xs">
                      {endpoint}
                    </code>
                    {endpoint && <CopyButton text={endpoint} label={copy.copy} doneLabel={copy.copied} />}
                  </div>
                </div>
                <p className="text-xs text-[#5a5a5a]">{copy.snippetsNote}</p>
                {snippets.map((snippet) => (
                  <div key={snippet.key} className="flex min-w-0 flex-col gap-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="min-w-0 truncate text-xs font-medium text-[#5a5a5a]">{snippet.label}</span>
                      <CopyButton text={snippet.text} label={copy.copy} doneLabel={copy.copied} />
                    </div>
                    <pre className="overflow-x-auto rounded-[6px] bg-[#f3f3f3] px-3 py-2 text-xs">
                      {snippet.text}
                    </pre>
                  </div>
                ))}
                <p className="text-xs text-[#5a5a5a]">{copy.cliNote}</p>
              </Card>
            </>
          )}
        </div>
      </main>
    </>
  );
}
