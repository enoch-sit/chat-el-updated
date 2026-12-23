// Runs the log shim in node:vm with a fake window, a capturing parent,
// controllable timers and a structured-clone stand-in. No checks of its own.
import vm from "node:vm";
import { LOG_SHIM_JS } from "@/components/custom-tools/log/log-shim";

export interface LogPosted {
  type: string;
  requestId: string;
  action: string;
  payload: Record<string, unknown>;
}

type LogResult = { ok: true } | { ok: false; code: string };

export interface LogShimHarness {
  api: {
    isAvailable(): Promise<boolean>;
    log(event?: unknown, data?: unknown, level?: unknown): Promise<LogResult>;
    info(event?: unknown, data?: unknown): Promise<LogResult>;
    warn(event?: unknown, data?: unknown): Promise<LogResult>;
    error(event?: unknown, data?: unknown): Promise<LogResult>;
  };
  posted: LogPosted[];
  parent: object;
  /** Deliver a message event as if it came from `source`. */
  reply(source: object, data: unknown): void;
  advance(ms: number): void;
  flush(): Promise<void>;
}

/** Throws a DataCloneError-like error for values structured clone cannot copy. */
function cloneLike(value: unknown, seen = new Set<unknown>()): unknown {
  if (typeof value === "function" || typeof value === "symbol") {
    const e = new Error("could not be cloned");
    e.name = "DataCloneError";
    throw e;
  }
  if (value && typeof value === "object") {
    if (seen.has(value)) return value;
    seen.add(value);
    if (Array.isArray(value)) return value.map((v) => cloneLike(v, seen));
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(value)) out[k] = cloneLike((value as Record<string, unknown>)[k], seen);
    return out;
  }
  return value;
}

export function createLogShimHarness(opts: { inFrame?: boolean } = {}): LogShimHarness {
  const listeners: ((e: { source: unknown; data: unknown }) => void)[] = [];
  const posted: LogPosted[] = [];
  let now = 0;
  let nextTimer = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const parent = {
    postMessage(data: LogPosted) {
      posted.push(cloneLike(data) as LogPosted);
    },
  };
  const win: Record<string, unknown> = {
    addEventListener(type: string, fn: (e: { source: unknown; data: unknown }) => void) {
      if (type === "message") listeners.push(fn);
    },
  };
  win.window = win;
  win.parent = opts.inFrame === false ? win : parent;
  const context = vm.createContext({
    window: win,
    parent: win.parent,
    Promise,
    Object,
    Math,
    Number,
    String,
    setTimeout: (fn: () => void, ms: number) => {
      const id = nextTimer++;
      timers.set(id, { at: now + ms, fn });
      return id;
    },
    clearTimeout: (id: number) => timers.delete(id),
  });
  vm.runInContext(LOG_SHIM_JS, context);
  return {
    api: win.ChatElLog as LogShimHarness["api"],
    posted,
    parent,
    reply(source, data) {
      for (const l of listeners) l({ source, data });
    },
    advance(ms) {
      now += ms;
      for (const [id, t] of [...timers.entries()].sort((a, b) => a[1].at - b[1].at)) {
        if (t.at <= now) {
          timers.delete(id);
          t.fn();
        }
      }
    },
    async flush() {
      for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
    },
  };
}
