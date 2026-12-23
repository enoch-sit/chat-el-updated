/**
 * In-memory fake of the /api/custom-tools API for the MCP and CLI tests. No
 * database, no AI: it keeps apps in a Map and decides access with the REAL
 * policy (lib/custom-tools-policy.ts: permissionsFor, accessSource,
 * canCreate, subjectGateOpen, parseAssignmentsInput), so a denial seen in a
 * test is the policy's answer. Status codes, bodies and error codes follow
 * lib/custom-tools-service.ts and lib/html-app-generation.ts, simplified where
 * the tests do not look (labels, warnings, owner names).
 *
 * Three ways in:
 *   - api.handle(userId, call)        direct (HTTP MCP test)
 *   - startFakeCustomToolsServer(api) a node:http stub on 127.0.0.1, user from
 *                                     `Cookie: session=<userId>` (stdio, CLI);
 *                                     { authMe: true } adds GET /api/auth/me,
 *                                     { mcp: handler } serves POST /api/mcp
 *   - fakeHtmlAppsBackend(api, id)    an HtmlAppsBackend over handle()
 *
 * Never import server-only modules here: tsx runs this file.
 */

import http from "node:http";
import type { AddressInfo } from "node:net";
import { parseSubjectParam } from "@/lib/custom-tools";
import {
  accessSource,
  appSubject,
  canCreate,
  parseAssignmentsInput,
  permissionsFor,
  subjectGateOpen,
  type AppAssignmentRecord,
  type AppRecord,
  type AppViewer,
} from "@/lib/custom-tools-policy";
import { SUBJECTS, type SubjectValue } from "@/lib/subjects";
import { DEFAULT_SHARE_POLICY, parseSharePatch, resolveShareControls, type StoredShare } from "@/lib/share-control";
import type { McpHttpHandler } from "../../lib/mcp/http";
import { appsBackend, unwrapApiResponse, type ApiCall, type HtmlAppsBackend } from "../../lib/mcp/tools/html-apps";

const hex = (prefix: string, n: number) => `${prefix}${String(n).padStart(24 - prefix.length, "0")}`;

export const FAKE_SCHOOLS = { A: hex("5c0a", 1), B: hex("5c0b", 2), C: hex("5c0c", 3) } as const;
export const FAKE_CLASSES = { C1: hex("c1a5", 1) } as const;
const CLASS_SCHOOL: Record<string, string> = { [FAKE_CLASSES.C1]: FAKE_SCHOOLS.A };

const ALL_SUBJECTS = SUBJECTS.map((s) => s.value) as SubjectValue[];
const TEACHER_SUBJECTS: SubjectValue[] = ["math", "science"];

export interface FakeUser {
  id: string;
  name: string;
  viewer: AppViewer;
}

function user(
  name: string,
  id: string,
  role: AppViewer["role"],
  schoolId: string | null,
  over: Partial<AppViewer> = {},
): FakeUser {
  return {
    id,
    name,
    viewer: {
      userId: id,
      role,
      schoolId,
      classIds: [],
      subjects: role === "admin" ? ALL_SUBJECTS : TEACHER_SUBJECTS,
      disabledTopics: [],
      ...over,
    },
  };
}

export const FAKE_USERS = {
  admin: user("admin", hex("ad", 1), "admin", null),
  teacher: user("teacher", hex("a1", 1), "teacher", FAKE_SCHOOLS.A, { classIds: [FAKE_CLASSES.C1] }),
  colleague: user("colleague", hex("a1", 2), "teacher", FAKE_SCHOOLS.A),
  outsider: user("outsider", hex("b1", 1), "teacher", FAKE_SCHOOLS.B),
  closed: user("closed", hex("cc", 1), "teacher", FAKE_SCHOOLS.C, { disabledTopics: ["science:custom-tools"] }),
  student: user("student", hex("a5", 1), "student", FAKE_SCHOOLS.A, { classIds: [FAKE_CLASSES.C1] }),
} satisfies Record<string, FakeUser>;

export type FakeUserName = keyof typeof FAKE_USERS;

/** Ids of the two apps every fresh fake starts with (both created by `teacher`). */
export const FAKE_APP_IDS = { science: hex("a990", 1), math: hex("a990", 2) } as const;

export const FAKE_GENERATED_HTML = "<!doctype html><html><body>generated</body></html>";

interface FakeApp {
  id: string;
  subject: SubjectValue;
  title: string;
  sub: string;
  group: string;
  icon: string;
  iconBg: string;
  html: string;
  userId: string;
  sharedWithStudents: boolean;
  sharedClassIds: string[];
  sharedWithColleagues: boolean;
  assignments: AppAssignmentRecord[];
  /** Share controls; missing reads as the defaults. */
  sharePaused?: boolean;
  shareStartsAt?: string | null;
  shareEndsAt?: string | null;
  speechEnabled?: boolean;
  customLoggingEnabled?: boolean;
  updatedAt: string;
}

export interface FakeResponse {
  status: number;
  body: unknown;
}

export interface FakeCustomToolsApi {
  handle(userId: string | null, call: ApiCall): Promise<FakeResponse>;
  /** Every request that reached the fake, in order. */
  requests: { userId: string | null; method: string; path: string }[];
  /** How many times the "model" ran (generate calls that passed every check). */
  modelCalls(): number;
}

const usersById = new Map<string, FakeUser>(Object.values(FAKE_USERS).map((u) => [u.id, u]));

function err(status: number, error: string, code: string): FakeResponse {
  return { status, body: { error, code } };
}
const ok = (body: unknown, status = 200): FakeResponse => ({ status, body });
const notFound = () => err(404, "Not found", "not_found");

function isObj(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function createFakeCustomToolsApi(): FakeCustomToolsApi {
  const apps = new Map<string, FakeApp>();
  let nextId = 100;
  let models = 0;
  const requests: FakeCustomToolsApi["requests"] = [];
  const now = () => new Date().toISOString();

  function add(fields: Partial<FakeApp> & Pick<FakeApp, "subject" | "title" | "html" | "userId">): FakeApp {
    const app: FakeApp = {
      id: fields.id ?? hex("a990", nextId++),
      sub: "",
      group: "",
      icon: "Variable",
      iconBg: "bg-blue-500",
      sharedWithStudents: false,
      sharedClassIds: [],
      sharedWithColleagues: false,
      assignments: [],
      updatedAt: now(),
      ...fields,
    };
    apps.set(app.id, app);
    return app;
  }

  add({
    id: FAKE_APP_IDS.science,
    subject: "science",
    title: "Seed science app",
    html: "<p>science</p>",
    userId: FAKE_USERS.teacher.id,
  });
  add({
    id: FAKE_APP_IDS.math,
    subject: "math",
    title: "Seed math app",
    html: "<p>math</p>",
    userId: FAKE_USERS.teacher.id,
    sharedWithStudents: true,
    sharedClassIds: [FAKE_CLASSES.C1],
    sharedWithColleagues: true,
  });

  /** The owner's school while the owner is a teacher (AppRecord.authorSchoolId). */
  function ownerSchool(app: FakeApp): string | null {
    const owner = usersById.get(app.userId)?.viewer;
    return owner?.role === "teacher" ? owner.schoolId : null;
  }

  function record(app: FakeApp): AppRecord {
    return {
      subject: app.subject,
      userId: app.userId,
      authorSchoolId: ownerSchool(app),
      sharedWithStudents: app.sharedWithStudents,
      sharedClassIds: app.sharedClassIds,
      sharedWithColleagues: app.sharedWithColleagues,
      assignments: app.assignments,
      sharePaused: app.sharePaused,
      shareStartsAt: app.shareStartsAt ? new Date(app.shareStartsAt) : null,
      shareEndsAt: app.shareEndsAt ? new Date(app.shareEndsAt) : null,
    };
  }

  function summary(viewer: AppViewer, app: FakeApp) {
    const perms = permissionsFor(viewer, record(app));
    const {
      html: _html,
      sharedClassIds: _classes,
      assignments,
      userId,
      sharePaused: _p,
      shareStartsAt: _s,
      shareEndsAt: _e,
      speechEnabled: _sp,
      customLoggingEnabled: _cl,
      ...rest
    } = app;
    return {
      ...rest,
      ownerId: userId,
      ownerName: usersById.get(userId)?.name ?? "未知用戶",
      source: accessSource(viewer, record(app)) ?? "own",
      permissions: perms,
      ...(perms.canAssign ? { assignmentCount: assignments.length } : {}),
    };
  }

  const item = (viewer: AppViewer, app: FakeApp) => ({ ...summary(viewer, app), html: app.html });

  /** The app if the viewer may read it; unreadable and missing look the same. */
  function load(viewer: AppViewer, id: string) {
    const app = apps.get(id);
    if (!app) return null;
    const perms = permissionsFor(viewer, record(app));
    return perms.canRead ? { app, perms } : null;
  }

  function gateDenied(viewer: AppViewer, subject: SubjectValue): FakeResponse | null {
    if (subjectGateOpen(viewer, subject)) return null;
    return err(403, viewer.subjects.includes(subject) ? "此主題未開放" : "無權存取此科目", "topic_closed");
  }

  function parseSubject(value: unknown, allowAll: boolean) {
    const parsed = parseSubjectParam(value, { allowAll, fallback: "math" });
    return parsed.ok ? parsed.subject : null;
  }

  /** The editable fields of a create (partial = false) or a PATCH (partial = true). */
  function fields(body: Record<string, unknown>, partial: boolean): Partial<FakeApp> | string {
    if (partial && body.subject !== undefined) return "科目不可更改";
    const out: Partial<FakeApp> = {};
    for (const key of ["title", "sub", "group", "icon", "iconBg"] as const) {
      const value = body[key];
      if (value === undefined) continue;
      if (typeof value !== "string") return `${key} 無效`;
      out[key] = value.trim();
    }
    if (!partial || "title" in out) {
      if (!out.title) return "請輸入工具名稱";
    }
    if (!partial || body.html !== undefined) {
      if (typeof body.html !== "string" || !body.html.trim()) return "請上傳或輸入工具的 HTML";
      out.html = body.html;
    }
    return out;
  }

  function list(viewer: AppViewer, query: Record<string, string> | undefined): FakeResponse {
    const subject = parseSubject(query?.subject, true);
    if (!subject) return err(400, "科目無效", "invalid_subject");
    if (subject !== "all") {
      const denied = gateDenied(viewer, subject);
      if (denied) return denied;
    }
    const items = [...apps.values()]
      .filter((app) => (subject === "all" || appSubject(app) === subject) && permissionsFor(viewer, record(app)).canRead)
      .map((app) => summary(viewer, app));
    return ok({ items });
  }

  function create(viewer: AppViewer, body: unknown): FakeResponse {
    if (!isObj(body)) return err(400, "請求格式錯誤", "validation");
    const subject = parseSubject(body.subject, false) as SubjectValue | null;
    if (!subject) return err(400, "科目無效", "invalid_subject");
    if (viewer.role === "student") return err(403, "僅老師或管理員可建立應用", "forbidden");
    if (!canCreate(viewer, subject)) return gateDenied(viewer, subject) ?? err(403, "僅老師或管理員可建立應用", "forbidden");
    const parsed = fields(body, false);
    if (typeof parsed === "string") return err(400, parsed, "validation");
    const app = add({ ...(parsed as FakeApp), subject, userId: viewer.userId });
    return ok({ item: item(viewer, app) }, 201);
  }

  function generate(viewer: AppViewer, body: unknown): FakeResponse {
    if (!isObj(body)) return err(400, "請求格式錯誤", "validation");
    // The MCP and CLI clients must always ask for JSON, never the NDJSON stream.
    if (body.stream !== false) return err(400, "fake API: stream must be false", "validation");
    let subject: SubjectValue | null = null;
    if (body.subject !== undefined && body.subject !== null && body.subject !== "") {
      subject = parseSubject(body.subject, false) as SubjectValue | null;
      if (!subject) return err(400, "科目無效", "invalid_subject");
    }
    if (typeof body.prompt !== "string" || !body.prompt.trim()) return err(400, "請輸入要求或附上圖片", "validation");
    if (body.save !== undefined && typeof body.save !== "boolean") return err(400, "save 必須是 true 或 false", "validation");
    let existing: FakeApp | null = null;
    if (typeof body.toolId === "string" && body.toolId) {
      const loaded = load(viewer, body.toolId);
      if (!loaded) return notFound();
      if (!loaded.perms.canEdit) return err(403, "無權修改此應用", "forbidden");
      existing = loaded.app;
      if (subject && subject !== existing.subject) return err(400, "科目與應用不符", "validation");
    }
    const target: SubjectValue = existing?.subject ?? subject ?? "math";
    // Checked before the model, as in lib/html-app-generation.ts.
    if (!canCreate(viewer, target)) {
      if (viewer.role !== "student" && !subjectGateOpen(viewer, target)) {
        return err(403, viewer.subjects.includes(target) ? "此主題未開放" : "無權存取此科目", "topic_closed");
      }
      return err(403, "僅老師或管理員可生成應用", "forbidden");
    }
    models++;
    const title = "Generated";
    const html = FAKE_GENERATED_HTML;
    if (body.save !== true) return ok({ title, html });
    const wanted = typeof body.title === "string" && body.title.trim() ? body.title.trim() : undefined;
    let saved: FakeApp;
    if (existing) {
      existing.html = html;
      if (wanted) existing.title = wanted;
      existing.updatedAt = now();
      saved = existing;
    } else {
      saved = add({ subject: target, title: wanted ?? title, html, userId: viewer.userId });
    }
    return ok({ title, html, item: item(viewer, saved) });
  }

  function sharing(viewer: AppViewer, app: FakeApp, body: unknown, method: string): FakeResponse {
    const school = ownerSchool(app);
    const classes = Object.entries(CLASS_SCHOOL)
      .filter(([, s]) => s === school)
      .map(([id]) => ({ id, name: `class ${id.slice(-2)}` }));
    if (method === "GET") {
      if (school === null) return err(400, "管理員建立的應用請使用指派", "validation");
      const listed = new Set(classes.map((c) => c.id));
      const ownerClasses = usersById.get(app.userId)?.viewer.classIds ?? [];
      const source = app.sharedClassIds.length ? app.sharedClassIds : ownerClasses;
      return ok({
        classes,
        selectedClassIds: source.filter((id) => listed.has(id)),
        sharedWithStudents: app.sharedWithStudents,
        sharedWithColleagues: app.sharedWithColleagues,
      });
    }
    if (school === null) return err(400, "管理員建立的應用請使用指派", "validation");
    // The real PATCH rules (lib/share-control.ts) with the default school
    // policy: any of the share fields, only supplied fields change.
    const stored: StoredShare = {
      sharedWithStudents: app.sharedWithStudents,
      sharedClassIds: app.sharedClassIds,
      sharedWithColleagues: app.sharedWithColleagues,
      ...resolveShareControls(app),
    };
    const parsed = parseSharePatch({
      body: isObj(body) ? body : {},
      stored,
      policy: { ...DEFAULT_SHARE_POLICY },
      shareableClassIds: classes.map((c) => c.id),
      now: new Date(),
    });
    if (!parsed.ok) return err(parsed.status, parsed.message, parsed.code);
    const next = parsed.next;
    app.sharedWithStudents = next.sharedWithStudents;
    app.sharedClassIds = [...next.sharedClassIds];
    app.sharedWithColleagues = next.sharedWithColleagues;
    app.sharePaused = next.sharePaused;
    app.shareStartsAt = next.shareStartsAt ? next.shareStartsAt.toISOString() : null;
    app.shareEndsAt = next.shareEndsAt ? next.shareEndsAt.toISOString() : null;
    app.speechEnabled = next.speechEnabled;
    app.customLoggingEnabled = next.customLoggingEnabled;
    app.updatedAt = now();
    return ok({
      id: app.id,
      sharedWithStudents: app.sharedWithStudents,
      sharedClassIds: app.sharedClassIds,
      sharedWithColleagues: app.sharedWithColleagues,
      sharePaused: app.sharePaused,
      shareStartsAt: app.shareStartsAt,
      shareEndsAt: app.shareEndsAt,
      speechEnabled: app.speechEnabled,
      customLoggingEnabled: app.customLoggingEnabled,
    });
  }

  function exists(kind: string, id: string): boolean {
    if (kind === "user") return usersById.has(id);
    if (kind === "class") return id in CLASS_SCHOOL;
    return (Object.values(FAKE_SCHOOLS) as string[]).includes(id);
  }

  function describe(app: FakeApp) {
    return {
      assignments: app.assignments.map((a) => ({ ...a, label: a.id, missing: !exists(a.kind, a.id) })),
      warnings: [] as string[],
    };
  }

  function assignments(app: FakeApp, body: unknown, method: string): FakeResponse {
    if (method === "GET") return ok(describe(app));
    if (!isObj(body)) return err(400, "請求格式錯誤", "validation");
    const parsed = parseAssignmentsInput(body.assignments);
    if (!parsed.ok) return ok({ error: parsed.error, code: "validation", invalid: parsed.invalid }, 400);
    const invalid = parsed.value.filter((a) => !exists(a.kind, a.id)).map((a) => ({ kind: a.kind, id: a.id }));
    if (invalid.length > 0) return ok({ error: "部分指派對象不存在", code: "validation", invalid }, 400);
    app.assignments = parsed.value;
    app.updatedAt = now();
    return ok(describe(app));
  }

  function route(viewer: AppViewer, call: ApiCall): FakeResponse {
    const base = "/api/custom-tools";
    if (call.path !== base && !call.path.startsWith(`${base}/`)) return notFound();
    const parts = call.path.slice(base.length).split("/").filter(Boolean).map(decodeURIComponent);
    const { method, body } = call;
    if (parts.length === 0) {
      if (method === "GET") return list(viewer, call.query);
      if (method === "POST") return create(viewer, body);
      return err(405, "Method not allowed", "validation");
    }
    if (parts.length === 1 && parts[0] === "subjects" && method === "GET") {
      return ok({
        items: SUBJECTS.map((s) => ({
          subject: s.value,
          label: s.label,
          canView: subjectGateOpen(viewer, s.value),
          canCreate: canCreate(viewer, s.value),
        })),
      });
    }
    if (parts.length === 1 && parts[0] === "generate" && method === "POST") return generate(viewer, body);
    if (parts.length > 2) return notFound();
    const loaded = load(viewer, parts[0]);
    if (!loaded) return notFound();
    const { app, perms } = loaded;
    const sub = parts[1];
    if (sub === undefined) {
      if (method === "GET") return ok({ item: item(viewer, app) });
      if (method === "PATCH") {
        if (!perms.canEdit) return err(403, "無權修改此應用", "forbidden");
        if (!isObj(body)) return err(400, "請求格式錯誤", "validation");
        const parsed = fields(body, true);
        if (typeof parsed === "string") return err(400, parsed, "validation");
        Object.assign(app, parsed, { updatedAt: now() });
        return ok({ item: item(viewer, app) });
      }
      if (method === "DELETE") {
        if (!perms.canDelete) return err(403, "無權刪除此應用", "forbidden");
        apps.delete(app.id);
        return ok({ id: app.id, deleted: true });
      }
    }
    if (sub === "share" && (method === "GET" || method === "PATCH")) {
      if (!perms.canShare) return err(403, "無權分享此應用", "forbidden");
      return sharing(viewer, app, body, method);
    }
    if (sub === "assignments" && (method === "GET" || method === "PUT")) {
      if (!perms.canAssign) return err(403, "僅管理員可指派應用", "forbidden");
      return assignments(app, body, method);
    }
    return notFound();
  }

  return {
    requests,
    modelCalls: () => models,
    async handle(userId, call) {
      requests.push({ userId, method: call.method, path: call.path });
      const found = userId ? usersById.get(userId) : undefined;
      if (!found) return err(401, "未登入", "unauthorized");
      // JSON round trip, so callers never share objects with the store.
      return JSON.parse(JSON.stringify(route(found.viewer, call))) as FakeResponse;
    },
  };
}

export interface FakeServerOptions {
  /**
   * Serve GET /api/auth/me (200 { role, username, displayName } for the cookie's
   * fixture user, 401 otherwise). Off by default: the path then answers 404
   * "Not found" like any other non-custom-tools path, so the stdio server lists
   * every tool. Either way the lookup is not recorded in api.requests.
   */
  authMe?: boolean;
  /**
   * Serve POST /api/mcp through this handler (a real createMcpHttpHandler), for
   * the token mode of the stdio server and the CLI. Not recorded in api.requests.
   */
  mcp?: McpHttpHandler;
}

/** The fake behind a local HTTP server (127.0.0.1, random port). */
export async function startFakeCustomToolsServer(
  api: FakeCustomToolsApi,
  options: FakeServerOptions = {},
): Promise<{ url: string; close(): Promise<void> }> {
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      void (async () => {
        const url = new URL(req.url ?? "/", "http://127.0.0.1");
        const cookie = /(?:^|;\s*)session=([^;]+)/.exec(req.headers.cookie ?? "");
        const sessionUser = cookie ? decodeURIComponent(cookie[1]) : null;
        // Answered here, outside api.handle, so api.requests keeps listing only
        // custom-tools calls (the suites assert "no request" on it).
        if (req.method === "GET" && url.pathname === "/api/auth/me") {
          const found = sessionUser ? usersById.get(sessionUser) : undefined;
          const me = !options.authMe
            ? notFound()
            : found
              ? ok({ role: found.viewer.role, username: found.name, displayName: found.name })
              : err(401, "未登錄", "unauthorized");
          res.writeHead(me.status, { "Content-Type": "application/json" });
          res.end(JSON.stringify(me.body));
          return;
        }
        if (options.mcp && req.method === "POST" && url.pathname === "/api/mcp") {
          const headers = new Headers();
          for (const [key, value] of Object.entries(req.headers)) {
            // Framing headers belong to this hop; the Request sets its own.
            if (key === "content-length" || key === "host" || key === "connection" || key === "transfer-encoding") continue;
            if (typeof value === "string") headers.set(key, value);
            else if (Array.isArray(value)) headers.set(key, value.join(", "));
          }
          const reply = await options.mcp.POST(
            new Request(`http://127.0.0.1${url.pathname}`, {
              method: "POST",
              headers,
              body: new Uint8Array(Buffer.concat(chunks)),
            }),
          );
          const out: Record<string, string> = {};
          reply.headers.forEach((value, key) => (out[key] = value));
          res.writeHead(reply.status, out);
          res.end(Buffer.from(await reply.arrayBuffer()));
          return;
        }
        const raw = Buffer.concat(chunks).toString("utf8");
        let body: unknown;
        try {
          body = raw ? JSON.parse(raw) : undefined;
        } catch {
          body = null;
        }
        const query = url.search ? Object.fromEntries(url.searchParams) : undefined;
        const result = await api.handle(sessionUser, {
          method: (req.method ?? "GET") as ApiCall["method"],
          path: url.pathname,
          ...(query ? { query } : {}),
          ...(body !== undefined ? { body } : {}),
        });
        res.writeHead(result.status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(result.body));
      })().catch((e) => {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: String(e), code: "internal" }));
      });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        // Keep-alive sockets from fetch would otherwise hold close() open.
        server.closeAllConnections();
      }),
  };
}

/** An HtmlAppsBackend that talks to the fake directly, as `userId`. */
export function fakeHtmlAppsBackend(api: FakeCustomToolsApi, userId: string): HtmlAppsBackend {
  return appsBackend(async (call) => {
    const r = await api.handle(userId, call);
    return unwrapApiResponse(Response.json(r.body, { status: r.status }));
  });
}
