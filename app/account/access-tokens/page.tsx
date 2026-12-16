"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Copy, KeyRound, Loader2 } from "lucide-react";
import Header from "@/components/Header";
import { useAuth } from "@/components/AuthProvider";
import { useCopy, useLocale } from "@/components/LocaleProvider";
import { COMMON_COPY } from "@/lib/i18n/common";
import { defineCopy } from "@/lib/i18n/config";
import { copyText } from "@/lib/clipboard";
import { basePath } from "@/lib/utils";

// Mirrors TOKEN_EXPIRY_DAYS / DEFAULT_EXPIRY_DAYS in lib/mcp/tokens.ts, which
// cannot be imported here because it pulls in node:crypto.
const EXPIRY_OPTIONS = [7, 30, 90, 365] as const;
const DEFAULT_EXPIRY = 90;
const ENV_VAR = "CHAT_EL_MCP_TOKEN";

type TokenItem = {
  id: string;
  name: string;
  displayPrefix: string;
  createdAt: string | null;
  expiresAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  status: "active" | "expired" | "revoked";
  origin?: "user" | "default" | "admin";
  isDefault?: boolean;
  createdBy?: { id: string; displayName: string | null; role: string | null } | null;
};

type LimitInfo = { maxActive: number; active: number };

const COPY = defineCopy({
  "zh-Hant": {
    backToSubjects: "返回科目",
    title: "MCP 存取權杖",
    intro:
      "建立個人存取權杖，讓 Kiro、Cursor、Gemini CLI 或 chat-el 命令列工具（環境變數 CHAT_EL_MCP_TOKEN）透過遠端 MCP 以你的身分使用工具。可用的工具取決於你的帳戶角色。權杖擁有與你相同的權限，請妥善保管。",
    signInRequired: "請先登入。",
    defaultIssued: "已為你的帳戶建立預設權杖，它只會顯示這一次。",
    defaultLimit: "已達有效權杖上限，未能建立預設權杖。請先撤銷舊的權杖。",
    defaultInactive: "預設權杖已撤銷或過期，請建立新的權杖。",
    activeCount: (active: number, max: number) => `有效權杖：${active} / ${max}`,
    createdBy: "建立者",
    defaultBadge: "預設",
    createHeading: "建立權杖",
    nameLabel: "名稱",
    namePlaceholder: "例如：我的筆電 Kiro",
    expiryLabel: "有效期",
    days: (n: number) => `${n} 日`,
    create: "建立",
    creating: "建立中…",
    newToken: "新權杖",
    newTokenWarning: `此權杖只會顯示這一次。請立即複製並存放在環境變數 ${ENV_VAR} 中，不要寫入共用或提交到版本庫的設定檔。`,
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
    endpointHeading: "連線設定",
    endpointLabel: "MCP 端點",
    snippetsNote: `以下設定從環境變數 ${ENV_VAR} 讀取權杖。完整說明見 docs/mcp-remote.md。`,
    requestFailed: "請求失敗",
  },
  en: {
    backToSubjects: "Back to subjects",
    title: "MCP access tokens",
    intro:
      "Create a personal access token so Kiro, Cursor, Gemini CLI or the chat-el CLI (environment variable CHAT_EL_MCP_TOKEN) can use tools as you through the remote MCP endpoint. Which tools you get depends on your account's role. A token has the same permissions as you, so keep it safe.",
    signInRequired: "Please sign in.",
    defaultIssued: "A default token was created for your account. It is shown only this once.",
    defaultLimit: "Your account is at its active-token limit, so no default token was created. Revoke an old token first.",
    defaultInactive: "Your default token was revoked or has expired. Create a new token.",
    activeCount: (active: number, max: number) => `Active tokens: ${active} / ${max}`,
    createdBy: "Created by",
    defaultBadge: "Default",
    createHeading: "Create a token",
    nameLabel: "Name",
    namePlaceholder: "e.g. Kiro on my laptop",
    expiryLabel: "Expires in",
    days: (n: number) => `${n} days`,
    create: "Create",
    creating: "Creating…",
    newToken: "New token",
    newTokenWarning: `This token is shown only once. Copy it now and store it in the environment variable ${ENV_VAR}, not in a shared or committed config file.`,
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
    endpointHeading: "Connection settings",
    endpointLabel: "MCP endpoint",
    snippetsNote: `These configs read the token from the environment variable ${ENV_VAR}. See docs/mcp-remote.md for details.`,
    requestFailed: "Request failed",
  },
});

function buildSnippets(endpoint: string) {
  const kiro = {
    mcpServers: {
      "chat-el": { url: endpoint, headers: { Authorization: "Bearer ${CHAT_EL_MCP_TOKEN}" } },
    },
  };
  const cursor = {
    mcpServers: {
      "chat-el": { url: endpoint, headers: { Authorization: "Bearer ${env:CHAT_EL_MCP_TOKEN}" } },
    },
  };
  const gemini = {
    mcpServers: {
      "chat-el": { httpUrl: endpoint, headers: { Authorization: "Bearer $CHAT_EL_MCP_TOKEN" } },
    },
  };
  return [
    { key: "kiro", label: "Kiro · ~/.kiro/settings/mcp.json", text: JSON.stringify(kiro, null, 2) },
    { key: "cursor", label: "Cursor · ~/.cursor/mcp.json", text: JSON.stringify(cursor, null, 2) },
    { key: "gemini", label: "Gemini CLI · ~/.gemini/settings.json", text: JSON.stringify(gemini, null, 2) },
  ];
}

async function readError(res: Response, fallback: string): Promise<string> {
  const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
  return typeof body?.error === "string" ? body.error : `${fallback} (${res.status})`;
}

function Notice({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-[10px] border border-[#d8d8d8] bg-white p-6 text-center text-sm text-[#5a5a5a]">
      {children}
    </div>
  );
}

function Card({ children }: { children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3 rounded-[10px] border border-[#d8d8d8] bg-white p-5">
      {children}
    </section>
  );
}

function CopyButton({ text, label, doneLabel }: { text: string; label: string; doneLabel: string }) {
  const [done, setDone] = useState(false);
  async function onClick() {
    try {
      await copyText(text);
      setDone(true);
      window.setTimeout(() => setDone(false), 1500);
    } catch {
      setDone(false);
    }
  }
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex shrink-0 items-center gap-1 rounded-[6px] border border-[#d8d8d8] px-2.5 py-1.5 text-xs font-medium text-[#5a5a5a] transition hover:border-[#080808]"
    >
      {done ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
      {done ? doneLabel : label}
    </button>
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
  const [defaultNotice, setDefaultNotice] = useState<"issued" | "limit" | null>(null);
  // The default token is claimed once per page load; the server issues it at
  // most once per account, so a repeat claim only answers issued:false.
  const claimed = useRef(false);
  const [listLoading, setListLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [expiresInDays, setExpiresInDays] = useState<number>(DEFAULT_EXPIRY);
  const [creating, setCreating] = useState(false);
  const [newToken, setNewToken] = useState<string | null>(null);
  const [endpoint, setEndpoint] = useState("");

  useEffect(() => {
    setEndpoint(`${window.location.origin}${basePath}/api/mcp`);
  }, []);

  const load = useCallback(async (): Promise<boolean> => {
    setListLoading(true);
    try {
      const res = await fetch(`${basePath}/api/access-tokens`, { cache: "no-store" });
      if (!res.ok) {
        setError(await readError(res, copy.requestFailed));
        return false;
      }
      const body = (await res.json()) as { items?: TokenItem[]; limit?: LimitInfo };
      setItems(body.items ?? []);
      setLimit(body.limit ?? null);
      return true;
    } catch {
      setError(copy.requestFailed);
      return false;
    } finally {
      setListLoading(false);
    }
  }, [copy.requestFailed]);

  const claimDefault = useCallback(async () => {
    try {
      const res = await fetch(`${basePath}/api/access-tokens/default`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
        cache: "no-store",
      });
      if (!res.ok) {
        setError(await readError(res, copy.requestFailed));
        return;
      }
      const body = (await res.json()) as { issued?: boolean; token?: string | null; reason?: string };
      if (body.issued && body.token) {
        setNewToken(body.token);
        setDefaultNotice("issued");
        await load();
      } else if (body.reason === "limit") {
        setDefaultNotice("limit");
      }
    } catch {
      setError(copy.requestFailed);
    }
  }, [copy.requestFailed, load]);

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

  async function onCreate(event: React.FormEvent) {
    event.preventDefault();
    if (!name.trim() || creating) return;
    setCreating(true);
    setError(null);
    try {
      const res = await fetch(`${basePath}/api/access-tokens`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), expiresInDays }),
      });
      if (res.status !== 201) {
        setError(await readError(res, copy.requestFailed));
        return;
      }
      const body = (await res.json()) as { token: string };
      setNewToken(body.token);
      setDefaultNotice(null);
      setName("");
      await load();
    } catch {
      setError(copy.requestFailed);
    } finally {
      setCreating(false);
    }
  }

  async function onRevoke(item: TokenItem) {
    if (!window.confirm(copy.confirmRevoke(item.name))) return;
    setError(null);
    try {
      const res = await fetch(`${basePath}/api/access-tokens/${item.id}`, { method: "DELETE" });
      if (!res.ok) {
        setError(await readError(res, copy.requestFailed));
        return;
      }
      await load();
    } catch {
      setError(copy.requestFailed);
    }
  }

  const formatDate = (iso: string | null) =>
    iso ? new Date(iso).toLocaleString(locale === "en" ? "en-GB" : "zh-HK") : copy.never;

  const snippets = endpoint ? buildSnippets(endpoint) : [];
  const defaultItem = items.find((item) => item.isDefault);
  const defaultInactive = defaultItem !== undefined && defaultItem.status !== "active";

  return (
    <>
      <Header backHref="/" backLabel={copy.backToSubjects} />
      <main className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-[#f8f7f4] text-[#080808]">
        <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 px-4 py-5 sm:px-6 lg:py-7">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[4px] bg-[#146ef5] text-white shadow-[4px_4px_0px_#080808]">
              <KeyRound className="size-5" />
            </div>
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-[1.1px] text-[#ababab]">
                Account · Remote MCP
              </p>
              <h1 className="truncate text-[24px] font-semibold leading-tight tracking-[-0.03em] sm:text-[30px]">
                {copy.title}
              </h1>
            </div>
          </div>

          {authLoading ? (
            <Notice>
              <span className="inline-flex items-center gap-2">
                <Loader2 className="size-4 animate-spin" /> {common.loading}
              </span>
            </Notice>
          ) : !signedIn ? (
            <Notice>{copy.signInRequired}</Notice>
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

              <Card>
                <h2 className="text-base font-semibold">{copy.createHeading}</h2>
                <form onSubmit={onCreate} className="flex flex-wrap items-end gap-3">
                  <label className="flex min-w-[12rem] flex-1 flex-col gap-1 text-xs font-medium text-[#5a5a5a]">
                    {copy.nameLabel}
                    <input
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      maxLength={60}
                      required
                      placeholder={copy.namePlaceholder}
                      className="rounded-[6px] border border-[#d8d8d8] px-3 py-2 text-sm text-[#080808] outline-none focus:border-[#080808]"
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-xs font-medium text-[#5a5a5a]">
                    {copy.expiryLabel}
                    <select
                      value={expiresInDays}
                      onChange={(e) => setExpiresInDays(Number(e.target.value))}
                      className="rounded-[6px] border border-[#d8d8d8] px-3 py-2 text-sm text-[#080808] outline-none focus:border-[#080808]"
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
                    disabled={creating || !name.trim()}
                    className="inline-flex items-center gap-2 rounded-[6px] bg-[#080808] px-4 py-2 text-sm font-medium text-white transition disabled:opacity-50"
                  >
                    {creating && <Loader2 className="size-4 animate-spin" />}
                    {creating ? copy.creating : copy.create}
                  </button>
                </form>

                {newToken && (
                  <div className="flex flex-col gap-2 rounded-[8px] border border-amber-300 bg-amber-50 p-3">
                    <span className="text-xs font-semibold text-amber-800">{copy.newToken}</span>
                    {defaultNotice === "issued" && <p className="text-xs text-amber-800">{copy.defaultIssued}</p>}
                    <div className="flex items-center gap-2">
                      <input
                        readOnly
                        value={newToken}
                        onFocus={(e) => e.currentTarget.select()}
                        className="min-w-0 flex-1 rounded-[6px] border border-[#d8d8d8] bg-white px-3 py-2 font-mono text-xs"
                      />
                      <CopyButton text={newToken} label={copy.copy} doneLabel={copy.copied} />
                    </div>
                    <p className="text-xs text-amber-800">{copy.newTokenWarning}</p>
                  </div>
                )}
              </Card>

              <Card>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="text-base font-semibold">{copy.listHeading}</h2>
                  {limit && (
                    <span className="text-xs text-[#5a5a5a]">{copy.activeCount(limit.active, limit.maxActive)}</span>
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
                          <div className="flex items-center gap-2">
                            <span className="truncate text-sm font-medium">{item.name}</span>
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
                          </div>
                          <p className="text-xs text-[#5a5a5a]">
                            <span className="font-mono">{item.displayPrefix}…</span>
                            {" · "}
                            {copy.lastUsed}: {formatDate(item.lastUsedAt)}
                            {" · "}
                            {copy.expires}: {formatDate(item.expiresAt)}
                            {item.createdBy?.displayName && (
                              <>
                                {" · "}
                                {copy.createdBy}: {item.createdBy.displayName}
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
                  <div key={snippet.key} className="flex flex-col gap-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-[#5a5a5a]">{snippet.label}</span>
                      <CopyButton text={snippet.text} label={copy.copy} doneLabel={copy.copied} />
                    </div>
                    <pre className="overflow-x-auto rounded-[6px] bg-[#f3f3f3] px-3 py-2 text-xs">
                      {snippet.text}
                    </pre>
                  </div>
                ))}
              </Card>
            </>
          )}
        </div>
      </main>
    </>
  );
}
