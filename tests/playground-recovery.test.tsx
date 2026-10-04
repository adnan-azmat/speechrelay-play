import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AUDIO_PROCESSING_FAILURE,
  CONNECTION_FAILED,
  DRAINED_NEXT_STEP,
  ENDED_EARLY_DETAIL,
  ENDED_EARLY_TITLE,
  EXPORT_ENDED_EARLY,
  EXPORT_SO_FAR,
  EXPORT_UNCONFIRMED,
  FLEET_DOWN_TITLE,
  FLEET_DOWN_DETAIL,
  FLEET_DOWN_COUNTED,
  CLEAR_AND_START_OVER,
  COPY_TRANSCRIPT,
  COPY_TRANSCRIPT_SO_FAR,
  NO_SPEECH_DETAIL,
  NO_SPEECH_TITLE,
  OPEN_DASHBOARD,
  VIEW_IN_HISTORY,
  OPEN_WORD_NOTE,
  OVERLAP_LABEL,
  PHASE_STATUS,
  REFUSED_RETRY_STOPPED,
  RESULT_COPY_UNAVAILABLE,
  SESSION_LENGTH_LABEL,
  SESSION_STATE_LISTENING,
  SPEAKER_STATUS_LABEL,
  STOPPED_DETAIL,
  STOPPED_TITLE,
  TRANSCRIPT_GAP,
  TRANSCRIPT_NOTE_PREFIX,
  TRANSCRIPT_NOT_SAVED,
  TRANSCRIPT_UNCONFIRMED,
  microphoneFailure,
  quotaWarningMessage,
} from "@/lib/messages";
import { serializeTranscript } from "@/app/playground";
import {
  applyPartial,
  emptyTranscript,
  visibleConversation,
} from "@/lib/transcript";

const hooks = vi.hoisted(() => ({
  cursor: 0,
  refs: [] as { current: unknown }[],
  values: [] as unknown[],
}));
type SessionHandlers = {
  onError: () => void;
  onClose: (event: { code: number }) => void;
  onEvent: (event: unknown) => void;
};
const sessions = vi.hoisted(() => [] as { handlers: SessionHandlers }[]);
const fleet = vi.hoisted(() => ({ state: "ready" }));
const attemptReport = vi.hoisted(() => vi.fn(async () => false));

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
  PcmResampler: class {
    push() {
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
  fetchFleetStatus: async () => fleet.state,
  reportAttempt: attemptReport,
}));
vi.mock("@/lib/session", () => ({
  StreamSession: class {
    droppedAudioSamples = 0;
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

    dispose() {}
    sendAudio() {
      return 0;
    }
    sendCreate() {}
    finish() {}
    cancel() {}
  },
}));

import Playground from "@/app/playground";

type Element = {
  type?: unknown;
  props?: {
    children?: unknown;
    href?: string;
    // React hands a click handler its event object, so the harness models a
    // handler that receives one; a handler whose first parameter is meaningful
    // would otherwise read that event as an argument.
    onClick?: (event?: unknown) => unknown;
    [key: string]: unknown;
  };
};

function text(node: unknown): string {
  if (typeof node === "string") return node;
  if (!node || typeof node !== "object") return "";
  const element = node as Element;
  if (typeof element.type === "function")
    return text((element.type as (props: unknown) => unknown)(element.props));
  const children = element.props?.children;
  return (Array.isArray(children) ? children : [children]).map(text).join("");
}

function find(
  node: unknown,
  predicate: (element: Element) => boolean,
): Element | undefined {
  if (!node || typeof node !== "object") return undefined;
  const element = node as Element;
  if (predicate(element)) return element;
  if (typeof element.type === "function") {
    const match = find(
      (element.type as (props: unknown) => unknown)(element.props),
      predicate,
    );
    if (match) return match;
  }
  const children = element.props?.children;
  for (const child of Array.isArray(children) ? children : [children]) {
    const match = find(child, predicate);
    if (match) return match;
  }
  return undefined;
}

function render() {
  hooks.cursor = 0;
  return Playground();
}

function button(label: string) {
  return find(render(), (element) => element.props?.children === label);
}

async function startSession() {
  const start = button("Start microphone");
  expect(start?.props?.onClick).toBeTypeOf("function");
  await start?.props?.onClick?.();
  return sessions.at(-1)?.handlers;
}

// A zero-delay timer runs after every pending microtask, so this does not
// depend on how many awaits a handler happens to contain.
async function settle() {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

beforeEach(() => {
  hooks.cursor = 0;
  hooks.refs = [];
  hooks.values = [];
  sessions.length = 0;
  fleet.state = "ready";
  attemptReport.mockReset().mockResolvedValue(false);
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

afterEach(() => vi.unstubAllGlobals());

describe("playground recovery", () => {
  it("keeps a completed session transcript visible", async () => {
    const handlers = await startSession();
    expect(handlers).toBeDefined();
    if (!handlers) return;
    handlers.onEvent({
      type: "speaker.update",
      speaker: "speaker_0",
      status: "admitted",
    });
    handlers.onEvent({
      type: "transcript.final",
      speaker: "speaker_0",
      text: "final words",
    });
    handlers.onEvent({ type: "session.completed" });

    expect(text(render())).toContain("final words");
  });

  // #189: once a session has ended the visitor has a transcript and no next
  // step, and the dashboard link is the hand-off. Nothing claims a saved
  // session history while storage is off (#107).
  it("hands a finished session to the dashboard and never promises history", async () => {
    const handlers = await startSession();
    handlers?.onEvent({ type: "session.accepted" });
    handlers?.onEvent({
      type: "transcript.final",
      speaker: "speaker_0",
      text: "earned words",
    });
    const streaming = render();
    expect(
      find(
        streaming,
        (element) =>
          element.props?.href === "https://dashboard.example.test/dashboard",
      ),
    ).toBeUndefined();

    handlers?.onEvent({ type: "session.completed" });
    const done = render();
    const handoff = find(
      done,
      (element) =>
        element.props?.href === "https://dashboard.example.test/dashboard",
    );
    expect(handoff).toBeDefined();
    expect(text(handoff)).toContain(OPEN_DASHBOARD);
    expect(text(done)).toContain(TRANSCRIPT_NOT_SAVED);
    expect(text(done)).not.toMatch(/view sessions/i);
  });

  // #189 after the storage release: a recorded session links to the history
  // page itself, with no session id in the cross-site URL.
  it("offers session history after a recorded session", async () => {
    vi.stubGlobal("fetch", async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        token: "token",
        expires_at: "2099-01-01",
        store_content: true,
        retention_seconds: 2592000,
      }),
    }));
    const handlers = await startSession();
    handlers?.onEvent({ type: "session.accepted", session_id: "s-123" });
    handlers?.onEvent({
      type: "transcript.final",
      speaker: "speaker_0",
      text: "saved words",
    });
    handlers?.onEvent({ type: "session.completed" });
    const history = find(
      render(),
      (element) =>
        element.props?.href ===
        "https://dashboard.example.test/dashboard/sessions",
    );
    expect(text(history)).toBe(VIEW_IN_HISTORY);
  });

  // #147: the phase and speaker-status names are the code's vocabulary; a
  // visitor must read sentences instead, in every state of a normal session.
  it("shows plain words, never internal state names, through a session", async () => {
    const internal =
      /requesting mic|\bidle\b|\bstreaming\b|\bfinishing\b|partial|\bworker\b|\bcandidate\b|\badmitted\b|\bsuppressed\b/i;
    expect(text(render())).not.toMatch(internal);
    const handlers = await startSession();
    handlers?.onEvent({ type: "session.accepted" });
    handlers?.onEvent({
      type: "speaker.update",
      speaker: "speaker_0",
      status: "admitted",
    });
    handlers?.onEvent({
      type: "speaker.update",
      speaker: "speaker_1",
      status: "suppressed",
    });
    handlers?.onEvent({
      type: "transcript.partial",
      speaker: "speaker_0",
      revision: 2,
      stable_prefix_words: 3,
      appended: ["words"],
      open_word: "",
    });
    const streaming = text(render());

    expect(streaming).not.toMatch(internal);
    expect(streaming).toContain(PHASE_STATUS.streaming);
    expect(streaming).toContain(SPEAKER_STATUS_LABEL.suppressed);
    expect(streaming).toContain(TRANSCRIPT_GAP);
    await button("Finish session")?.props?.onClick?.({});
    expect(text(render())).toContain(PHASE_STATUS.finishing);
  });

  // #174: pressing Start used to say "Connecting to SpeechRelay" while the
  // page was still checking sign-in and fleet availability. The checks get
  // their own wording, and "connecting" waits for the token request.
  it("says what it is checking before it says it is connecting", async () => {
    const start = button("Start microphone");
    expect(start?.props?.onClick).toBeTypeOf("function");
    const pending = start?.props?.onClick?.();
    const checking = render();

    expect(text(checking)).toContain(PHASE_STATUS.checking);
    expect(text(checking)).not.toContain(PHASE_STATUS.connecting);
    expect(
      find(
        checking,
        (element) => element.props?.children === "Start microphone",
      )?.props?.disabled,
    ).toBe(true);

    await pending;
    const connecting = render();
    expect(text(connecting)).toContain(PHASE_STATUS.connecting);
    expect(text(connecting)).not.toContain(PHASE_STATUS.checking);
  });

  // #176: the text can still grow while the session runs, so the export
  // actions say "so far" during it and keep their plain names once it ends.
  it("labels the exports as so far until the session ends", async () => {
    const handlers = await startSession();
    handlers?.onEvent({ type: "session.accepted" });
    handlers?.onEvent({
      type: "transcript.final",
      speaker: "speaker_0",
      text: "earned words",
    });
    const streaming = render();
    expect(
      find(
        streaming,
        (element) => element.props?.children === COPY_TRANSCRIPT_SO_FAR,
      ),
    ).toBeDefined();
    expect(
      find(streaming, (element) => element.props?.children === COPY_TRANSCRIPT),
    ).toBeUndefined();

    handlers?.onEvent({ type: "session.completed" });
    const done = render();
    expect(
      find(done, (element) => element.props?.children === COPY_TRANSCRIPT),
    ).toBeDefined();
    expect(
      find(
        done,
        (element) => element.props?.children === COPY_TRANSCRIPT_SO_FAR,
      ),
    ).toBeUndefined();
  });

  // #176: a completed session that heard nothing says so and points at the
  // microphone; it must not read like a failure or like a final transcript.
  it("names a completed session that transcribed no speech", async () => {
    const handlers = await startSession();
    handlers?.onEvent({ type: "session.accepted" });
    handlers?.onEvent({ type: "session.completed" });
    const screen = text(render());

    expect(screen).toContain(NO_SPEECH_TITLE);
    expect(screen).toContain(NO_SPEECH_DETAIL);
    expect(screen).not.toContain("Final transcript received.");
  });

  it("keeps the ordinary completed wording once words arrived", async () => {
    const handlers = await startSession();
    handlers?.onEvent({ type: "session.accepted" });
    handlers?.onEvent({
      type: "transcript.final",
      speaker: "speaker_0",
      text: "earned words",
    });
    handlers?.onEvent({ type: "session.completed" });
    const screen = text(render());

    expect(screen).toContain("Final transcript received.");
    expect(screen).not.toContain(NO_SPEECH_TITLE);
  });

  // #247: frames in the order the worker sends them. Only the drain may be
  // titled as ended early; the visitor's own endings keep their wording.
  describe("how a session ends", () => {
    async function streamWords() {
      const handlers = await startSession();
      handlers?.onEvent({ type: "session.accepted" });
      handlers?.onEvent({
        type: "transcript.final",
        speaker: "speaker_0",
        text: "earned words",
      });
      return handlers;
    }

    it("completes normally when the visitor finishes", async () => {
      const handlers = await streamWords();
      await button("Finish session")?.props?.onClick?.();
      handlers?.onEvent({
        type: "session.completed",
        reason: "end_of_stream",
      });
      const screen = text(render());

      expect(screen).toContain("Session complete");
      expect(screen).toContain("Final transcript received.");
      expect(screen).not.toContain(ENDED_EARLY_TITLE);
    });

    it("keeps the stopped wording when the visitor stops", async () => {
      await streamWords();
      await button("Stop without final transcript")?.props?.onClick?.();
      const screen = text(render());

      expect(screen).toContain(STOPPED_TITLE);
      expect(screen).toContain(STOPPED_DETAIL);
      expect(screen).not.toContain(ENDED_EARLY_TITLE);
    });

    // #297: the copied or downloaded file is read by people who never saw the
    // page, so it carries the same answer to "is this all of it?" as the
    // screen, in a SpeechRelay note ahead of the speech.
    describe("what an export says about its completeness", () => {
      async function copied(label: string) {
        let clip = "";
        vi.stubGlobal("navigator", {
          ...navigator,
          clipboard: {
            writeText: async (value: string) => {
              clip = value;
            },
          },
        });
        await button(label)?.props?.onClick?.();
        return clip;
      }
      const speech = "Speaker 1\nearned words";
      const note = (detail: string) =>
        `${TRANSCRIPT_NOTE_PREFIX} ${detail}\n\n${speech}`;

      it("adds nothing to a confirmed transcript", async () => {
        const handlers = await streamWords();
        await button("Finish session")?.props?.onClick?.();
        handlers?.onEvent({
          type: "session.completed",
          reason: "end_of_stream",
        });

        expect(text(render())).toContain("Session complete");
        expect(await copied(COPY_TRANSCRIPT)).toBe(speech);
      });

      it("says a running session's export is the transcript so far", async () => {
        await streamWords();

        expect(await copied(COPY_TRANSCRIPT_SO_FAR)).toBe(note(EXPORT_SO_FAR));
      });

      it("says a session ended early may stop mid-sentence", async () => {
        const handlers = await streamWords();
        handlers?.onEvent({ type: "session.completed", reason: "cancelled" });

        expect(await copied(COPY_TRANSCRIPT)).toBe(note(EXPORT_ENDED_EARLY));
      });

      it.each([
        ["the visitor stops", STOPPED_TITLE],
        ["the connection drops", "Unable to continue"],
      ])("marks it unconfirmed when %s", async (ending, heading) => {
        const handlers = await streamWords();
        if (ending === "the visitor stops")
          await button("Stop without final transcript")?.props?.onClick?.();
        else handlers?.onClose({ code: 1006 });
        // A completion arriving after the page has ended must not turn an
        // unconfirmed transcript into a complete one.
        handlers?.onEvent({ type: "session.completed" });
        const screen = text(render());

        expect(screen).toContain(heading);
        expect(screen).not.toContain("Session complete");
        expect(screen).toContain(TRANSCRIPT_UNCONFIRMED);
        expect(await copied(COPY_TRANSCRIPT)).toBe(note(EXPORT_UNCONFIRMED));
      });
    });

    it("warns at the drain notice and says a drained session ended early", async () => {
      const handlers = await streamWords();
      handlers?.onEvent({ type: "drain.notice" });
      const warned = render();
      const status = find(
        warned,
        (element) => element.props?.id === "playground-status",
      );
      expect(text(status)).toBe(PHASE_STATUS.draining);
      expect(String(status?.props?.className)).not.toContain("srOnly");

      handlers?.onEvent({ type: "session.completed", reason: "cancelled" });
      handlers?.onClose({ code: 1001 });
      const screen = text(render());

      expect(screen).toContain(ENDED_EARLY_TITLE);
      expect(screen).toContain(ENDED_EARLY_DETAIL);
      expect(screen).toContain(DRAINED_NEXT_STEP);
      expect(screen).not.toContain("Session complete");
      expect(screen).not.toContain("Final transcript received.");
      expect(screen).toContain("earned words");
    });
  });

  // #188: while a session runs, the page shows what state it is in and for
  // how long; the duration freezes into the result summary on Finish.
  it("shows the listening state and elapsed time while streaming", async () => {
    const handlers = await startSession();
    handlers?.onEvent({ type: "session.accepted" });
    const screen = render();

    expect(text(screen)).toContain(SESSION_STATE_LISTENING);
    expect(
      find(screen, (element) => element.props?.children === "00:00"),
    ).toBeDefined();
  });

  it("freezes the session length into the result summary on Finish", async () => {
    const handlers = await startSession();
    handlers?.onEvent({ type: "session.accepted" });
    await button("Finish session")?.props?.onClick?.({});
    handlers?.onEvent({ type: "session.completed" });
    const screen = text(render());

    expect(screen).toContain(`${SESSION_LENGTH_LABEL} 00:00`);
  });

  // #164: a worklet failure happens after the microphone was granted, so it
  // must not send the visitor to check their permissions.
  it.each([
    [
      "a denied microphone",
      "getUserMedia",
      microphoneFailure(new DOMException("", "NotAllowedError")),
    ],
    ["a failed audio worklet", "addModule", AUDIO_PROCESSING_FAILURE],
  ] as const)("names %s as its own failure", async (_, failing, expected) => {
    const failed = async () => {
      throw new DOMException("", "NotAllowedError");
    };
    if (failing === "getUserMedia")
      vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: failed } });
    else
      vi.stubGlobal(
        "AudioContext",
        class {
          audioWorklet = { addModule: failed };
          close() {
            return Promise.resolve();
          }
        },
      );
    await startSession();
    const screen = text(render());

    expect(screen).toContain(expected.title);
    expect(screen).toContain(expected.detail);
  });

  it.each(["close", "error"])(
    "distinguishes pre-acceptance %s from probe failure",
    async (ending) => {
      const handlers = await startSession();
      if (ending === "close") handlers?.onClose({ code: 1006 });
      else handlers?.onError();
      expect(text(render())).toContain(CONNECTION_FAILED.title);
      expect(text(render())).toContain(CONNECTION_FAILED.detail);
      expect(text(render())).not.toContain(FLEET_DOWN_TITLE);
      expect(attemptReport).toHaveBeenCalledOnce();
      expect(button("Try again")).toBeDefined();
    },
  );

  it.each(["close", "error"])(
    "keeps accepted-session %s distinct with output",
    async (ending) => {
      const handlers = await startSession();
      handlers?.onEvent({ type: "session.accepted" });
      handlers?.onEvent({
        type: "transcript.final",
        speaker: "speaker_0",
        text: "retained words",
      });
      if (ending === "close") handlers?.onClose({ code: 1006 });
      else handlers?.onError();
      const screen = text(render());
      expect(screen).toContain("Connection lost.");
      expect(screen).toContain("retained words");
      expect(screen).not.toContain(CONNECTION_FAILED.title);
      expect(screen).not.toContain(FLEET_DOWN_TITLE);
      expect(attemptReport).not.toHaveBeenCalled();
      expect(button("Copy transcript")).toBeDefined();
    },
  );

  it.each([false, true])(
    "renders recovery before an attempt report confirms %s",
    async (counted) => {
      fleet.state = "down";
      let finish!: (value: boolean) => void;
      attemptReport.mockImplementation(
        () =>
          new Promise<boolean>((resolve) => {
            finish = resolve;
          }),
      );
      const starting = button("Start microphone")?.props?.onClick?.();
      for (let i = 0; i < 100 && !finish; i++) await Promise.resolve();
      expect(finish).toBeTypeOf("function");
      expect(text(render())).toContain(FLEET_DOWN_TITLE);
      expect(text(render())).toContain(FLEET_DOWN_DETAIL);
      expect(text(render())).not.toContain(FLEET_DOWN_COUNTED);
      expect(button("Try again")).toBeDefined();
      finish(counted);
      await starting;
      expect(text(render()).includes(FLEET_DOWN_COUNTED)).toBe(counted);
    },
  );

  it("keeps an interrupted session transcript visible", async () => {
    const handlers = await startSession();
    expect(handlers).toBeDefined();
    if (!handlers) return;
    handlers.onEvent({ type: "session.accepted" });
    handlers.onEvent({
      type: "speaker.update",
      speaker: "speaker_0",
      status: "admitted",
    });
    handlers.onEvent({
      type: "transcript.final",
      speaker: "speaker_0",
      text: "partial words",
    });
    handlers.onClose({ code: 1006 });

    expect(text(render())).toContain("partial words");
  });

  // #146: every way a session can end after producing text keeps Copy and
  // Download, and the action that clears the text says so.
  it.each([
    ["a lost connection", { close: 1006 }],
    ["a fleet roll", { drain: true, close: 1001 }],
    ["an at-capacity refusal", { error: "overload" }],
    ["an out-of-credit refusal", { error: 402 }],
    ["a completed session", { completed: true }],
  ] as const)("names the clearing action after %s", async (_, ending) => {
    const handlers = await startSession();
    handlers?.onEvent({ type: "session.accepted" });
    handlers?.onEvent({
      type: "transcript.final",
      speaker: "speaker_0",
      text: "earned words",
    });
    if ("drain" in ending) handlers?.onEvent({ type: "drain.notice" });
    if ("error" in ending)
      handlers?.onEvent({ type: "error", code: ending.error });
    if ("completed" in ending) handlers?.onEvent({ type: "session.completed" });
    if ("close" in ending) handlers?.onClose({ code: ending.close });
    await settle();
    const screen = render();

    expect(text(screen)).toContain("earned words");
    for (const label of ["Copy transcript", "Download transcript"])
      expect(button(label)).toBeDefined();
    expect(
      find(screen, (element) => element.props?.children === "Try again"),
    ).toBeUndefined();

    await button(CLEAR_AND_START_OVER)?.props?.onClick?.({});
    expect(text(render())).not.toContain("earned words");
    expect(hooks.values[0]).toBe("idle");
  });

  // #161 and #119: the copy result is announced, and streaming words never sit
  // inside a live region, where they would be read out one by one.
  it("announces a failed copy and keeps transcript words out of live regions", async () => {
    const handlers = await startSession();
    handlers?.onEvent({ type: "session.accepted" });
    handlers?.onEvent({
      type: "transcript.partial",
      speaker: "speaker_0",
      revision: 1,
      stable_prefix_words: 0,
      appended: ["streamed"],
      open_word: "wor",
    });
    await button(COPY_TRANSCRIPT_SO_FAR)?.props?.onClick?.({});
    const screen = render();
    const live = (element: Element) =>
      ["status", "alert", "log"].includes(String(element.props?.role)) ||
      element.props?.["aria-live"] !== undefined;
    const regions: string[] = [];
    find(screen, (element) => {
      if (live(element)) regions.push(text(element));
      return false;
    });

    expect(text(screen)).toContain("streamed");
    expect(regions).toContain(RESULT_COPY_UNAVAILABLE);
    expect(regions.join(" ")).not.toMatch(/streamed|wor/);
  });

  it("never offers sign-in for an exhausted allowance", async () => {
    vi.stubGlobal("fetch", async () => ({
      ok: false,
      status: 403,
      json: async () => ({ error: { code: "playground_lifetime_exhausted" } }),
    }));
    await startSession();
    const screen = render();

    expect(text(screen)).toContain(
      "You have used all of your free playground time",
    );
    expect(
      find(
        screen,
        (element) => element.props?.href === "https://dashboard.example.test",
      ),
    ).toBeUndefined();
    expect(
      find(screen, (element) => element.props?.children === "Try again"),
    ).toBeUndefined();
  });

  it("offers sign-in, with a return to the playground, for a 401", async () => {
    vi.stubGlobal("fetch", async () => ({
      ok: false,
      status: 401,
      json: async () => ({}),
    }));
    await startSession();

    expect(
      find(
        render(),
        (element) =>
          element.props?.href === "https://dashboard.example.test/playground",
      ),
    ).toBeDefined();
  });

  it("shows grant-limit copy without retry for a throttled allowance", async () => {
    vi.stubGlobal("fetch", async () => ({
      ok: false,
      status: 429,
      json: async () => ({}),
    }));
    await startSession();
    const screen = render();

    expect(text(screen)).toContain("You have used today's playground sessions");
    expect(
      find(screen, (element) => element.props?.children === "Try again"),
    ).toBeUndefined();
  });

  it("bounds the retry budget", async () => {
    vi.stubGlobal("fetch", async () => ({
      ok: false,
      status: 503,
      json: async () => ({}),
    }));
    await startSession();
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await button("Try again")?.props?.onClick?.();
      await settle();
    }
    const screen = render();

    expect(
      find(screen, (element) => element.props?.children === "Try again"),
    ).toBeUndefined();
    expect(text(screen)).toContain(
      "Automatic retrying has stopped so your remaining free playground time is not spent. Reload the page to start over.",
    );
  });

  it("clears the retry budget when the user explicitly starts over", async () => {
    // React passes its event object as the handler's first argument, so a
    // terminal screen's action button must not be a function whose first
    // parameter means "keep the spent attempts".
    vi.stubGlobal("fetch", async () => ({
      ok: true,
      status: 201,
      json: async () => ({ token: "token", expires_at: "2099-01-01" }),
    }));
    const handlers = await startSession();
    handlers?.onEvent({ type: "error", code: "overload" });
    await settle();

    await button("Try again")?.props?.onClick?.({});
    await settle();

    vi.stubGlobal("fetch", async () => ({
      ok: false,
      status: 503,
      json: async () => ({}),
    }));
    await button("Start microphone")?.props?.onClick?.();
    await settle();
    expect(
      find(render(), (element) => element.props?.children === "Try again"),
    ).toBeDefined();
    await button("Try again")?.props?.onClick?.();
    await settle();
    expect(
      find(render(), (element) => element.props?.children === "Try again"),
    ).toBeDefined();
  });

  // #154: every press refused at capacity spends a token, so pressing again
  // must stop being offered; a stopped fleet is bounded the same way.
  it.each(["at capacity", "fleet down"])(
    "stops offering to try again after repeated %s refusals",
    async (refusal) => {
      // With the fleet down, "Try again" re-probes and refuses by itself; at
      // capacity it returns to idle and the visitor presses Start again.
      const refuseAtCapacity = async () =>
        (await startSession())?.onEvent({ type: "error", code: "overload" });
      if (refusal === "fleet down") {
        fleet.state = "down";
        await startSession();
      } else {
        await refuseAtCapacity();
      }
      await settle();
      for (let attempt = 1; attempt < 3; attempt += 1) {
        await button("Try again")?.props?.onClick?.({});
        await settle();
        if (refusal === "at capacity") await refuseAtCapacity();
        await settle();
      }
      const screen = render();

      expect(
        find(screen, (element) => element.props?.children === "Try again"),
      ).toBeUndefined();
      expect(text(screen)).toContain(REFUSED_RETRY_STOPPED);
    },
  );

  it("renders remaining quota grace rather than its threshold", async () => {
    const handlers = await startSession();
    expect(handlers).toBeDefined();
    if (!handlers) return;
    handlers.onEvent({
      type: "speaker.update",
      speaker: "speaker_0",
      status: "admitted",
    });
    handlers.onEvent({
      type: "transcript.final",
      speaker: "speaker_0",
      text: "words",
    });
    handlers.onEvent({
      type: "quota.warning",
      quota_audio_seconds: 300,
      consumed_audio_seconds: 300,
      grace_audio_seconds: 375,
    });

    expect(text(render())).toContain(quotaWarningMessage(75));
    expect(text(render())).not.toContain(quotaWarningMessage(375));
  });

  // #161 and #165: a copied or downloaded transcript follows the conversation
  // in order and marks the in-flight word and notes the way the screen does.
  it("serialises turns in order with the in-flight word and a missed-words note", () => {
    const events = [
      ["speaker_0", 1, 0, ["hello", "there"], ""],
      ["speaker_1", 1, 0, ["second"], ""],
      ["speaker_0", 2, 2, ["again"], "friend"],
      ["speaker_1", 2, 5, ["lost"], ""],
    ] as const;
    // Seconds apart, so these are ordinary turns rather than overlap.
    const state = events.reduce(
      (current, [speaker, revision, stable, appended, open], index) =>
        applyPartial(current, {
          speaker,
          revision,
          stable_prefix_words: stable,
          appended: [...appended],
          open_word: open,
          audio_end_s: index * 3,
        }),
      emptyTranscript(),
    );

    expect(serializeTranscript(state, "", "confirmed")).toBe(
      "Speaker 1\nhello there\n\n" +
        `Speaker 2\nsecond\n${TRANSCRIPT_NOTE_PREFIX} ${TRANSCRIPT_GAP}\n\n` +
        `Speaker 1\nagain friend ${OPEN_WORD_NOTE}`,
    );
  });

  // #295: a returning speaker's unfinished word exports after the reply that
  // came before it, and the committed word takes the same place.
  it("serialises a returning speaker's unfinished word where it was spoken", () => {
    const step = (
      state: ReturnType<typeof emptyTranscript>,
      speaker: string,
      revision: number,
      stable: number,
      appended: string[],
      open: string,
      at: number,
    ) =>
      applyPartial(state, {
        speaker,
        revision,
        stable_prefix_words: stable,
        appended,
        open_word: open,
        audio_end_s: at,
      });
    let state = step(emptyTranscript(), "speaker_0", 1, 0, ["Earlier"], "", 1);
    state = step(state, "speaker_1", 1, 0, ["Later"], "", 5);
    state = step(state, "speaker_0", 2, 1, [], "Return", 9);
    expect(serializeTranscript(state, "", "confirmed")).toBe(
      `Speaker 1\nEarlier\n\nSpeaker 2\nLater\n\nSpeaker 1\nReturn ${OPEN_WORD_NOTE}`,
    );
    state = step(state, "speaker_0", 3, 1, ["Returning"], "", 10);
    expect(serializeTranscript(state, "", "confirmed")).toBe(
      "Speaker 1\nEarlier\n\nSpeaker 2\nLater\n\nSpeaker 1\nReturning",
    );
  });

  // #252: people talking at once export as one headed stretch, each speaker's
  // words together in the order the screen shows the lanes.
  it("serialises a stretch of overlap as labelled lanes", () => {
    const events = [
      ["speaker_0", 1, 0, ["one"]],
      ["speaker_1", 1, 0, ["two"]],
      ["speaker_0", 2, 1, ["three"]],
    ] as const;
    const state = events.reduce(
      (current, [speaker, revision, stable, appended], index) =>
        applyPartial(current, {
          speaker,
          revision,
          stable_prefix_words: stable,
          appended: [...appended],
          open_word: "",
          audio_end_s: index * 0.64,
        }),
      emptyTranscript(),
    );

    expect(serializeTranscript(state, "", "confirmed")).toBe(
      `${OVERLAP_LABEL}:\nSpeaker 1\none three\nSpeaker 2\ntwo`,
    );
  });

  it("serialises unattributed words under their own heading", () => {
    const state = applyPartial(emptyTranscript(), {
      speaker: "unknown",
      revision: 1,
      stable_prefix_words: 0,
      appended: ["overlapping", "words"],
      open_word: "",
      audio_end_s: 0,
    });

    expect(serializeTranscript(state, "", "confirmed")).toBe(
      "Unknown speaker\noverlapping words",
    );
  });

  // #142: the view shows only a bounded tail, but copy and download must still
  // carry every word.
  it("serialises every word after the view has trimmed older ones", () => {
    const words = Array.from({ length: 2000 }, (_, index) => `w${index}`);
    const state = words.reduce(
      (current, word, index) =>
        applyPartial(current, {
          speaker: "speaker_0",
          revision: index + 1,
          stable_prefix_words: index,
          appended: [word],
          open_word: "",
          audio_end_s: 0,
        }),
      emptyTranscript(),
    );

    const text = serializeTranscript(state, "", "confirmed");
    expect(text).toContain("w0 ");
    expect(text.endsWith("w1999")).toBe(true);
    expect(visibleConversation(state).blocks[0]?.items[0]?.words[0]).not.toBe(
      "w0",
    );
  });
});
