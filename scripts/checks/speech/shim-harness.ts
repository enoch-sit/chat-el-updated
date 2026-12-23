// Runs the speech shim in node:vm with a fake window, a capturing parent and
// controllable timers. No checks of its own.
import vm from "node:vm";
import { SPEECH_SHIM_JS } from "@/components/custom-tools/speech/speech-shim";

export interface Posted {
  type: string;
  requestId: string;
  action: string;
  payload: Record<string, unknown>;
}

export interface ShimHarness {
  api: {
    isAvailable(): Promise<boolean>;
    speak(o?: unknown): Promise<unknown>;
    stop(): void;
    recognize(o?: unknown): Promise<unknown>;
    assess(o?: unknown): Promise<unknown>;
  };
  posted: Posted[];
  parent: object;
  /** Deliver a message event as if it came from `source`. */
  reply(source: object, data: unknown): void;
  /** Advance fake time by ms, firing due timers. */
  advance(ms: number): void;
  /** Let pending promise callbacks run. */
  flush(): Promise<void>;
}

export function createShimHarness(): ShimHarness {
  const listeners: ((e: { source: unknown; data: unknown }) => void)[] = [];
  const posted: Posted[] = [];
  let now = 0;
  let nextTimer = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const parent = {
    postMessage(data: Posted) {
      posted.push(JSON.parse(JSON.stringify(data)) as Posted);
    },
  };
  const win: Record<string, unknown> = {
    addEventListener(type: string, fn: (e: { source: unknown; data: unknown }) => void) {
      if (type === "message") listeners.push(fn);
    },
  };
  win.parent = parent;
  win.window = win;
  const context = vm.createContext({
    window: win,
    parent,
    Promise,
    Object,
    Math,
    Number,
    String,
    isFinite,
    setTimeout: (fn: () => void, ms: number) => {
      const id = nextTimer++;
      timers.set(id, { at: now + ms, fn });
      return id;
    },
    clearTimeout: (id: number) => timers.delete(id),
  });
  vm.runInContext(SPEECH_SHIM_JS, context);
  return {
    api: win.ChatElSpeech as ShimHarness["api"],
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
