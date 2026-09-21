import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hooks = vi.hoisted(() => ({
  cursor: 0,
  effects: [] as { callback: () => unknown; deps: unknown[] }[],
  refs: [] as { current: unknown }[],
  values: [] as unknown[],
}));
type SessionHandlers = {
  onClose: (event: CloseEvent) => void;
  onError: () => void;
  onEvent: (event: { type: string }) => void;
  onOpen?: () => void;
};
const sessions = vi.hoisted(
  () =>
    [] as { dispose: ReturnType<typeof vi.fn>; handlers: SessionHandlers }[],
);

vi.mock("react", () => ({
  memo: (component: unknown) => component,
  useEffect: (callback: () => unknown, deps: unknown[]) => {
    hooks.effects.push({ callback, deps });
  },
  useRef: (initialValue: unknown) => {
    const index = hooks.cursor++;
    return (hooks.refs[index] ??= { current: initialValue });
  },
  useState: (initialValue: unknown) => {
    const index = hooks.cursor++;
    if (!(index in hooks.values))
      hooks.values[index] =
        typeof initialValue === "function"
          ? (initialValue as () => unknown)()
          : initialValue;
    return [
      hooks.values[index],
      (nextValue: unknown) => {
        hooks.values[index] =
          typeof nextValue === "function"
            ? (nextValue as (current: unknown) => unknown)(hooks.values[index])
            : nextValue;
      },
    ];
  },
}));

vi.mock("@/lib/audio", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  PcmResampler: class {
    push() {
      return new Int16Array();
    }

    flush() {
      return new Int16Array();
    }
  },
}));
vi.mock("@/lib/config", () => ({
  config: {
    appOrigin: "https://dashboard.example.test",
    workerWsUrl: "wss://worker.example.test",
  },
  isConfigured: () => true,
}));
vi.mock("@/lib/fleet", () => ({
  fetchFleetStatus: async () => "ready",
  reportAttempt: async () => false,
}));
vi.mock("@/lib/session", () => ({
  StreamSession: class {
    dispose = vi.fn();

    constructor(_url: string, _token: string, handlers: SessionHandlers) {
      sessions.push({ dispose: this.dispose, handlers });
    }

    sendAudio() {
      return 0;
    }

    sendCreate() {}
    finish() {}
    cancel() {}
  },
}));

import Playground from "@/app/playground";
import { COPY_TRANSCRIPT_SO_FAR } from "@/lib/messages";

type Element = {
  props?: { children?: unknown; onClick?: () => Promise<void> };
};

function findButton(node: unknown, label: string): Element | undefined {
  if (!node || typeof node !== "object") return undefined;
  const element = node as Element;
  if (element.props?.children === label) return element;
  const children = element.props?.children;
  for (const child of Array.isArray(children) ? children : [children]) {
    const match = findButton(child, label);
    if (match) return match;
  }
  return undefined;
}

async function startSession() {
  hooks.cursor = 0;
  const startButton = findButton(Playground(), "Start microphone");
  expect(startButton?.props?.onClick).toBeTypeOf("function");
  await startButton?.props?.onClick?.();
}

beforeEach(() => {
  hooks.cursor = 0;
  hooks.effects = [];
  hooks.refs = [];
  hooks.values = [];
  sessions.length = 0;
  vi.stubGlobal("fetch", async () => ({
    ok: true,
    status: 200,
    json: async () => ({ token: "token", expires_at: "2099-01-01" }),
  }));
  vi.stubGlobal("navigator", {
    clipboard: { writeText: async () => undefined },
    mediaDevices: {
      getUserMedia: async () => ({
        getTracks: () => [{ stop: () => undefined }],
      }),
    },
  });
  vi.stubGlobal(
    "AudioContext",
    class {
      sampleRate = 16_000;
      destination = {};
      audioWorklet = { addModule: async () => undefined };
      createMediaStreamSource() {
        return { connect: () => undefined, disconnect: () => undefined };
      }
      close() {
        return Promise.resolve();
      }
    },
  );
  vi.stubGlobal(
    "AudioWorkletNode",
    class {
      port = { onmessage: null };
      connect() {}
      disconnect() {}
    },
  );
});

afterEach(() => vi.unstubAllGlobals());

describe("playground lifecycle", () => {
  it("disposes the session and isolates handlers during unmount", async () => {
    await startSession();
    const unmount = hooks.effects[0]!.callback() as () => void;
    const phase = hooks.values[0];

    unmount();
    sessions[0]!.handlers.onEvent({ type: "session.accepted" });

    expect(sessions[0]!.dispose).toHaveBeenCalledTimes(1);
    expect(hooks.values[0]).toBe(phase);
  });
});

// #187: a transcript lives only in this tab, so leaving the page destroys it.
// The guard is the browser's own leave prompt, and it must exist exactly while
// there is text that has not been copied or downloaded.
describe("the unsaved-transcript guard", () => {
  const listeners: string[] = [];

  /** Re-renders the page and runs its leave-guard effect, the last one. */
  function runLeaveGuard() {
    hooks.cursor = 0;
    hooks.effects = [];
    Playground();
    return hooks.effects.at(-1)!.callback() as (() => void) | undefined;
  }

  beforeEach(() => {
    listeners.length = 0;
    vi.stubGlobal("window", {
      addEventListener: (type: string) => listeners.push(type),
      removeEventListener: (type: string) => {
        listeners.splice(listeners.indexOf(type), 1);
      },
    });
  });

  it("is registered only while unsaved text exists", async () => {
    await startSession();
    const { handlers } = sessions[0]!;
    handlers.onEvent({ type: "session.accepted" });

    expect(runLeaveGuard()).toBeUndefined();
    expect(listeners).toEqual([]);

    handlers.onEvent({
      type: "transcript.final",
      speaker: "speaker_0",
      text: "alpha transcript words",
    } as unknown as { type: string });
    const cleanup = runLeaveGuard();
    expect(listeners).toEqual(["beforeunload"]);

    cleanup?.();
    expect(listeners).toEqual([]);
  });

  it("goes away once the transcript has been copied", async () => {
    await startSession();
    const { handlers } = sessions[0]!;
    handlers.onEvent({ type: "session.accepted" });
    handlers.onEvent({
      type: "transcript.final",
      speaker: "speaker_0",
      text: "alpha transcript words",
    } as unknown as { type: string });
    expect(runLeaveGuard()).toBeTypeOf("function");

    hooks.cursor = 0;
    const copy = findButton(Playground(), COPY_TRANSCRIPT_SO_FAR);
    await copy?.props?.onClick?.();

    expect(runLeaveGuard()).toBeUndefined();
  });
});
