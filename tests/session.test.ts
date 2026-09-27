import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AUDIO_FRAME_SAMPLES,
  AUDIO_MAX_BUFFERED_BYTES,
  AUDIO_MAX_PENDING_SAMPLES,
  PendingAudio,
  PLAYGROUND_MAX_SPEAKERS,
  StreamSession,
} from "@/lib/session";

class FakeWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static instances: FakeWebSocket[] = [];

  binaryType = "blob";
  bufferedAmount = 0;
  readyState = FakeWebSocket.OPEN;
  onopen: (() => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((event: MessageEvent<string>) => void) | null = null;
  sent: (string | ArrayBufferLike)[] = [];

  constructor(
    readonly url: string,
    readonly protocols?: string | string[],
  ) {
    FakeWebSocket.instances.push(this);
  }

  send(payload: string | ArrayBufferLike) {
    this.sent.push(payload);
  }

  close() {
    this.readyState = 3;
  }

  receive(event: object) {
    this.onmessage?.({ data: JSON.stringify(event) } as MessageEvent<string>);
  }
}

const originalWebSocket = globalThis.WebSocket;

afterEach(() => {
  globalThis.WebSocket = originalWebSocket;
  FakeWebSocket.instances = [];
});

function createSession() {
  globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
  const session = new StreamSession("wss://example.test/session", "token", {
    onEvent: () => undefined,
    onClose: () => undefined,
    onError: () => undefined,
  });
  const socket = FakeWebSocket.instances[0]!;
  return { session, socket };
}

function accept(socket: FakeWebSocket) {
  socket.receive({ type: "session.accepted" });
}

function binaryMessages(socket: FakeWebSocket) {
  return socket.sent.filter(
    (message): message is ArrayBuffer => message instanceof ArrayBuffer,
  );
}

function samples(message: ArrayBuffer) {
  return new Int16Array(message);
}

// #148: a growing backlog is held as appended chunks, so a send never copies
// the audio already waiting.
describe("PendingAudio", () => {
  it("keeps appended chunks without copying the backlog", () => {
    const queue = new PendingAudio();
    const frame = new Int16Array(100_000);
    queue.append(frame);
    // A whole-buffer copy on append would have snapshotted the zero first.
    frame[50_000] = 12345;

    expect(queue.length).toBe(100_000);
    expect(queue.take(100_000)?.[50_000]).toBe(12345);
    expect(queue.length).toBe(0);
  });

  it("serves a near-full backlog without disturbing the audio behind it", () => {
    const queue = new PendingAudio();
    const backlog = Int16Array.from({ length: 150_000 }, (_, i) => i % 997);
    queue.append(backlog);
    for (let i = 0; i < 100; i++) queue.append(Int16Array.of(i));

    const taken = queue.take(150_000);
    expect(queue.length).toBe(100);
    expect(taken?.[0]).toBe(0);
    expect(taken?.[149_999]).toBe(backlog[149_999]);
    expect(queue.take(100)?.[99]).toBe(99);
  });
});

describe("StreamSession", () => {
  it("sets the playground speaker cap to eight", () => {
    expect(PLAYGROUND_MAX_SPEAKERS).toBe(8);
  });

  it("sends the capped session.create message", () => {
    const { session, socket } = createSession();

    session.sendCreate();

    expect(socket.sent).toHaveLength(1);
    expect(JSON.parse(socket.sent[0] as string)).toEqual({
      type: "session.create",
      protocol_version: "1.0",
      mode: "mt_asr",
      expected_num_speakers: 8,
    });
  });

  it("asks to record only with a retention from the token grant", () => {
    const { session, socket } = createSession();

    session.sendCreate(2592000);

    expect(JSON.parse(socket.sent[0] as string)).toEqual(
      expect.objectContaining({
        store_content: true,
        retention_seconds: 2592000,
      }),
    );
  });

  it("sends expected_num_speakers as a number instead of auto", () => {
    const { session, socket } = createSession();

    session.sendCreate();

    const message = JSON.parse(socket.sent[0] as string) as {
      expected_num_speakers: unknown;
    };
    expect(typeof message.expected_num_speakers).toBe("number");
    expect(message.expected_num_speakers).not.toBe("auto");
  });

  it("does not send short audio before or after session.accepted", () => {
    const { session, socket } = createSession();
    const frame = new Int16Array([1, 2]);

    session.sendAudio(frame);
    expect(socket.sent).toEqual([]);

    accept(socket);
    session.sendAudio(frame);
    expect(socket.sent).toEqual([JSON.stringify({ type: "stream.start" })]);
  });

  it("batches 43-sample audio frames", () => {
    const { session, socket } = createSession();
    accept(socket);

    for (let i = 0; i < 200; i++) session.sendAudio(new Int16Array(43));

    const messages = binaryMessages(socket);
    expect(messages).toHaveLength(1);
    expect(AUDIO_FRAME_SAMPLES).toBe(5120);
    expect(samples(messages[0]!)).toHaveLength(AUDIO_FRAME_SAMPLES);
    expect(
      (session as unknown as { audioBuffer: Int16Array }).audioBuffer,
    ).toHaveLength(3480);
  });

  it("reduces 16 kHz audio to three network messages", () => {
    const { session, socket } = createSession();
    accept(socket);

    for (let offset = 0; offset < 16000; offset += 43) {
      session.sendAudio(new Int16Array(Math.min(43, 16000 - offset)));
    }

    expect(binaryMessages(socket)).toHaveLength(3);
  });

  it("does not buffer or send audio before session.accepted", () => {
    const { session, socket } = createSession();

    session.sendAudio(new Int16Array(AUDIO_FRAME_SAMPLES));

    expect(binaryMessages(socket)).toEqual([]);
  });

  it("returns zero before acceptance and the accepted frame length afterwards", () => {
    const { session, socket } = createSession();
    const frame = new Int16Array([1, 2]);

    expect(session.sendAudio(frame)).toBe(0);
    expect(socket.sent).toEqual([]);
    accept(socket);

    expect(session.sendAudio(frame)).toBe(frame.length);
  });

  it("holds accepted audio while the socket is backpressured", () => {
    const { session, socket } = createSession();
    accept(socket);
    socket.bufferedAmount = AUDIO_MAX_BUFFERED_BYTES + 1;
    const frame = new Int16Array(AUDIO_FRAME_SAMPLES);

    expect(session.sendAudio(frame)).toBe(frame.length);
    expect(binaryMessages(socket)).toEqual([]);
    socket.bufferedAmount = 0;
    session.sendAudio(new Int16Array(1));

    expect(binaryMessages(socket)).toHaveLength(1);
    expect(samples(binaryMessages(socket)[0]!)).toHaveLength(
      AUDIO_FRAME_SAMPLES,
    );
  });

  it("bounds sustained socket backpressure by dropping whole new frames", () => {
    const { session, socket } = createSession();
    accept(socket);
    socket.bufferedAmount = AUDIO_MAX_BUFFERED_BYTES + 1;
    const frame = new Int16Array(AUDIO_FRAME_SAMPLES);

    while (
      (session as unknown as { audioBuffer: Int16Array }).audioBuffer.length +
        frame.length <=
      AUDIO_MAX_PENDING_SAMPLES
    )
      expect(session.sendAudio(frame)).toBe(frame.length);

    expect(session.sendAudio(frame)).toBe(0);
    expect(session.droppedAudioSamples).toBe(frame.length);
    expect(binaryMessages(socket)).toEqual([]);
  });

  it("disposes once and ignores later socket messages", () => {
    globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
    let events = 0;
    const session = new StreamSession("wss://example.test/session", "token", {
      onEvent: () => {
        events += 1;
      },
      onClose: () => undefined,
      onError: () => undefined,
    });
    const socket = FakeWebSocket.instances[0]!;

    session.dispose();
    session.dispose();
    socket.receive({ type: "error" });

    expect(socket.readyState).toBe(3);
    expect(events).toBe(0);
    expect(session.sendAudio(new Int16Array(1))).toBe(0);
  });

  it("flushes the tail before ending the stream", () => {
    const { session, socket } = createSession();
    accept(socket);
    session.sendAudio(new Int16Array(6000));

    session.finish();

    expect(
      socket.sent.map((message) =>
        message instanceof ArrayBuffer ? samples(message).length : message,
      ),
    ).toEqual([
      JSON.stringify({ type: "stream.start" }),
      AUDIO_FRAME_SAMPLES,
      880,
      JSON.stringify({ type: "stream.end" }),
    ]);
  });

  it("discards buffered audio when cancelling", () => {
    const { session, socket } = createSession();
    accept(socket);
    session.sendAudio(new Int16Array(1000));

    session.cancel();

    expect(binaryMessages(socket)).toEqual([]);
    expect(socket.sent).toContain(JSON.stringify({ type: "session.cancel" }));
  });

  it("preserves every sample in order across batches and the final flush", () => {
    const { session, socket } = createSession();
    accept(socket);
    const input = Int16Array.from({ length: 6000 }, (_, index) => index - 3000);

    for (let offset = 0; offset < input.length; offset += 43) {
      session.sendAudio(input.slice(offset, offset + 43));
    }
    session.finish();

    const output = Int16Array.from(
      binaryMessages(socket).flatMap((message) => Array.from(samples(message))),
    );
    expect(output).toEqual(input);
  });
});

describe("startup watchdog", () => {
  afterEach(() => vi.useRealTimers());

  it.each([0, 1])(
    "disposes a socket stalled in readyState %s",
    async (readyState) => {
      vi.useFakeTimers();
      globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
      const onTimeout = vi.fn();
      new StreamSession("wss://example.test/session", "token", {
        onEvent: vi.fn(),
        onClose: vi.fn(),
        onError: vi.fn(),
        onTimeout,
      });
      const socket = FakeWebSocket.instances[0]!;
      socket.readyState = readyState;
      await vi.advanceTimersByTimeAsync(14_999);
      expect(onTimeout).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(onTimeout).toHaveBeenCalledOnce();
      expect(socket.readyState).toBe(3);
      expect(socket.onmessage).toBeNull();
      expect(socket.onopen).toBeNull();
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it.each(["accept", "dispose", "close", "error", "terminal"])(
    "clears its timer on %s",
    (ending) => {
      vi.useFakeTimers();
      const { session, socket } = createSession();
      if (ending === "accept") accept(socket);
      if (ending === "dispose") session.dispose();
      if (ending === "close") socket.onclose?.({ code: 1006 } as CloseEvent);
      if (ending === "error") socket.onerror?.();
      if (ending === "terminal") socket.receive({ type: "error", code: 503 });
      expect(vi.getTimerCount()).toBe(0);
      session.dispose();
    },
  );
});

it.each(["1", "8", "0", "9", "2.5", "8x", ""])(
  "sends the bounded build-time speaker count (%s)",
  async (value) => {
    vi.stubEnv("NEXT_PUBLIC_PLAYGROUND_MAX_SPEAKERS", value);
    vi.resetModules();
    try {
      const { StreamSession: ConfiguredSession } = await import(
        "@/lib/session"
      );
      globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
      const session = new ConfiguredSession(
        "wss://example.test/session",
        "fixture",
        {
          onEvent: () => undefined,
          onClose: () => undefined,
          onError: () => undefined,
        },
      );
      session.sendCreate();
      const socket = FakeWebSocket.instances[0]!;
      expect(JSON.parse(socket.sent[0] as string).expected_num_speakers).toBe(
        /^[1-8]$/.test(value) ? Number(value) : 8,
      );
      session.dispose();
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  },
);
