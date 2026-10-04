import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hooks = vi.hoisted(() => ({
  cursor: 0,
  refs: [] as { current: unknown }[],
  values: [] as unknown[],
}));
type SessionHandlers = {
  onError: () => void;
  onEvent: (event: unknown) => void;
};

const sessions = vi.hoisted(() => [] as { handlers: SessionHandlers }[]);

vi.mock("react", () => ({
  memo: (component: unknown) => component,
  useEffect: () => undefined,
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
  toPcm16: () => new Int16Array(),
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
vi.mock("@/lib/account", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchAccount: async () => ({
    status: "signed in",
    name: null,
    provider: null,
    remainingSeconds: null,
  }),
}));
vi.mock("@/lib/fleet", () => ({
  fetchFleetStatus: async () => "ready",
  reportAttempt: async () => false,
}));
vi.mock("@/lib/session", () => ({
  StreamSession: class {
    wasAccepted = false;
    constructor(_url: string, _token: string, handlers: SessionHandlers) {
      sessions.push({
        handlers: {
          ...handlers,
          onEvent: (event) => {
            if ((event as { type: string }).type === "session.accepted")
              this.wasAccepted = true;
            handlers.onEvent(event);
          },
        },
      });
    }

    sendAudio() {}
    sendCreate() {}
    finish() {}
    cancel() {}
    dispose() {}
  },
}));

import Playground, { serializeTranscript } from "@/app/playground";
import { applyFinal, emptyTranscript } from "@/lib/transcript";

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

/** Re-renders the page and presses the named button. */
function press(label: string) {
  hooks.cursor = 0;
  const button = findButton(Playground(), label);
  expect(button?.props?.onClick).toBeTypeOf("function");
  return button!.props!.onClick!();
}

async function startSession() {
  hooks.cursor = 0;
  const startButton = findButton(Playground(), "Start microphone");
  expect(startButton?.props?.onClick).toBeTypeOf("function");
  await startButton?.props?.onClick?.();
  return sessions[0]!.handlers;
}

function screen() {
  return { phase: hooks.values[0], message: hooks.values[1] };
}

beforeEach(() => {
  hooks.cursor = 0;
  hooks.refs = [];
  hooks.values = [];
  sessions.length = 0;
  vi.stubGlobal("fetch", async () => ({
    ok: true,
    status: 200,
    json: async () => ({ token: "token", expires_at: "2099-01-01" }),
  }));
  vi.stubGlobal("navigator", {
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
    },
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("playground terminal session state", () => {
  it("keeps the completed outcome when a later socket error fires", async () => {
    const handlers = await startSession();
    // #176 tells a completed session with no words apart from one that
    // transcribed something; this test is about the completed outcome, so it
    // gives the session a word to keep the ordinary wording.
    handlers.onEvent({
      type: "transcript.final",
      speaker: "speaker_0",
      text: "words",
    });

    handlers.onEvent({ type: "session.completed" });
    handlers.onError();

    expect(screen()).toEqual({
      phase: "done",
      message: "Final transcript received.",
    });
  });

  it("keeps a specific refusal outcome when a later socket error fires", async () => {
    const handlers = await startSession();

    handlers.onEvent({ type: "error", code: 402 });
    handlers.onError();

    expect(screen()).toEqual({
      phase: "error",
      message: "This account is out of credit.",
    });
  });

  // #201: a worker that accepts stream.end and then says nothing left the page
  // on "Finishing the session" forever, with Finish disabled and no way out.
  it("stops waiting when the final transcript never arrives", async () => {
    vi.useFakeTimers();
    const handlers = await startSession();
    handlers.onEvent({ type: "session.accepted" });

    await press("Finish session");
    expect(screen().phase).toBe("finishing");

    await vi.advanceTimersByTimeAsync(30_000);

    expect(screen().phase).toBe("unconfirmed");
  });

  it("keeps waiting until the bound, and stops waiting once completed", async () => {
    vi.useFakeTimers();
    const handlers = await startSession();
    handlers.onEvent({ type: "session.accepted" });
    await press("Finish session");

    await vi.advanceTimersByTimeAsync(20_000);
    expect(screen().phase).toBe("finishing");

    handlers.onEvent({
      type: "transcript.final",
      speaker: "speaker_0",
      text: "words",
    });
    handlers.onEvent({ type: "session.completed" });
    await vi.advanceTimersByTimeAsync(60_000);

    expect(screen()).toEqual({
      phase: "done",
      message: "Final transcript received.",
    });
  });

  it("shows a lost connection after acceptance and before any terminal state", async () => {
    const handlers = await startSession();

    handlers.onEvent({ type: "session.accepted" });
    handlers.onError();

    expect(screen()).toEqual({
      phase: "error",
      message:
        "Connection lost. Your session cannot be resumed; please start another.",
    });
  });
});

it.each([4, 7])(
  "renders slot %i in the legend and export text",
  async (slot) => {
    const handlers = await startSession();
    const final = { speaker: `speaker_${slot}`, text: "retained words" };
    handlers.onEvent({ type: "transcript.final", ...final });
    hooks.cursor = 0;
    const page = Playground();
    const legends: unknown[] = [];
    function visit(node: unknown): void {
      if (!node || typeof node !== "object") return;
      const element = node as {
        type?: unknown;
        props?: { children?: unknown; "data-speaker"?: number };
      };
      if (element.type === "li" && element.props?.["data-speaker"] === slot)
        legends.push(node);
      const children = element.props?.children;
      for (const child of Array.isArray(children) ? children : [children]) {
        if (Array.isArray(child)) child.forEach(visit);
        else visit(child);
      }
    }
    visit(page);
    expect(legends).toHaveLength(1);
    expect(
      serializeTranscript(
        applyFinal(emptyTranscript(), final),
        "",
        "confirmed",
      ),
    ).toBe(`Speaker ${slot + 1}\nretained words`);
  },
);
