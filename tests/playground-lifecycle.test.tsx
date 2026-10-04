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
  onTimeout?: () => void;
};
const sessions = vi.hoisted(
  () =>
    [] as {
      dispose: ReturnType<typeof vi.fn>;
      finish: ReturnType<typeof vi.fn>;
      handlers: SessionHandlers;
    }[],
);
const created = vi.hoisted(() => [] as (number | undefined)[]);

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
const accountCheck = vi.hoisted(() => vi.fn());
const attemptReport = vi.hoisted(() =>
  vi.fn(async (..._args: unknown[]) => false),
);

vi.mock("@/lib/account", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchAccount: accountCheck,
}));
vi.mock("@/lib/fleet", () => ({
  fetchFleetStatus: async () => "unknown",
  reportAttempt: attemptReport,
}));
vi.mock("@/lib/session", () => ({
  StreamSession: class {
    dispose = vi.fn();
    finish = vi.fn();
    wasAccepted = false;

    constructor(_url: string, _token: string, handlers: SessionHandlers) {
      sessions.push({
        dispose: this.dispose,
        finish: this.finish,
        handlers: {
          ...handlers,
          onEvent: (event) => {
            if (event.type === "session.accepted") this.wasAccepted = true;
            handlers.onEvent(event);
          },
        },
      });
    }

    sendAudio() {
      return 0;
    }

    sendCreate(retentionSeconds?: number) {
      created.push(retentionSeconds);
    }
    cancel() {}
  },
}));

import Playground from "@/app/playground";
import {
  COPY_TRANSCRIPT_SO_FAR,
  EXHAUSTED_DETAIL,
  INPUT_ENDED_BEFORE_START,
  INPUT_ENDED_DETAIL,
  INPUT_ENDED_TITLE,
} from "@/lib/messages";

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
  accountCheck.mockResolvedValue({
    status: "signed in",
    name: null,
    provider: null,
    remainingSeconds: null,
  });
  hooks.cursor = 0;
  hooks.effects = [];
  hooks.refs = [];
  hooks.values = [];
  sessions.length = 0;
  created.length = 0;
  attemptReport.mockClear();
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

afterEach(() => {
  (hooks.effects[0]?.callback() as (() => void) | undefined)?.();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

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

  it("asks to record with the retention the token grant carries", async () => {
    vi.stubGlobal("fetch", async () => ({
      ok: true,
      status: 201,
      json: async () => ({
        token: "token",
        expires_at: "2099-01-01",
        store_content: true,
        retention_seconds: 604800,
      }),
    }));
    await startSession();
    sessions[0]!.handlers.onOpen?.();

    expect(created).toEqual([604800]);
  });

  it("does not ask to record when the grant has no retention", async () => {
    await startSession();
    sessions[0]!.handlers.onOpen?.();

    expect(created).toEqual([undefined]);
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

  // #290: an export acknowledges the text it exported, not the session.
  describe("after an early export", () => {
    const say = (speaker: string, text: string) =>
      sessions[0]!.handlers.onEvent({
        type: "transcript.final",
        speaker,
        text,
      } as unknown as { type: string });
    const copy = () => {
      hooks.cursor = 0;
      return findButton(
        Playground(),
        COPY_TRANSCRIPT_SO_FAR,
      )?.props?.onClick?.();
    };

    beforeEach(async () => {
      await startSession();
      sessions[0]!.handlers.onEvent({ type: "session.accepted" });
      say("speaker_0", "first words");
    });

    it("comes back when later words arrive, and goes with the next export", async () => {
      await copy();
      expect(runLeaveGuard()).toBeUndefined();

      say("speaker_1", "later uncopied words");
      expect(runLeaveGuard()).toBeTypeOf("function");

      await copy();
      expect(runLeaveGuard()).toBeUndefined();
    });

    it("comes back when the export's completeness changes", async () => {
      await copy();
      sessions[0]!.handlers.onEvent({ type: "session.completed" });

      expect(runLeaveGuard()).toBeTypeOf("function");
    });

    it("stays when a copy fails", async () => {
      vi.stubGlobal("navigator", {
        ...navigator,
        clipboard: { writeText: async () => Promise.reject(new Error("no")) },
      });
      await copy();

      expect(runLeaveGuard()).toBeTypeOf("function");
    });

    it("lets a slow copy acknowledge only the text it captured", async () => {
      let done!: () => void;
      vi.stubGlobal("navigator", {
        ...navigator,
        clipboard: {
          writeText: () =>
            new Promise<void>((resolve) => {
              done = resolve;
            }),
        },
      });
      const pending = copy();
      say("speaker_1", "words during the copy");
      done();
      await pending;

      expect(runLeaveGuard()).toBeTypeOf("function");
    });

    it("ignores a copy that finishes after the transcript was cleared", async () => {
      let done!: () => void;
      vi.stubGlobal("navigator", {
        ...navigator,
        clipboard: {
          writeText: () =>
            new Promise<void>((resolve) => {
              done = resolve;
            }),
        },
      });
      const pending = copy();
      hooks.cursor = 0;
      findButton(
        Playground(),
        "Stop without final transcript",
      )?.props?.onClick?.();
      hooks.cursor = 0;
      findButton(
        Playground(),
        "Clear transcript and start over",
      )?.props?.onClick?.();
      await startSession();
      sessions[1]!.handlers.onEvent({ type: "session.accepted" });
      sessions[1]!.handlers.onEvent({
        type: "transcript.final",
        speaker: "speaker_0",
        text: "first words",
      } as unknown as { type: string });
      done();
      await pending;

      expect(runLeaveGuard()).toBeTypeOf("function");
      hooks.cursor = 0;
      expect(JSON.stringify(Playground())).not.toContain("Transcript copied.");
    });
  });
});

describe("startup cancellation", () => {
  function click(label: string) {
    hooks.cursor = 0;
    const button = findButton(Playground(), label);
    expect(button).toBeDefined();
    return button?.props?.onClick?.();
  }

  async function untilPhase(phase: string) {
    for (let i = 0; i < 100 && hooks.values[0] !== phase; i++)
      await Promise.resolve();
    expect(hooks.values[0]).toBe(phase);
  }

  it("stops a permission result arriving after cancel and allows a fresh gesture", async () => {
    vi.useFakeTimers();
    let grant!: (stream: MediaStream) => void;
    const track = {
      readyState: "live",
      stop() {
        this.readyState = "ended";
      },
    };
    const getUserMedia = vi.fn(
      () =>
        new Promise<MediaStream>((resolve) => {
          grant = resolve;
        }),
    );
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
    const first = click("Start microphone");
    await untilPhase("requesting mic");
    await click("Cancel start");
    expect(hooks.values[0]).toBe("idle");
    grant({ getTracks: () => [track] } as unknown as MediaStream);
    await first;
    expect(track.readyState).toBe("ended");
    expect(sessions).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
    const second = click("Start microphone");
    await untilPhase("requesting mic");
    grant({ getTracks: () => [track] } as unknown as MediaStream);
    await second;
    expect(sessions).toHaveLength(1);
  });

  it.each(["timeout", "unmount"])(
    "stops permission granted after %s",
    async (ending) => {
      vi.useFakeTimers();
      let grant!: (stream: MediaStream) => void;
      const stop = vi.fn();
      vi.stubGlobal("navigator", {
        mediaDevices: {
          getUserMedia: () =>
            new Promise<MediaStream>((resolve) => {
              grant = resolve;
            }),
        },
      });
      const first = click("Start microphone");
      await untilPhase("requesting mic");
      if (ending === "timeout") await vi.advanceTimersByTimeAsync(10_000);
      else (hooks.effects[0]!.callback() as () => void)();
      grant({ getTracks: () => [{ stop }] } as unknown as MediaStream);
      await first;
      expect(stop).toHaveBeenCalledOnce();
      expect(sessions).toHaveLength(0);
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it("reports a timed-out account body as unknown before microphone capture", async () => {
    vi.useFakeTimers();
    const actual =
      await vi.importActual<typeof import("@/lib/account")>("@/lib/account");
    accountCheck.mockImplementationOnce(actual.fetchAccount);
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      json: () => new Promise(() => {}),
    }));
    vi.stubGlobal("fetch", fetchImpl);
    const microphone = vi.spyOn(navigator.mediaDevices, "getUserMedia");
    const first = click("Start microphone");
    await vi.advanceTimersByTimeAsync(10_000);
    await first;
    expect(hooks.values[1]).toBe(
      "We could not check whether you are signed in. Try again.",
    );
    expect(microphone).not.toHaveBeenCalled();
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("hides Start once the account's allowance is spent (#226)", async () => {
    const render = async (remainingSeconds: number) => {
      accountCheck.mockResolvedValue({
        status: "signed in",
        name: null,
        provider: null,
        remainingSeconds,
      });
      hooks.cursor = 0;
      hooks.effects = [];
      hooks.values = [];
      Playground();
      for (const effect of hooks.effects) effect.callback();
      await Promise.resolve();
      await Promise.resolve();
      hooks.cursor = 0;
      return JSON.stringify(Playground(), (_key, value) =>
        typeof value === "function" ? undefined : value,
      );
    };
    const spent = await render(0);
    expect(spent).not.toContain("Start microphone");
    expect(spent).toContain(EXHAUSTED_DETAIL);
    expect(spent).not.toContain("Sign in");
    const nearlySpent = await render(59);
    expect(nearlySpent).toContain("Start microphone");
    expect(nearlySpent).not.toContain(EXHAUSTED_DETAIL);
  });

  it("does not request a microphone or token for an unknown account", async () => {
    accountCheck.mockResolvedValue({ status: "unknown" });
    const microphone = vi.spyOn(navigator.mediaDevices, "getUserMedia");
    const token = vi.spyOn(globalThis, "fetch");
    await click("Start microphone");
    expect(hooks.values[0]).toBe("error");
    expect(hooks.values[1]).toBe(
      "We could not check whether you are signed in. Try again.",
    );
    expect(microphone).not.toHaveBeenCalled();
    expect(token).not.toHaveBeenCalled();
  });

  it("bounds preflight hangs and ignores late completion", async () => {
    vi.useFakeTimers();
    let resolve!: (value: object) => void;
    accountCheck.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const microphone = vi.spyOn(navigator.mediaDevices, "getUserMedia");
    const first = click("Start microphone");
    await vi.advanceTimersByTimeAsync(10_000);
    await first;
    expect(hooks.values[0]).toBe("error");
    resolve({ status: "signed in" });
    await Promise.resolve();
    expect(microphone).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(["cancel", "timeout", "unmount"])(
    "cleans a pending worklet on %s",
    async (ending) => {
      vi.useFakeTimers();
      let finish!: () => void;
      const close = vi.fn(async () => undefined);
      const stop = vi.fn();
      const revoke = vi.spyOn(URL, "revokeObjectURL");
      vi.stubGlobal("navigator", {
        mediaDevices: {
          getUserMedia: async () => ({ getTracks: () => [{ stop }] }),
        },
      });
      vi.stubGlobal(
        "AudioContext",
        class {
          audioWorklet = {
            addModule: () =>
              new Promise<void>((resolve) => {
                finish = resolve;
              }),
          };
          close = close;
        },
      );
      const first = click("Start microphone");
      for (let i = 0; i < 100 && !finish; i++) await Promise.resolve();
      expect(finish).toBeTypeOf("function");
      if (ending === "cancel") await click("Cancel start");
      if (ending === "timeout") await vi.advanceTimersByTimeAsync(10_000);
      if (ending === "unmount") (hooks.effects[0]!.callback() as () => void)();
      await first;
      expect(stop).toHaveBeenCalledOnce();
      expect(close).toHaveBeenCalledOnce();
      expect(revoke).toHaveBeenCalledOnce();
      expect(vi.getTimerCount()).toBe(0);
      finish();
      await Promise.resolve();
      expect(sessions).toHaveLength(0);
      revoke.mockRestore();
    },
  );

  it("reports a capacity refusal after capture cleanup, and aborts reporting on unmount", async () => {
    await startSession();
    sessions[0]!.handlers.onEvent({ type: "error", code: 503 } as unknown as {
      type: string;
    });
    expect(sessions[0]!.dispose).toHaveBeenCalledOnce();
    expect(attemptReport).toHaveBeenCalledOnce();
    const signal = attemptReport.mock.calls[0]![3] as AbortSignal;
    expect(signal.aborted).toBe(false);
    (hooks.effects[0]!.callback() as () => void)();
    expect(signal.aborted).toBe(true);
  });

  it("bounds token body reads, stops capture and prevents double-click grants", async () => {
    vi.useFakeTimers();
    const stop = vi.fn();
    vi.stubGlobal("navigator", {
      mediaDevices: {
        getUserMedia: async () => ({ getTracks: () => [{ stop }] }),
      },
    });
    const token = vi.fn(async () => ({
      ok: true,
      json: () => new Promise(() => {}),
    }));
    vi.stubGlobal("fetch", token);
    const first = click("Start microphone");
    await click("Start microphone");
    await untilPhase("connecting");
    expect(token).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(10_000);
    await first;
    expect(hooks.values[0]).toBe("error");
    expect(hooks.values[1]).toBe(
      "We could not finish starting the session. Check your connection and try again.",
    );
    expect(stop).toHaveBeenCalledOnce();
    expect(sessions).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});

// #284: Finish ends the stream only from the worklet's flush acknowledgement.
// If that never comes, the timeout must release the microphone too, not only
// the socket, and nothing arriving late may change what the page then says.
describe("the finish timeout", () => {
  it("releases capture when the flush is never acknowledged", async () => {
    vi.useFakeTimers();
    const stop = vi.fn();
    const close = vi.fn(async () => undefined);
    const port = {
      onmessage: null as ((event: { data: unknown }) => void) | null,
      postMessage: vi.fn(),
    };
    vi.stubGlobal("navigator", {
      mediaDevices: {
        getUserMedia: async () => ({ getTracks: () => [{ stop }] }),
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
        close = close;
      },
    );
    vi.stubGlobal(
      "AudioWorkletNode",
      class {
        port = port;
        connect() {}
        disconnect() {}
      },
    );
    await startSession();
    const { handlers, dispose } = sessions[0]!;
    handlers.onEvent({ type: "session.accepted" });
    handlers.onEvent({
      type: "transcript.final",
      speaker: "speaker_0",
      text: "kept words",
    } as unknown as { type: string });
    const onmessage = port.onmessage!;
    hooks.cursor = 0;
    await findButton(Playground(), "Finish session")?.props?.onClick?.();
    expect(port.postMessage).toHaveBeenCalledWith({ flush: true });
    expect(stop).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(30_000);

    expect(hooks.values[0]).toBe("unconfirmed");
    expect(dispose).toHaveBeenCalled();
    expect(stop).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
    expect(port.onmessage).toBeNull();
    expect(vi.getTimerCount()).toBe(0);

    // A late acknowledgement, word, completion or close changes nothing.
    onmessage({ data: { flushed: true } });
    handlers.onEvent({
      type: "transcript.final",
      speaker: "speaker_1",
      text: "late words",
    } as unknown as { type: string });
    handlers.onEvent({ type: "session.completed" });
    handlers.onClose({ code: 1006 } as CloseEvent);
    expect(hooks.values[0]).toBe("unconfirmed");
    hooks.cursor = 0;
    const page = JSON.stringify(Playground(), (_key, value) =>
      typeof value === "function" ? undefined : value,
    );
    expect(page).toContain('"words":["kept","words"]');
    expect(page).not.toContain('"late"');
  });
});

// #306: an acquired input that ends (unplugged, permission revoked, taken by
// another app) never comes back, unlike a muted one that only goes quiet.
describe("an input that ends", () => {
  type Track = { stop: ReturnType<typeof vi.fn>; onended: (() => void) | null };
  let track: Track;
  let close: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    track = { stop: vi.fn(), onended: null };
    close = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", {
      mediaDevices: {
        getUserMedia: async () => ({ getTracks: () => [track] }),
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
        close = close;
      },
    );
  });

  function render() {
    hooks.cursor = 0;
    return JSON.stringify(Playground(), (_key, value) =>
      typeof value === "function" ? undefined : value,
    );
  }

  /** The result card's own button ("Try again"), which a label search cannot
      reach because the card is not rendered by this harness. */
  function cardAction(
    node: unknown = ((hooks.cursor = 0), Playground()),
  ): (() => void) | undefined {
    if (!node || typeof node !== "object") return undefined;
    const props = (node as { props?: Record<string, unknown> }).props;
    if (typeof props?.action === "function" && "title" in props)
      return props.action as () => void;
    const children = props?.children;
    for (const child of Array.isArray(children) ? children : [children]) {
      const action = cardAction(child);
      if (action) return action;
    }
    return undefined;
  }

  it("ends a session that has not started, and waits for a fresh press", async () => {
    vi.useFakeTimers();
    const token = vi.spyOn(globalThis, "fetch");
    await startSession();
    const { handlers, dispose } = sessions[0]!;
    track.onended!();

    expect(hooks.values[0]).toBe("error");
    expect(render()).toContain(INPUT_ENDED_BEFORE_START.detail);
    expect(dispose).toHaveBeenCalled();
    expect(track.stop).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
    handlers.onEvent({ type: "session.accepted" });
    expect(hooks.values[0]).toBe("error");

    cardAction()!();
    await vi.advanceTimersByTimeAsync(0);
    expect(hooks.values[0]).toBe("idle");
    expect(sessions).toHaveLength(1);
    expect(token).toHaveBeenCalledOnce();
  });

  it("finishes a running session with the words it has", async () => {
    await startSession();
    const { handlers, finish } = sessions[0]!;
    handlers.onEvent({ type: "session.accepted" });
    handlers.onEvent({
      type: "transcript.final",
      speaker: "speaker_0",
      text: "kept words",
    } as unknown as { type: string });
    track.onended!();

    expect(hooks.values[0]).toBe("finishing");
    expect(finish).toHaveBeenCalledOnce();
    expect(track.stop).toHaveBeenCalledOnce();
    expect(track.onended).toBeNull();

    handlers.onEvent({
      type: "session.completed",
      reason: "end_of_stream",
    } as { type: string });
    const page = render();
    expect(hooks.values[0]).toBe("done");
    expect(page).toContain(INPUT_ENDED_TITLE);
    expect(page).toContain(INPUT_ENDED_DETAIL);
    expect(page).not.toContain("Session complete");
    expect(page).toContain('"words":["kept","words"]');
  });

  it("changes nothing while Finish is already under way", async () => {
    await startSession();
    const { handlers, finish } = sessions[0]!;
    handlers.onEvent({ type: "session.accepted" });
    const ended = track.onended!;
    hooks.cursor = 0;
    await findButton(Playground(), "Finish session")?.props?.onClick?.();
    ended();
    handlers.onEvent({
      type: "session.completed",
      reason: "end_of_stream",
    } as { type: string });

    expect(finish).toHaveBeenCalledOnce();
    expect(render()).not.toContain(INPUT_ENDED_TITLE);
  });

  it("ignores a handler from an earlier capture", async () => {
    await startSession();
    sessions[0]!.handlers.onEvent({ type: "session.accepted" });
    const stale = track.onended!;
    hooks.cursor = 0;
    await findButton(
      Playground(),
      "Stop without final transcript",
    )?.props?.onClick?.();
    cardAction()!();
    await startSession();
    sessions[1]!.handlers.onEvent({ type: "session.accepted" });
    stale();

    expect(hooks.values[0]).toBe("streaming");
    expect(sessions[1]!.finish).not.toHaveBeenCalled();
  });
});
