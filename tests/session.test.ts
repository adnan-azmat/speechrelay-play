import { afterEach, describe, expect, it } from "vitest";
import {
  AUDIO_FRAME_SAMPLES,
  PLAYGROUND_MAX_SPEAKERS,
  StreamSession,
} from "@/lib/session";

class FakeWebSocket {
  static readonly OPEN = 1;
  static instances: FakeWebSocket[] = [];

  binaryType = "blob";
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

describe("StreamSession", () => {
  it("sets the playground speaker cap to two", () => {
    expect(PLAYGROUND_MAX_SPEAKERS).toBe(2);
  });

  it("sends the capped session.create message", () => {
    const { session, socket } = createSession();

    session.sendCreate();

    expect(socket.sent).toHaveLength(1);
    expect(JSON.parse(socket.sent[0] as string)).toEqual({
      type: "session.create",
      protocol_version: "1.0",
      mode: "mt_asr",
      expected_num_speakers: 2,
    });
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
