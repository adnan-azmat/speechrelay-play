export type SessionEvent = Record<string, unknown> & { type: string };

// The playground caps sessions at two speakers; the API supports up to four,
// and "auto" was equivalent to four.
export const PLAYGROUND_MAX_SPEAKERS = 2;

const AUDIO_SAMPLE_RATE = 16_000;
const AUDIO_FRAME_DURATION_MS = 320;
export const AUDIO_FRAME_SAMPLES =
  (AUDIO_SAMPLE_RATE * AUDIO_FRAME_DURATION_MS) / 1_000;

type SessionHandlers = {
  onEvent: (event: SessionEvent) => void;
  onOpen?: () => void;
  onClose: (event: CloseEvent) => void;
  onError: () => void;
};

export class StreamSession {
  private socket: WebSocket;
  private accepted = false;
  private audioBuffer = new Int16Array();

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
    if (!(this.accepted && this.socket.readyState === WebSocket.OPEN)) return;

    const buffered = new Int16Array(this.audioBuffer.length + frame.length);
    buffered.set(this.audioBuffer);
    buffered.set(frame, this.audioBuffer.length);
    this.audioBuffer = buffered;

    while (this.audioBuffer.length >= AUDIO_FRAME_SAMPLES) {
      this.sendBufferedAudio(AUDIO_FRAME_SAMPLES);
    }
  }

  finish() {
    if (
      this.accepted &&
      this.socket.readyState === WebSocket.OPEN &&
      this.audioBuffer.length > 0
    ) {
      this.sendBufferedAudio(this.audioBuffer.length);
    }
    this.sendJson({ type: "stream.end" });
  }

  cancel() {
    this.audioBuffer = new Int16Array();
    this.sendJson({ type: "session.cancel" });
  }

  private sendBufferedAudio(length: number) {
    const batch = new Int16Array(length);
    batch.set(this.audioBuffer.subarray(0, length));
    this.socket.send(batch.buffer);
    this.audioBuffer = this.audioBuffer.slice(length);
  }

  private sendJson(value: object) {
    if (this.socket.readyState === WebSocket.OPEN)
      this.socket.send(JSON.stringify(value));
  }
}
