"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { RoleBadge } from "@/components/admin/badges";
import TokenReveal from "@/components/access-tokens/TokenReveal";
import { ROLE_LABELS } from "@/lib/subjects";
import {
  DEFAULT_EXPIRY,
  EXPIRY_OPTIONS,
  apiFetch,
  formatDateTime,
  type LimitInfo,
  type OwnerSummary,
  type TokenItem,
} from "@/lib/access-tokens/client";

const PAGE_SIZE = 50;
const LOGIN_PATH = "/login?from=/admin/access-tokens";
const cellClass = "px-4 py-3 align-top whitespace-normal";
const bannerClass =
  "flex flex-wrap items-center justify-between gap-3 rounded-md border border-destructive/30 bg-destructive/10 px-4 py-2 text-sm text-destructive";

type Role = "admin" | "teacher" | "student";

interface SchoolRow {
  id: string;
  name: string;
}

interface AccountRow {
  id: string;
  username: string;
  displayName: string;
  role: Role;
  schoolName: string | null;
}

interface AccountPage {
  items: AccountRow[];
  total: number;
  pageCount: number;
}

interface TokenCount {
  active: number;
  total: number;
  maxActive: number;
}

interface AccountDetail {
  user: OwnerSummary;
  limit: LimitInfo;
  items: TokenItem[];
}

/** The plaintext of a token the admin just created, for the open account only. */
interface Reveal {
  userId: string;
  displayName: string;
  token: string;
}

const STATUS_LABELS: Record<TokenItem["status"], string> = {
  active: "有效",
  expired: "已過期",
  revoked: "已撤銷",
};

const STATUS_STYLES: Record<TokenItem["status"], string> = {
  active: "border-emerald-300 bg-emerald-100 text-emerald-700",
  expired: "border-amber-300 bg-amber-100 text-amber-700",
  revoked: "border-rose-300 bg-rose-100 text-rose-700",
};

const ORIGIN_LABELS: Record<TokenItem["origin"], string> = {
  user: "使用者",
  default: "預設",
  admin: "管理員",
};

const ORIGIN_STYLES: Record<TokenItem["origin"], string> = {
  user: "border-border bg-muted text-muted-foreground",
  default: "border-sky-300 bg-sky-100 text-sky-700",
  admin: "border-primary/40 bg-primary/12 text-primary",
};

const when = (iso: string | null) => formatDateTime(iso, "zh-Hant", "從未");

function AccountIdentity({ account }: { account: AccountRow }) {
  return (
    <div className="min-w-0 space-y-0.5">
      <p className="font-medium">{account.displayName}</p>
      <p className="break-all font-mono text-xs text-muted-foreground">{account.username}</p>
    </div>
  );
}

/** `active / maxActive`, red when an admin lowered the limit below what is in use. */
function ActiveCount({ count, failed }: { count: TokenCount | undefined; failed: boolean }) {
  if (!count) {
    return <span className="text-muted-foreground">{failed ? "—" : "…"}</span>;
  }
  return (
    <span className={count.active > count.maxActive ? "tabular-nums text-destructive" : "tabular-nums"}>
      {count.active} / {count.maxActive}
    </span>
  );
}

function TotalCount({ count, failed }: { count: TokenCount | undefined; failed: boolean }) {
  if (!count) {
    return <span className="text-muted-foreground">{failed ? "—" : "…"}</span>;
  }
  return <span className="tabular-nums">{count.total}</span>;
}

export default function AdminAccessTokensPage() {
  const router = useRouter();
  const [schools, setSchools] = useState<SchoolRow[]>([]);
  const [accounts, setAccounts] = useState<AccountRow[]>([]);
  const [total, setTotal] = useState(0);
  const [pageCount, setPageCount] = useState(1);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  const [counts, setCounts] = useState<Record<string, TokenCount>>({});
  const [countsFailed, setCountsFailed] = useState(false);
  const [countsToken, setCountsToken] = useState(0);

  // filters
  const [filterSchool, setFilterSchool] = useState("");
  const [filterRole, setFilterRole] = useState("");
  const [query, setQuery] = useState("");

  const filterParams = useMemo(() => {
    const params = new URLSearchParams();
    if (filterSchool) params.set("school", filterSchool);
    if (filterRole) params.set("role", filterRole);
    if (query.trim()) params.set("q", query.trim());
    return params.toString();
  }, [filterSchool, filterRole, query]);

  // As on the users page: the page number belongs to the filters it was
  // chosen under, so a filter change reads as page 1 in the same render.
  const [paging, setPaging] = useState({ filters: filterParams, page: 1 });
  const page = paging.filters === filterParams ? paging.page : 1;
  const setPage = useCallback(
    (next: number) => setPaging({ filters: filterParams, page: next }),
    [filterParams]
  );

  // detail sheet
  const [openId, setOpenId] = useState<string | null>(null);
  const [detail, setDetail] = useState<AccountDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailToken, setDetailToken] = useState(0);

  const [limitInput, setLimitInput] = useState("");
  const [limitError, setLimitError] = useState<string | null>(null);
  const [savingLimit, setSavingLimit] = useState(false);

  const [tokenName, setTokenName] = useState("");
  const [expiresInDays, setExpiresInDays] = useState<number>(DEFAULT_EXPIRY);
  const [createError, setCreateError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [revoking, setRevoking] = useState<string | null>(null);

  // Plaintext lives here only, never in storage, the URL or the console.
  const [reveal, setReveal] = useState<Reveal | null>(null);

  const signOut = useCallback(() => router.replace(LOGIN_PATH), [router]);
  const reloadAccounts = useCallback(() => setReloadToken((n) => n + 1), []);
  const reloadDetail = useCallback(() => {
    setDetailToken((n) => n + 1);
    setCountsToken((n) => n + 1);
  }, []);

  useEffect(() => {
    let cancelled = false;
    apiFetch<SchoolRow[]>("/api/admin/schools").then((res) => {
      if (cancelled) return;
      if (res.kind === "signedOut") return signOut();
      setSchools(res.kind === "ok" && Array.isArray(res.data) ? res.data : []);
    });
    return () => {
      cancelled = true;
    };
  }, [signOut]);

  useEffect(() => {
    const controller = new AbortController();
    const t = setTimeout(async () => {
      setLoading(true);
      const params = new URLSearchParams(filterParams);
      params.set("page", String(page));
      params.set("pageSize", String(PAGE_SIZE));
      const res = await apiFetch<AccountPage>(`/api/admin/users?${params.toString()}`, {
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (res.kind === "signedOut") return signOut();
      if (res.kind === "error") {
        setListError(res.message);
        setAccounts([]);
        setTotal(0);
        setPageCount(1);
        setLoading(false);
        return;
      }
      const data = res.data;
      if (data.items.length === 0 && data.total > 0) {
        // Past the end of the list.
        setPage(data.pageCount);
        return;
      }
      setListError(null);
      setAccounts(data.items);
      setTotal(data.total);
      setPageCount(data.pageCount || 1);
      setLoading(false);
    }, 250);
    return () => {
      clearTimeout(t);
      controller.abort();
    };
  }, [filterParams, page, reloadToken, setPage, signOut]);

  // Counts for the accounts on screen; re-fetched after every mutation.
  useEffect(() => {
    if (accounts.length === 0) return;
    const controller = new AbortController();
    const ids = accounts.map((a) => a.id).join(",");
    apiFetch<{ counts: Record<string, TokenCount> }>(
      `/api/admin/access-tokens/counts?userIds=${ids}`,
      { signal: controller.signal }
    ).then((res) => {
      if (controller.signal.aborted) return;
      if (res.kind === "signedOut") return signOut();
      if (res.kind === "error") {
        setCountsFailed(true);
        return;
      }
      setCountsFailed(false);
      setCounts((prev) => ({ ...prev, ...res.data.counts }));
    });
    return () => controller.abort();
  }, [accounts, countsToken, signOut]);

  useEffect(() => {
    if (!openId) return;
    const controller = new AbortController();
    (async () => {
      setDetailLoading(true);
      const res = await apiFetch<AccountDetail>(`/api/admin/users/${openId}/access-tokens`, {
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setDetailLoading(false);
      if (res.kind === "signedOut") return signOut();
      if (res.kind === "error") {
        setDetailError(res.message);
        return;
      }
      setDetailError(null);
      setDetail(res.data);
      setLimitInput(res.data.limit.override === null ? "" : String(res.data.limit.override));
    })();
    return () => controller.abort();
  }, [openId, detailToken, signOut]);

  function openAccount(account: AccountRow) {
    if (account.id !== openId) {
      setReveal(null);
      setDetail(null);
      setDetailError(null);
      setLimitInput("");
      setLimitError(null);
      setTokenName("");
      setExpiresInDays(DEFAULT_EXPIRY);
      setCreateError(null);
    }
    setOpenId(account.id);
  }

  function onSheetOpenChange(open: boolean) {
    if (open) return;
    setOpenId(null);
    setReveal(null);
  }

  async function patchLimit(limit: number | null) {
    if (!openId || savingLimit) return;
    setSavingLimit(true);
    setLimitError(null);
    try {
      const res = await apiFetch<{ limit: LimitInfo }>(`/api/admin/users/${openId}/access-tokens`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ limit }),
      });
      if (res.kind === "signedOut") return signOut();
      if (res.kind === "error") {
        setLimitError(res.message);
        return;
      }
      reloadDetail();
    } finally {
      setSavingLimit(false);
    }
  }

  function saveLimit() {
    const raw = limitInput.trim();
    const n = Number(raw);
    if (raw === "" || !Number.isInteger(n) || n < 0 || n > 50) {
      setLimitError("limit 需為 0–50 的整數");
      return;
    }
    void patchLimit(n);
  }

  async function createToken() {
    if (!openId || !detail || creating || !tokenName.trim()) return;
    const owner = detail.user;
    setCreating(true);
    setCreateError(null);
    try {
      const res = await apiFetch<{ token: string }>(`/api/admin/users/${openId}/access-tokens`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: tokenName.trim(), expiresInDays }),
      });
      if (res.kind === "signedOut") return signOut();
      if (res.kind === "error") {
        setCreateError(res.message);
        return;
      }
      if (res.data?.token) {
        setReveal({ userId: owner.id, displayName: owner.displayName, token: res.data.token });
      }
      setTokenName("");
      reloadDetail();
    } finally {
      setCreating(false);
    }
  }

  async function revoke(item: TokenItem) {
    if (!confirm(`確定撤銷「${item.name}」？使用它的用戶端將立即失去存取權。`)) return;
    setRevoking(item.id);
    try {
      const res = await apiFetch<unknown>(`/api/admin/access-tokens/${item.id}`, {
        method: "DELETE",
      });
      if (res.kind === "signedOut") return signOut();
      if (res.kind === "error") {
        alert(res.message);
        return;
      }
      reloadDetail();
    } finally {
      setRevoking(null);
    }
  }

  const shownDetail = detail && detail.user.id === openId ? detail : null;
  const shownReveal = reveal && reveal.userId === openId ? reveal : null;

  return (
    <div className="mx-auto w-full max-w-7xl space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">存取權杖</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            管理各帳戶的 MCP／CLI 存取權杖、上限與撤銷。
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Link href="/account/access-tokens" className={buttonVariants({ variant: "outline" })}>
            我的權杖
          </Link>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Select value={filterSchool} onValueChange={(v) => setFilterSchool(v as string)}>
          <SelectTrigger className="h-9 w-44">
            <SelectValue placeholder="全部學校">
              {(v) => (!v ? "全部學校" : schools.find((s) => s.id === v)?.name ?? "全部學校")}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="">全部學校</SelectItem>
            {schools.map((s) => (
              <SelectItem key={s.id} value={s.id}>
                {s.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={filterRole} onValueChange={(v) => setFilterRole(v as string)}>
          <SelectTrigger className="h-9 w-32">
            <SelectValue placeholder="全部角色">
              {(v) => (!v ? "全部角色" : ROLE_LABELS[v as Role] ?? "全部角色")}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="">全部角色</SelectItem>
            <SelectItem value="admin">管理員</SelectItem>
            <SelectItem value="teacher">老師</SelectItem>
            <SelectItem value="student">學生</SelectItem>
          </SelectContent>
        </Select>
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          maxLength={100}
          placeholder="搜尋用戶名、姓名或 EdCity 登入名"
          className="h-9 w-full min-w-[16rem] flex-1 sm:max-w-xs"
        />
      </div>

      {listError && (
        <div className={bannerClass}>
          <span>{listError}</span>
          <Button variant="outline" size="sm" onClick={reloadAccounts}>
            重試
          </Button>
        </div>
      )}
      {countsFailed && accounts.length > 0 && (
        <div className={bannerClass}>
          <span>未能載入權杖數量</span>
        </div>
      )}

      {loading && accounts.length === 0 ? (
        <div className="flex justify-center py-16">
          <Loader2 className="size-6 animate-spin text-muted-foreground" />
        </div>
      ) : accounts.length === 0 ? (
        listError ? null : (
          <p className="rounded-md border border-dashed py-16 text-center text-sm text-muted-foreground">
            沒有符合條件的帳戶。
          </p>
        )
      ) : (
        <div className={loading ? "space-y-6 opacity-60 transition-opacity" : "space-y-6"}>
          <div className="flex flex-wrap items-center justify-end gap-2 text-sm text-muted-foreground">
            {loading && <Loader2 className="size-4 animate-spin" />}
            <span>共 {total} 個帳戶</span>
            <Button
              variant="outline"
              size="sm"
              disabled={loading || page <= 1}
              onClick={() => setPage(Math.max(1, page - 1))}
            >
              上一頁
            </Button>
            <span className="tabular-nums">
              {page} / {pageCount}
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={loading || page >= pageCount}
              onClick={() => setPage(page + 1)}
            >
              下一頁
            </Button>
          </div>

          <div className="hidden overflow-hidden rounded-lg border bg-background lg:block">
            <Table className="table-fixed">
              <TableHeader>
                <TableRow className="bg-muted/50 hover:bg-muted/50">
                  <TableHead className="w-[30%] px-4">使用者</TableHead>
                  <TableHead className="w-[11%] px-4">角色</TableHead>
                  <TableHead className="w-[25%] px-4">學校</TableHead>
                  <TableHead className="w-[12%] px-4">有效權杖</TableHead>
                  <TableHead className="w-[10%] px-4">全部</TableHead>
                  <TableHead className="w-[12%] px-4" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {accounts.map((a) => (
                  <TableRow key={a.id}>
                    <TableCell className={cellClass}>
                      <AccountIdentity account={a} />
                    </TableCell>
                    <TableCell className={cellClass}>
                      <RoleBadge role={a.role} />
                    </TableCell>
                    <TableCell className={cellClass}>
                      {a.schoolName ?? <span className="text-muted-foreground">—</span>}
                    </TableCell>
                    <TableCell className={cellClass}>
                      <ActiveCount count={counts[a.id]} failed={countsFailed} />
                    </TableCell>
                    <TableCell className={cellClass}>
                      <TotalCount count={counts[a.id]} failed={countsFailed} />
                    </TableCell>
                    <TableCell className={cellClass}>
                      <div className="flex items-center justify-end">
                        <Button variant="outline" size="sm" onClick={() => openAccount(a)}>
                          管理
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          <div className="space-y-3 lg:hidden">
            {accounts.map((a) => (
              <div key={a.id} className="rounded-lg border bg-background p-4">
                <div className="flex items-start justify-between gap-3">
                  <AccountIdentity account={a} />
                  <RoleBadge role={a.role} className="shrink-0" />
                </div>

                <dl className="mt-3 space-y-2 border-t pt-3 text-sm">
                  <div className="flex gap-3">
                    <dt className="w-20 shrink-0 text-muted-foreground">學校</dt>
                    <dd className="min-w-0 flex-1">
                      {a.schoolName ?? <span className="text-muted-foreground">—</span>}
                    </dd>
                  </div>
                  <div className="flex gap-3">
                    <dt className="w-20 shrink-0 text-muted-foreground">有效權杖</dt>
                    <dd className="min-w-0 flex-1">
                      <ActiveCount count={counts[a.id]} failed={countsFailed} />
                    </dd>
                  </div>
                  <div className="flex gap-3">
                    <dt className="w-20 shrink-0 text-muted-foreground">全部</dt>
                    <dd className="min-w-0 flex-1">
                      <TotalCount count={counts[a.id]} failed={countsFailed} />
                    </dd>
                  </div>
                </dl>

                <div className="mt-3 flex items-center justify-end">
                  <Button variant="outline" size="sm" onClick={() => openAccount(a)}>
                    管理
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <Sheet open={openId !== null} onOpenChange={onSheetOpenChange}>
        <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-xl">
          <SheetHeader>
            <SheetTitle>{shownDetail ? shownDetail.user.displayName : "存取權杖"}</SheetTitle>
            <SheetDescription>檢視此帳戶的權杖、設定上限、代建或撤銷權杖。</SheetDescription>
          </SheetHeader>

          <div className="space-y-5 px-4 pb-6">
            {!shownDetail ? (
              detailError ? (
                <div className={bannerClass}>
                  <span>{detailError}</span>
                  <Button variant="outline" size="sm" onClick={reloadDetail}>
                    重試
                  </Button>
                </div>
              ) : (
                <div className="flex justify-center py-16">
                  <Loader2 className="size-6 animate-spin text-muted-foreground" />
                </div>
              )
            ) : (
              <>
                {detailError && (
                  <div className={bannerClass}>
                    <span>{detailError}</span>
                    <Button variant="outline" size="sm" onClick={reloadDetail}>
                      重試
                    </Button>
                  </div>
                )}

                <div className="flex items-start justify-between gap-3 rounded-lg border bg-background p-4">
                  <div className="min-w-0 space-y-0.5">
                    <p className="flex items-center gap-2 font-medium">
                      {shownDetail.user.displayName}
                      {detailLoading && (
                        <Loader2 className="size-3.5 animate-spin text-muted-foreground" />
                      )}
                    </p>
                    <p className="break-all font-mono text-xs text-muted-foreground">
                      {shownDetail.user.username}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {shownDetail.user.schoolName ?? "—"}
                    </p>
                  </div>
                  <RoleBadge role={shownDetail.user.role} className="shrink-0" />
                </div>

                <section className="space-y-3 rounded-lg border bg-background p-4">
                  <h3 className="text-sm font-semibold">上限</h3>
                  <dl className="space-y-1 text-sm">
                    <div className="flex gap-3">
                      <dt className="w-20 shrink-0 text-muted-foreground">有效權杖</dt>
                      <dd
                        className={
                          shownDetail.limit.active > shownDetail.limit.maxActive
                            ? "tabular-nums text-destructive"
                            : "tabular-nums"
                        }
                      >
                        {shownDetail.limit.active} / {shownDetail.limit.maxActive}
                      </dd>
                    </div>
                    <div className="flex gap-3">
                      <dt className="w-20 shrink-0 text-muted-foreground">角色預設</dt>
                      <dd className="tabular-nums">{shownDetail.limit.roleDefault}</dd>
                    </div>
                    <div className="flex gap-3">
                      <dt className="w-20 shrink-0 text-muted-foreground">自訂上限</dt>
                      <dd className="tabular-nums">
                        {shownDetail.limit.override ?? "未設定"}
                      </dd>
                    </div>
                  </dl>
                  <div className="flex flex-wrap items-center gap-2">
                    <Input
                      type="number"
                      min={0}
                      max={50}
                      step={1}
                      value={limitInput}
                      onChange={(e) => setLimitInput(e.target.value)}
                      aria-label="自訂上限"
                      className="h-9 w-24"
                    />
                    <Button size="sm" onClick={saveLimit} disabled={savingLimit}>
                      {savingLimit && <Loader2 className="size-4 animate-spin" />}
                      儲存
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => void patchLimit(null)}
                      disabled={savingLimit || shownDetail.limit.override === null}
                    >
                      恢復角色預設
                    </Button>
                  </div>
                  {limitError && <p className="text-sm text-destructive">{limitError}</p>}
                  <p className="text-xs text-muted-foreground">
                    降低上限不會撤銷現有權杖，只會阻止建立新的權杖。
                  </p>
                </section>

                <section className="space-y-3 rounded-lg border bg-background p-4">
                  <h3 className="text-sm font-semibold">代建權杖</h3>
                  {shownReveal && (
                    <TokenReveal
                      token={shownReveal.token}
                      title={`已為 ${shownReveal.displayName} 建立權杖`}
                      warning={`此權杖只會顯示這一次。請經安全途徑交給 ${shownReveal.displayName}，系統不會再次顯示，也無法找回。`}
                      copyLabel="複製"
                      copiedLabel="已複製"
                      dismissLabel="我已複製並交付"
                      onDismiss={() => setReveal(null)}
                    />
                  )}
                  <div className="flex flex-wrap items-end gap-2">
                    <div className="min-w-[12rem] flex-1 space-y-1.5">
                      <Label htmlFor="admin-token-name">名稱</Label>
                      <Input
                        id="admin-token-name"
                        value={tokenName}
                        onChange={(e) => setTokenName(e.target.value)}
                        maxLength={60}
                        placeholder="例如 Kiro"
                        className="h-9"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label>有效期</Label>
                      <Select
                        value={String(expiresInDays)}
                        onValueChange={(v) => setExpiresInDays(Number(v))}
                      >
                        <SelectTrigger className="h-9 w-28">
                          <SelectValue>{(v) => `${v} 日`}</SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          {EXPIRY_OPTIONS.map((d) => (
                            <SelectItem key={d} value={String(d)}>
                              {d} 日
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <Button
                      size="sm"
                      className="h-9"
                      onClick={createToken}
                      disabled={creating || !tokenName.trim()}
                    >
                      {creating && <Loader2 className="size-4 animate-spin" />}
                      建立
                    </Button>
                  </div>
                  {createError && <p className="text-sm text-destructive">{createError}</p>}
                </section>

                <section className="space-y-3">
                  <h3 className="text-sm font-semibold">權杖</h3>
                  {shownDetail.items.length === 0 ? (
                    <p className="rounded-md border border-dashed py-8 text-center text-sm text-muted-foreground">
                      此帳戶尚無權杖。
                    </p>
                  ) : (
                    <ul className="space-y-3">
                      {shownDetail.items.map((item) => (
                        <li key={item.id} className="rounded-lg border bg-background p-4">
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0 space-y-1">
                              <p className="break-all font-medium">{item.name}</p>
                              <div className="flex flex-wrap items-center gap-1">
                                <Badge
                                  variant="outline"
                                  className={`font-medium ${STATUS_STYLES[item.status]}`}
                                >
                                  {STATUS_LABELS[item.status]}
                                </Badge>
                                <Badge
                                  variant="outline"
                                  className={`font-medium ${ORIGIN_STYLES[item.origin]}`}
                                >
                                  {ORIGIN_LABELS[item.origin]}
                                </Badge>
                                <span className="font-mono text-xs text-muted-foreground">
                                  {item.displayPrefix}…
                                </span>
                              </div>
                            </div>
                            {item.status === "active" && (
                              <Button
                                variant="outline"
                                size="sm"
                                className="shrink-0 border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
                                disabled={revoking === item.id}
                                onClick={() => revoke(item)}
                              >
                                {revoking === item.id && <Loader2 className="size-4 animate-spin" />}
                                撤銷
                              </Button>
                            )}
                          </div>
                          <dl className="mt-3 grid grid-cols-[5rem_1fr] gap-x-3 gap-y-1 border-t pt-3 text-xs">
                            <dt className="text-muted-foreground">建立</dt>
                            <dd>{item.createdAt ? when(item.createdAt) : "—"}</dd>
                            <dt className="text-muted-foreground">到期</dt>
                            <dd>{when(item.expiresAt)}</dd>
                            <dt className="text-muted-foreground">最近使用</dt>
                            <dd>{when(item.lastUsedAt)}</dd>
                            <dt className="text-muted-foreground">建立者</dt>
                            <dd>
                              {item.createdBy
                                ? item.createdBy.displayName ?? "—"
                                : shownDetail.user.displayName}
                            </dd>
                            {item.status === "revoked" && (
                              <>
                                <dt className="text-muted-foreground">撤銷者</dt>
                                <dd>
                                  {item.revokedBy?.displayName ?? "—"}
                                  {item.revokedAt && ` · ${when(item.revokedAt)}`}
                                </dd>
                              </>
                            )}
                          </dl>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </>
            )}
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
