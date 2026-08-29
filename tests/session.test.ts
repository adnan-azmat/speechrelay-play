import { afterEach, describe, expect, it } from "vitest";
import { PLAYGROUND_MAX_SPEAKERS, StreamSession } from "@/lib/session";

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

  it("sends audio only after session.accepted", () => {
    const { session, socket } = createSession();
    const frame = new Int16Array([1, 2]);

    session.sendAudio(frame);
    expect(socket.sent).toEqual([]);

    socket.receive({ type: "session.accepted" });
    session.sendAudio(frame);
    expect(socket.sent).toEqual([
      JSON.stringify({ type: "stream.start" }),
      frame.buffer,
    ]);
  });
});
