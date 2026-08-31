export type SessionEvent = Record<string, unknown> & { type: string };

// The playground caps sessions at two speakers; the API supports up to four,
// and "auto" was equivalent to four.
export const PLAYGROUND_MAX_SPEAKERS = 2;

type SessionHandlers = {
  onEvent: (event: SessionEvent) => void;
  onOpen?: () => void;
  onClose: (event: CloseEvent) => void;
  onError: () => void;
};

export class StreamSession {
  private socket: WebSocket;
  private accepted = false;

  constructor(
    url: string,
    token: string,
    private readonly handlers: SessionHandlers,
  ) {
    // Browser WebSocket APIs cannot set Authorization headers. This subprotocol
    // credential is verified worker-side by unit test, but has not been
    // exercised through the production Cloudflare tunnel.
    this.socket = new WebSocket(url, ["dicon.v1", `bearer.${token}`]);
    this.socket.binaryType = "arraybuffer";
    this.socket.onopen = () => this.handlers.onOpen?.();
    this.socket.onclose = (event) => this.handlers.onClose(event);
    this.socket.onerror = () => this.handlers.onError();
    this.socket.onmessage = (message) => this.handleMessage(message);
  }

  private handleMessage(message: MessageEvent<string>) {
    if (typeof message.data !== "string") return;
    try {
      const event = JSON.parse(message.data) as SessionEvent;
      if (event.type === "session.accepted") {
        this.accepted = true;
        this.sendJson({ type: "stream.start" });
      }
      this.handlers.onEvent(event);
    } catch {
      this.handlers.onError();
    }
  }

  sendCreate() {
    this.sendJson({
      type: "session.create",
      protocol_version: "1.0",
      mode: "mt_asr",
      expected_num_speakers: PLAYGROUND_MAX_SPEAKERS,
    });
  }

  sendAudio(frame: Int16Array) {
    if (this.accepted && this.socket.readyState === WebSocket.OPEN)
      this.socket.send(frame.buffer);
  }

  finish() {
    this.sendJson({ type: "stream.end" });
  }

  cancel() {
    this.sendJson({ type: "session.cancel" });
  }

  private sendJson(value: object) {
    if (this.socket.readyState === WebSocket.OPEN)
      this.socket.send(JSON.stringify(value));
  }
}
