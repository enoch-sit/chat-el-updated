/**
 * Access-token service tests (lib/access-tokens/service.ts). No test
 * framework, no network, no database: the service over the in-memory repo
 * (scripts/lib/memory-token-repo.ts) with fixed clocks and a captured log.
 *
 * Covers the default token, multiple tokens and limits, input validation, the
 * admin operations, denial for non-admins, revocation reaching verifyToken,
 * and that no plaintext token appears in any log line or stored row.
 *
 * Run from the project root:
 *   node node_modules/tsx/dist/cli.mjs scripts/test-access-tokens.ts
 */
import { DEFAULT_TOKEN_NAME, TOKEN_PATTERN, hashToken, verifyToken } from "../lib/mcp/tokens";
import {
  adminAccount,
  adminCreate,
  adminList,
  adminRevoke,
  adminSetLimit,
  adminTokenCounts,
  claimDefault,
  createOwn,
  listOwn,
  parseAdminListQuery,
  parseCreateInput,
  parseLimitInput,
  parseObjectId,
  revoke,
  toTokenItem,
  type Actor,
  type Result,
  type TokenRow,
} from "../lib/access-tokens/service";
import { createMemoryTokenRepo, type MemoryUser } from "./lib/memory-token-repo";
import { createCheck } from "./lib/html-apps-tool-cases";

const { check, failures } = createCheck();

const DAY = 24 * 60 * 60 * 1000;
const T0 = new Date("2026-03-01T00:00:00.000Z");
const at = (days: number) => new Date(T0.getTime() + days * DAY);

const id = (n: number) => n.toString(16).padStart(24, "0").replace(/^0/, "a");
const USERS: Record<"admin" | "admin2" | "teacher" | "teacher2" | "student" | "student2" | "student3", MemoryUser> = {
  admin: { id: id(1), username: "admin", displayName: "管理員", role: "admin", schoolName: null, accessTokenLimit: null },
  admin2: { id: id(2), username: "admin2", displayName: "Admin Two", role: "admin", schoolName: null, accessTokenLimit: null },
  teacher: { id: id(3), username: "teacher1", displayName: "陳老師", role: "teacher", schoolName: "測試學校", accessTokenLimit: null },
  teacher2: { id: id(4), username: "teacher2", displayName: "李老師", role: "teacher", schoolName: "測試學校", accessTokenLimit: null },
  student: {
    id: id(5),
    username: "typny8njaooh",
    edcityLoginId: "hke-stud001",
    displayName: "學生甲",
    role: "student",
    schoolName: "測試學校",
    accessTokenLimit: null,
  },
  student2: { id: id(6), username: "student2", displayName: "學生乙", role: "student", schoolName: "測試學校", accessTokenLimit: null },
  student3: { id: id(7), username: "student3", displayName: "學生丙", role: "student", schoolName: "測試學校", accessTokenLimit: null },
};
const UNKNOWN_ID = "b".repeat(24);
const actor = (name: keyof typeof USERS): Actor => ({ userId: USERS[name].id, role: USERS[name].role });
const freshRepo = () => createMemoryTokenRepo(Object.values(USERS));

// Every plaintext a 201 returned, and every log line, for the final leak check.
const issuedTokens: string[] = [];
const logLines: string[] = [];
const log = {
  info: (...args: unknown[]) => void logLines.push(args.map(String).join(" ")),
  error: (...args: unknown[]) => void logLines.push(args.map(String).join(" ")),
};
const opts = (now = T0) => ({ now, log });
const allRows: TokenRow[][] = [];

type Body = Record<string, any>;
const body = (result: Result) => result.body as Body;
function track(result: Result): Result {
  const token = body(result)?.token;
  if (typeof token === "string") issuedTokens.push(token);
  return result;
}
const noStore = (result: Result) => result.headers?.["Cache-Control"] === "no-store";

async function main() {
  // ── default token ───────────────────────────────────────────────────────
  {
    console.log("default token");
    const repo = freshRepo();
    allRows.push([]);
    const first = track(await claimDefault(repo, actor("student"), {}, opts()));
    const b = body(first);
    check("first claim is 201 issued:true", first.status === 201 && b.issued === true, first);
    check("plaintext matches TOKEN_PATTERN", typeof b.token === "string" && TOKEN_PATTERN.test(b.token));
    check("first claim is no-store", noStore(first));
    check(
      "item is the default token",
      b.item?.isDefault === true && b.item?.origin === "default" && b.item?.name === DEFAULT_TOKEN_NAME && b.item?.status === "active",
      b.item,
    );
    check("default token expires in 90 days", b.item?.expiresAt === at(90).toISOString(), b.item?.expiresAt);
    check("createdBy is the owner", b.item?.createdBy?.id === USERS.student.id && b.item?.createdBy?.role === "student");
    const stored = repo.rows();
    check("one row stored with the token's hash", stored.length === 1 && stored[0].tokenHash === hashToken(b.token));
    check("item has no tokenHash", !("tokenHash" in (b.item ?? {})));

    const second = await claimDefault(repo, actor("student"), {}, opts());
    check(
      "second claim is 200 issued:false token:null, same item",
      second.status === 200 && body(second).issued === false && body(second).token === null && body(second).item?.id === b.item?.id,
      second,
    );
    check("second claim is no-store", noStore(second));

    const both = await Promise.all([
      claimDefault(repo, actor("teacher"), {}, opts()),
      claimDefault(repo, actor("teacher"), {}, opts()),
    ]);
    both.forEach(track);
    const statuses = both.map((r) => r.status).sort();
    check("concurrent claims give one 201 and one 200", statuses[0] === 200 && statuses[1] === 201, statuses);
    check(
      "the losing claim answers issued:false with the winner's item",
      both.some((r) => r.status === 200 && body(r).issued === false && body(r).token === null && body(r).item?.isDefault === true),
      both,
    );
    check(
      "exactly one default row for the teacher",
      repo.rows().filter((r) => r.userId === USERS.teacher.id && r.origin === "default").length === 1,
    );

    await adminSetLimit(repo, actor("admin"), { userId: USERS.student2.id, body: { limit: 0 } }, opts());
    const atLimit = await claimDefault(repo, actor("student2"), {}, opts());
    check(
      "claim at the limit is 200 reason:limit, item:null",
      atLimit.status === 200 && body(atLimit).issued === false && body(atLimit).item === null && body(atLimit).reason === "limit",
      atLimit,
    );
    check("nothing stored for the claim at the limit", repo.rows().every((r) => r.userId !== USERS.student2.id));
    await adminSetLimit(repo, actor("admin"), { userId: USERS.student2.id, body: { limit: null } }, opts());
    const later = track(await claimDefault(repo, actor("student2"), {}, opts()));
    check("a later claim under the limit issues it", later.status === 201 && body(later).issued === true, later);

    const revoked = await revoke(repo, actor("student"), { id: b.item.id }, opts(at(1)));
    check("owner revokes the default token", revoked.status === 200 && body(revoked).revokedAt === at(1).toISOString(), revoked);
    const afterRevoke = await claimDefault(repo, actor("student"), {}, opts(at(2)));
    check(
      "no re-issue after revoke (issued:false, item revoked)",
      afterRevoke.status === 200 && body(afterRevoke).issued === false && body(afterRevoke).token === null && body(afterRevoke).item?.status === "revoked",
      afterRevoke,
    );
    const expiredClaim = await claimDefault(repo, actor("teacher"), {}, opts(at(91)));
    check(
      "no re-issue after expiry (issued:false, item expired)",
      expiredClaim.status === 200 && body(expiredClaim).issued === false && body(expiredClaim).item?.status === "expired",
      expiredClaim,
    );
    const own = await listOwn(repo, actor("student"), {}, opts(at(2)));
    check("listOwn reports defaultToken.issued true", body(own).defaultToken?.issued === true, body(own));
    const none = await listOwn(repo, actor("student3"), {}, opts());
    check("listOwn reports defaultToken.issued false before any claim", body(none).defaultToken?.issued === false, body(none));
    allRows[allRows.length - 1] = repo.rows();
  }

  // ── multiple tokens and limits ──────────────────────────────────────────
  {
    console.log("multiple tokens");
    const repo = freshRepo();
    track(await claimDefault(repo, actor("student"), {}, opts()));
    const created: Result[] = [];
    for (let i = 1; i <= 4; i++) {
      created.push(track(await createOwn(repo, actor("student"), { name: `client ${i}` }, opts())));
    }
    check("student creates 4 more (5 with the default)", created.every((r) => r.status === 201), created.map((r) => r.status));
    check("created tokens are origin user, no-store", created.every((r) => body(r).item?.origin === "user" && noStore(r)));
    const sixth = await createOwn(repo, actor("student"), { name: "one too many" }, opts());
    check(
      "student's 6th active token is 409 limit",
      sixth.status === 409 && body(sixth).code === "limit" && body(sixth).maxActive === 5 && body(sixth).active === 5,
      sixth,
    );

    const teacherResults: Result[] = [];
    for (let i = 1; i <= 10; i++) {
      teacherResults.push(track(await createOwn(repo, actor("teacher"), { name: `t ${i}`, expiresInDays: 30 }, opts())));
    }
    check("teacher holds 10", teacherResults.every((r) => r.status === 201));
    const eleventh = await createOwn(repo, actor("teacher"), { name: "t 11" }, opts());
    check("teacher's 11th is 409 limit (maxActive 10)", eleventh.status === 409 && body(eleventh).maxActive === 10, eleventh);

    const setTwo = await adminSetLimit(repo, actor("admin"), { userId: USERS.teacher2.id, body: { limit: 2 } }, opts());
    check(
      "override 2 is reported",
      setTwo.status === 200 &&
        body(setTwo).limit?.maxActive === 2 &&
        body(setTwo).limit?.override === 2 &&
        body(setTwo).limit?.roleDefault === 10 &&
        noStore(setTwo),
      setTwo,
    );
    track(await createOwn(repo, actor("teacher2"), { name: "a" }, opts()));
    track(await createOwn(repo, actor("teacher2"), { name: "b" }, opts()));
    const third = await createOwn(repo, actor("teacher2"), { name: "c" }, opts());
    check("with override 2 the third is 409", third.status === 409 && body(third).maxActive === 2, third);
    await adminSetLimit(repo, actor("admin"), { userId: USERS.teacher2.id, body: { limit: null } }, opts());
    const restored = track(await createOwn(repo, actor("teacher2"), { name: "c" }, opts()));
    check("override null restores the role default", restored.status === 201, restored);

    for (let i = 1; i <= 5; i++) track(await createOwn(repo, actor("student3"), { name: `week ${i}`, expiresInDays: 7 }, opts()));
    const afterExpiry = track(await createOwn(repo, actor("student3"), { name: "fresh 1" }, opts(at(8))));
    check("expired tokens do not count", afterExpiry.status === 201, afterExpiry);
    for (let i = 2; i <= 5; i++) track(await createOwn(repo, actor("student3"), { name: `fresh ${i}` }, opts(at(8))));
    const full = await createOwn(repo, actor("student3"), { name: "fresh 6" }, opts(at(8)));
    check("5 active again → 409", full.status === 409, full);
    await revoke(repo, actor("student3"), { id: body(afterExpiry).item.id }, opts(at(8)));
    const afterRevoke = track(await createOwn(repo, actor("student3"), { name: "fresh 6" }, opts(at(8))));
    check("revoked tokens do not count", afterRevoke.status === 201, afterRevoke);

    const list = await listOwn(repo, actor("student3"), {}, opts(at(8)));
    const lb = body(list);
    check("listOwn is 200 no-store with role student", list.status === 200 && noStore(list) && lb.role === "student", lb.role);
    check("listOwn lists every token newest first", lb.items?.length === 11 && lb.items[0].name === "fresh 6", lb.items?.map((i: Body) => i.name));
    const statuses = new Set<string>((lb.items ?? []).map((i: Body) => i.status));
    check("listOwn statuses include active, expired, revoked", ["active", "expired", "revoked"].every((s) => statuses.has(s)), [...statuses]);
    check(
      "listOwn limit object",
      lb.limit?.maxActive === 5 && lb.limit?.active === 5 && lb.limit?.roleDefault === 5 && lb.limit?.override === null,
      lb.limit,
    );
    allRows.push(repo.rows());
  }

  // ── validation ──────────────────────────────────────────────────────────
  {
    console.log("validation");
    const badCreate: unknown[] = [
      { name: "" },
      { name: "   " },
      { name: "a".repeat(61) },
      { name: "bad\u0007name" },
      { name: "tab\tname" },
      { name: 5 },
      {},
      { name: "ok", expiresInDays: "90" },
      { name: "ok", expiresInDays: 14 },
      { name: "ok", expiresInDays: null },
      null,
      [],
      "name",
    ];
    for (const input of badCreate) {
      const parsed = parseCreateInput(input);
      check(
        `create input ${JSON.stringify(input)} → 400 validation`,
        !parsed.ok && parsed.result.status === 400 && (parsed.result.body as Body).code === "validation",
      );
    }
    const good = parseCreateInput({ name: `  ${"a".repeat(60)}  ` });
    check("60-char name (trimmed) with default 90 days", good.ok && good.value.name.length === 60 && good.value.expiresInDays === 90);
    const year = parseCreateInput({ name: "x", expiresInDays: 365 });
    check("expiresInDays 365 accepted", year.ok && year.value.expiresInDays === 365);

    for (const bad of ["xyz", "0".repeat(23), "g".repeat(24), 123, null, undefined]) {
      const parsed = parseObjectId(bad);
      check(`id ${JSON.stringify(bad)} → 400`, !parsed.ok && parsed.result.status === 400);
    }
    check("24-hex id accepted (any case)", parseObjectId("ABCDEF0123456789abcdef01").ok);

    for (const bad of [{ limit: 51 }, { limit: -1 }, { limit: 1.5 }, { limit: "5" }, {}, null, { other: 1 }]) {
      const parsed = parseLimitInput(bad);
      check(`limit ${JSON.stringify(bad)} → 400`, !parsed.ok && parsed.result.status === 400 && (parsed.result.body as Body).code === "validation");
    }
    const nullLimit = parseLimitInput({ limit: null });
    check("limit null accepted", nullLimit.ok && nullLimit.value === null);
    const zero = parseLimitInput({ limit: 0 });
    const fifty = parseLimitInput({ limit: 50 });
    check("limit 0 and 50 accepted", zero.ok && zero.value === 0 && fifty.ok && fifty.value === 50);

    const q = (s: string) => parseAdminListQuery(new URLSearchParams(s));
    for (const bad of [`q=${"x".repeat(101)}`, "status=bogus", "role=root", "origin=x", "userId=nope"]) {
      const parsed = q(bad);
      check(`admin query ${bad.slice(0, 20)} → 400`, !parsed.ok && parsed.result.status === 400);
    }
    const defaults = q("");
    check(
      "admin query defaults",
      defaults.ok && defaults.value.status === "all" && defaults.value.page === 1 && defaults.value.pageSize === 50,
      defaults,
    );
    const paging = q(`page=abc&pageSize=500&q=${"x".repeat(100)}&role=student&status=revoked&origin=user&userId=${UNKNOWN_ID}`);
    check(
      "admin query parses filters, falls back on bad page, caps pageSize",
      paging.ok &&
        paging.value.page === 1 &&
        paging.value.pageSize === 200 &&
        paging.value.q?.length === 100 &&
        paging.value.role === "student" &&
        paging.value.status === "revoked" &&
        paging.value.origin === "user" &&
        paging.value.userId === UNKNOWN_ID,
      paging,
    );
    const zeroSize = q("pageSize=0&page=3");
    check("pageSize 0 falls back to 50", zeroSize.ok && zeroSize.value.pageSize === 50 && zeroSize.value.page === 3);

    const repo = freshRepo();
    const viaService = await createOwn(repo, actor("teacher"), { name: "" }, opts());
    check("createOwn returns the 400", viaService.status === 400 && (viaService.body as Body).error === "名稱需為 1–60 字", viaService);
    const badRevoke = await revoke(repo, actor("teacher"), { id: "nope" }, opts());
    check("revoke with a bad id → 400", badRevoke.status === 400, badRevoke);

    const legacy = toTokenItem(
      {
        id: id(99),
        userId: USERS.teacher.id,
        name: "old",
        tokenHash: "h",
        displayPrefix: "celpat_abcde",
        scopes: ["mcp"],
        createdBy: null,
        revokedBy: null,
        createdAt: T0,
        expiresAt: at(30),
        lastUsedAt: null,
        revokedAt: null,
      } as TokenRow,
      new Map(),
      T0,
    );
    check(
      "legacy row → origin user, isDefault false, createdBy/revokedBy null",
      legacy.origin === "user" && legacy.isDefault === false && legacy.createdBy === null && legacy.revokedBy === null && legacy.status === "active",
      legacy,
    );
  }

  // ── admin ───────────────────────────────────────────────────────────────
  {
    console.log("admin");
    const repo = freshRepo();
    const admin = actor("admin");
    const t1 = track(await createOwn(repo, actor("teacher"), { name: "teacher laptop" }, opts()));
    track(await createOwn(repo, actor("teacher"), { name: "teacher desktop" }, opts()));
    const sDefault = track(await claimDefault(repo, actor("student"), {}, opts()));
    const linesBefore = logLines.length;

    const forStudent = track(await adminCreate(repo, admin, { userId: USERS.student.id, body: { name: "班務電腦", expiresInDays: 30 } }, opts()));
    const fb = body(forStudent);
    check("adminCreate for a student is 201 no-store with a plaintext", forStudent.status === 201 && noStore(forStudent) && TOKEN_PATTERN.test(fb.token));
    check("adminCreate item origin admin, createdBy the admin", fb.item?.origin === "admin" && fb.item?.createdBy?.id === USERS.admin.id && fb.item?.createdBy?.role === "admin", fb.item);
    const created = logLines.slice(linesBefore);
    check(
      "adminCreate logs one info line with ids only",
      created.length === 1 && created[0] === `[access-tokens] admin=${USERS.admin.id} created token=${fb.item?.id} for user=${USERS.student.id}`,
      created,
    );
    const studentList = body(await listOwn(repo, actor("student"), {}, opts()));
    const adminMade = studentList.items?.find((i: Body) => i.id === fb.item?.id);
    check("the student's list shows createdBy (admin name)", adminMade?.createdBy?.displayName === USERS.admin.displayName, adminMade);
    check("admin-created token counts toward the student's limit", studentList.limit?.active === 2, studentList.limit);

    const self = track(await adminCreate(repo, admin, { userId: USERS.admin.id, body: { name: "my own" } }, opts()));
    check("adminCreate for self → origin user, no log line", body(self).item?.origin === "user" && logLines.length === linesBefore + 1, body(self).item);

    const missing = await adminCreate(repo, admin, { userId: UNKNOWN_ID, body: { name: "x" } }, opts());
    check("adminCreate unknown user → 404", missing.status === 404 && body(missing).code === "not_found", missing);
    const badBody = await adminCreate(repo, admin, { userId: USERS.student.id, body: { name: "" } }, opts());
    check("adminCreate bad body → 400", badBody.status === 400, badBody);
    await adminSetLimit(repo, admin, { userId: USERS.student2.id, body: { limit: 0 } }, opts());
    const targetFull = await adminCreate(repo, admin, { userId: USERS.student2.id, body: { name: "x" } }, opts());
    check("adminCreate at the target's limit → 409", targetFull.status === 409 && body(targetFull).maxActive === 0, targetFull);

    const all = await adminList(repo, admin, { query: new URLSearchParams() }, opts());
    const ab = body(all);
    check("adminList all: 5 tokens across 3 accounts, no-store", all.status === 200 && noStore(all) && ab.total === 5 && ab.items?.length === 5, ab.total);
    check(
      "adminList sorted newest first",
      ab.items?.every((item: Body, i: number, arr: Body[]) => i === 0 || arr[i - 1].id > item.id),
      ab.items?.map((i: Body) => i.id),
    );
    const teacherItem = ab.items?.find((i: Body) => i.id === body(t1).item?.id);
    check(
      "adminList owner filled in",
      teacherItem?.owner?.username === "teacher1" && teacherItem?.owner?.schoolName === "測試學校" && teacherItem?.owner?.role === "teacher",
      teacherItem?.owner,
    );
    check("adminList items carry no tokenHash", ab.items?.every((i: Body) => !("tokenHash" in i)));
    const list = async (qs: string) => body(await adminList(repo, admin, { query: new URLSearchParams(qs) }, opts()));
    const students = await list("role=student");
    check("filter role=student", students.total === 2 && students.items.every((i: Body) => i.owner?.role === "student"), students.total);
    const defaults = await list("origin=default");
    check("filter origin=default", defaults.total === 1 && defaults.items[0].id === body(sDefault).item?.id, defaults.total);
    const admins = await list("origin=admin");
    check("filter origin=admin", admins.total === 1 && admins.items[0].id === fb.item?.id, admins.total);
    const users = await list("origin=user");
    check("filter origin=user", users.total === 3, users.total);
    const byUser = await list(`userId=${USERS.teacher.id}`);
    check("filter userId", byUser.total === 2 && byUser.items.every((i: Body) => i.owner?.id === USERS.teacher.id), byUser.total);
    const byName = await list("q=TEACH");
    check("q matches username case-insensitively", byName.total === 2, byName.total);
    const byLogin = await list("q=stud001");
    check("q matches edcityLoginId", byLogin.total === 2 && byLogin.items.every((i: Body) => i.owner?.id === USERS.student.id), byLogin.total);
    const byDisplay = await list("q=陳老師");
    check("q matches displayName", byDisplay.total === 2, byDisplay.total);
    const page2 = await list("pageSize=2&page=2");
    check(
      "paging: page 2 of size 2",
      page2.total === 5 && page2.page === 2 && page2.pageSize === 2 && page2.items.length === 2 && page2.items[0].id === ab.items[2].id,
      page2,
    );
    const badQuery = await adminList(repo, admin, { query: new URLSearchParams("status=nope") }, opts());
    check("adminList bad status → 400", badQuery.status === 400, badQuery);

    const before = logLines.length;
    const revoked = await adminRevoke(repo, admin, { id: body(sDefault).item.id }, opts(at(1)));
    check("adminRevoke another user's token → 200", revoked.status === 200 && body(revoked).revokedAt === at(1).toISOString() && noStore(revoked), revoked);
    check(
      "adminRevoke logs ids only",
      logLines.length === before + 1 &&
        logLines[before] === `[access-tokens] admin=${USERS.admin.id} revoked token=${body(sDefault).item.id} of user=${USERS.student.id}`,
      logLines.slice(before),
    );
    const again = await adminRevoke(repo, actor("admin2"), { id: body(sDefault).item.id }, opts(at(2)));
    check("revoking twice keeps the first revokedAt", body(again).revokedAt === at(1).toISOString() && logLines.length === before + 1, again);
    const revokedList = await list("status=revoked");
    check(
      "filter status=revoked shows revokedBy the first admin",
      revokedList.total === 1 && revokedList.items[0].revokedBy?.id === USERS.admin.id && revokedList.items[0].status === "revoked",
      revokedList,
    );
    const active = await list("status=active");
    check("filter status=active", active.total === 4, active.total);
    const expired = body(await adminList(repo, admin, { query: new URLSearchParams("status=expired") }, opts(at(31))));
    check("filter status=expired (30-day admin token at day 31)", expired.total === 1 && expired.items[0].id === fb.item?.id, expired.total);
    const viaOwnRoute = await revoke(repo, admin, { id: body(t1).item.id }, opts(at(1)));
    check("an admin may revoke any token through DELETE /api/access-tokens/{id}", viaOwnRoute.status === 200, viaOwnRoute);
    const unknownRevoke = await adminRevoke(repo, admin, { id: UNKNOWN_ID }, opts());
    check("adminRevoke unknown id → 404", unknownRevoke.status === 404, unknownRevoke);
    const badRevoke = await adminRevoke(repo, admin, { id: "zz" }, opts());
    check("adminRevoke bad id → 400", badRevoke.status === 400, badRevoke);

    const account = await adminAccount(repo, admin, { userId: USERS.student.id }, opts(at(1)));
    const acc = body(account);
    check(
      "adminAccount returns user, limit and items",
      account.status === 200 &&
        noStore(account) &&
        acc.user?.id === USERS.student.id &&
        acc.user?.schoolName === "測試學校" &&
        acc.limit?.maxActive === 5 &&
        acc.limit?.active === 1 &&
        acc.items?.length === 2,
      acc,
    );
    check("adminAccount user summary has no accessTokenLimit field", acc.user && !("accessTokenLimit" in acc.user));
    const accMissing = await adminAccount(repo, admin, { userId: UNKNOWN_ID }, opts());
    check("adminAccount unknown user → 404", accMissing.status === 404, accMissing);
    const accBad = await adminAccount(repo, admin, { userId: "x" }, opts());
    check("adminAccount bad id → 400", accBad.status === 400, accBad);

    const setLimit = await adminSetLimit(repo, admin, { userId: USERS.student.id, body: { limit: 3 } }, opts());
    check("adminSetLimit returns the new limit", setLimit.status === 200 && body(setLimit).limit?.maxActive === 3 && body(setLimit).limit?.override === 3, setLimit);
    check("adminSetLimit persisted", repo.users().find((u) => u.id === USERS.student.id)?.accessTokenLimit === 3);
    const setMissing = await adminSetLimit(repo, admin, { userId: UNKNOWN_ID, body: { limit: 3 } }, opts());
    check("adminSetLimit unknown user → 404", setMissing.status === 404, setMissing);
    const setBad = await adminSetLimit(repo, admin, { userId: USERS.student.id, body: { limit: 51 } }, opts());
    check("adminSetLimit 51 → 400", setBad.status === 400, setBad);

    const otherList = await listOwn(repo, admin, { userId: USERS.student.id }, opts());
    check("admin listOwn ?userId → that user's items", otherList.status === 200 && body(otherList).items?.length === 2, otherList);
    allRows.push(repo.rows());
  }

  // ── admin token counts ──────────────────────────────────────────────────
  {
    console.log("admin token counts");
    const repo = freshRepo();
    const admin = actor("admin");
    track(await createOwn(repo, actor("student"), { name: "kept" }, opts()));
    const gone = track(await createOwn(repo, actor("student"), { name: "revoked" }, opts()));
    await revoke(repo, actor("student"), { id: body(gone).item.id }, opts(at(1)));
    track(await createOwn(repo, actor("student"), { name: "week", expiresInDays: 7 }, opts()));
    await adminSetLimit(repo, admin, { userId: USERS.student2.id, body: { limit: 2 } }, opts());

    const userIds = [USERS.student.id, USERS.student2.id, USERS.teacher.id, UNKNOWN_ID, USERS.student.id].join(",");
    const result = await adminTokenCounts(repo, admin, { query: new URLSearchParams({ userIds }) }, opts(at(8)));
    const counts = body(result).counts as Record<string, Body> | undefined;
    check("adminTokenCounts is 200 no-store", result.status === 200 && noStore(result), result);
    check(
      "student: 1 active of 3 (revoked and expired excluded), maxActive 5",
      counts?.[USERS.student.id]?.active === 1 && counts?.[USERS.student.id]?.total === 3 && counts?.[USERS.student.id]?.maxActive === 5,
      counts?.[USERS.student.id],
    );
    check(
      "student2 override: maxActive 2, no tokens",
      counts?.[USERS.student2.id]?.maxActive === 2 && counts?.[USERS.student2.id]?.active === 0 && counts?.[USERS.student2.id]?.total === 0,
      counts?.[USERS.student2.id],
    );
    check(
      "teacher with no tokens: {0, 0, 10}",
      counts?.[USERS.teacher.id]?.active === 0 && counts?.[USERS.teacher.id]?.total === 0 && counts?.[USERS.teacher.id]?.maxActive === 10,
      counts?.[USERS.teacher.id],
    );
    check("unknown id omitted", counts !== undefined && !(UNKNOWN_ID in counts), counts);
    check("duplicate id counted once (3 keys)", counts !== undefined && Object.keys(counts).length === 3, counts);

    const tooMany = Array.from({ length: 201 }, (_, i) => id(1000 + i)).join(",");
    for (const [label, value] of [
      ["empty", ""],
      ["only commas", ",,"],
      ["201 ids", tooMany],
      ["non-id", "xyz"],
    ] as const) {
      const bad = await adminTokenCounts(repo, admin, { query: new URLSearchParams({ userIds: value }) }, opts());
      check(`adminTokenCounts ${label} → 400 validation`, bad.status === 400 && body(bad).code === "validation" && noStore(bad), bad);
    }
    const absent = await adminTokenCounts(repo, admin, { query: new URLSearchParams() }, opts());
    check("adminTokenCounts without userIds → 400", absent.status === 400, absent);
    allRows.push(repo.rows());
  }

  // ── denial ──────────────────────────────────────────────────────────────
  {
    console.log("denial");
    const repo = freshRepo();
    const teacherToken = track(await createOwn(repo, actor("teacher"), { name: "teacher" }, opts()));
    const tokenId = body(teacherToken).item.id;
    for (const who of ["teacher", "student"] as const) {
      const a = actor(who);
      const results: Array<[string, Result]> = [
        ["adminList", await adminList(repo, a, { query: new URLSearchParams() }, opts())],
        ["adminAccount", await adminAccount(repo, a, { userId: USERS.student.id }, opts())],
        ["adminCreate", await adminCreate(repo, a, { userId: USERS.student.id, body: { name: "x" } }, opts())],
        ["adminSetLimit", await adminSetLimit(repo, a, { userId: USERS.student.id, body: { limit: 50 } }, opts())],
        ["adminRevoke", await adminRevoke(repo, a, { id: tokenId }, opts())],
        ["adminTokenCounts", await adminTokenCounts(repo, a, { query: new URLSearchParams({ userIds: "bad" }) }, opts())],
      ];
      for (const [op, result] of results) {
        check(`${who} ${op} → 403 forbidden`, result.status === 403 && body(result).code === "forbidden" && body(result).error === "需要管理員權限", result);
      }
    }
    const probe = await revoke(repo, actor("student"), { id: tokenId }, opts());
    check("student revoking a teacher's token → 404", probe.status === 404 && body(probe).code === "not_found", probe);
    check("…and the token stays active", repo.rows().find((r) => r.id === tokenId)?.revokedAt === null);
    const peek = await listOwn(repo, actor("teacher"), { userId: USERS.student.id }, opts());
    check("?userId for a non-admin → 403", peek.status === 403, peek);
    check("nothing was created by the denied calls", repo.rows().length === 1 && repo.users().every((u) => u.accessTokenLimit === null));
    allRows.push(repo.rows());
  }

  // ── revocation reaches verifyToken ──────────────────────────────────────
  {
    console.log("revoked token");
    const repo = freshRepo();
    const created = track(await createOwn(repo, actor("student"), { name: "cli" }, opts()));
    const token = body(created).token as string;
    const store = repo.tokenStore();
    const okBefore = await verifyToken(store, token, at(1));
    check("verifyToken accepts the new token", okBefore.ok === true, okBefore);
    await revoke(repo, actor("student"), { id: body(created).item.id }, opts(at(1)));
    const afterRevoke = await verifyToken(store, token, at(1));
    check("verifyToken refuses it on the next call (reason revoked)", !afterRevoke.ok && afterRevoke.reason === "revoked", afterRevoke);
    allRows.push(repo.rows());
  }

  // ── no plaintext anywhere ───────────────────────────────────────────────
  {
    console.log("no plaintext");
    check("tokens were issued", issuedTokens.length > 20, issuedTokens.length);
    check("every issued token is distinct", new Set(issuedTokens).size === issuedTokens.length);
    const leakedLog = logLines.filter((line) => issuedTokens.some((t) => line.includes(t) || line.includes(hashToken(t))));
    check("no log line contains a plaintext or hash", leakedLog.length === 0, leakedLog);
    const stored = allRows.flat();
    const leakedRows = stored.filter((row) => {
      const text = JSON.stringify(row);
      return issuedTokens.some((t) => text.includes(t));
    });
    check("no stored row contains a plaintext", leakedRows.length === 0, leakedRows.length);
    const hashes = new Set(stored.map((row) => row.tokenHash));
    check("every issued token is stored by its hash", issuedTokens.every((t) => hashes.has(hashToken(t))));
  }

  if (failures() > 0) {
    console.log(`FAIL (${failures()} failed)`);
    process.exit(1);
  }
  console.log("PASS");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
