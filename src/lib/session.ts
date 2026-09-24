export type SessionEvent = Record<string, unknown> & { type: string };

// The playground caps sessions at two speakers; the API supports up to four,
// and "auto" was equivalent to four.
export const PLAYGROUND_MAX_SPEAKERS = 2;

const AUDIO_SAMPLE_RATE = 16_000;
const AUDIO_FRAME_DURATION_MS = 320;
export const AUDIO_FRAME_SAMPLES =
  (AUDIO_SAMPLE_RATE * AUDIO_FRAME_DURATION_MS) / 1_000;
// One frame is 320 ms. Four frames of socket-level backlog is the point at
// which we stop handing the socket more audio.
export const AUDIO_MAX_BUFFERED_BYTES = AUDIO_FRAME_SAMPLES * 2 * 4;
// Ten seconds of client-side hold. Past this the connection is not keeping up
// and holding more only makes the transcript arrive later still.
export const AUDIO_MAX_PENDING_SAMPLES = 16_000 * 10;

type SessionHandlers = {
  onEvent: (event: SessionEvent) => void;
  onOpen?: () => void;
  onClose: (event: CloseEvent) => void;
  onError: () => void;
  onTimeout?: () => void;
};

/**
 * Audio waiting for the socket, held as the chunks it arrived in. Appending a
 * chunk never touches the ones already held, so a growing backlog costs the
 * appended audio rather than a copy of everything pending (#148). Chunks are
 * the resampler's own output, which is freshly allocated per push and never
 * reused, so holding the reference is safe.
 */
export class PendingAudio {
  private chunks: Int16Array[] = [];
  private head = 0;
  private total = 0;

  get length(): number {
    return this.total;
  }

  append(frame: Int16Array): void {
    if (frame.length === 0) return;
    this.chunks.push(frame);
    this.total += frame.length;
  }

  /** Removes and returns exactly `count` samples, or undefined if short. */
  take(count: number): Int16Array | undefined {
    if (count > this.total) return undefined;
    const out = new Int16Array(count);
    let written = 0;
    while (written < count) {
      const chunk = this.chunks[0]!;
      const take = Math.min(chunk.length - this.head, count - written);
      out.set(chunk.subarray(this.head, this.head + take), written);
      written += take;
      this.head += take;
      if (this.head === chunk.length) {
        this.chunks.shift();
        this.head = 0;
      }
    }
    this.total -= count;
    return out;
  }

  clear(): void {
    this.chunks = [];
    this.head = 0;
    this.total = 0;
  }
}

export class StreamSession {
  private socket: WebSocket;
  private accepted = false;

  /** Whether the worker ever answered `session.accepted`. A close before that
      means the worker was never reached, which is a different thing to tell a
      visitor than a connection that dropped mid-session (#200). */
  get wasAccepted(): boolean {
    return this.accepted;
  }
  private readonly audioBuffer = new PendingAudio();
  private droppedSamples = 0;
  private disposed = false;
  private startupTimer: ReturnType<typeof setTimeout> | undefined;

  private clearStartupTimer() {
    clearTimeout(this.startupTimer);
    this.startupTimer = undefined;
  }

  constructor(
    url: string,
    token: string,
    private readonly handlers: SessionHandlers,
  ) {
    // Browser WebSocket APIs cannot set Authorization headers. This subprotocol
    // credential is verified worker-side by unit test, but has not been
    // exercised through the production Cloudflare tunnel.
    this.socket = new WebSocket(url, ["dicon.v1", `bearer.${token}`]);
    this.startupTimer = setTimeout(() => {
      this.dispose();
      this.handlers.onTimeout?.();
    }, 15_000);
    this.socket.binaryType = "arraybuffer";
    this.socket.onopen = () => {
      if (!this.disposed) this.handlers.onOpen?.();
    };
    this.socket.onclose = (event) => {
      this.clearStartupTimer();
      if (!this.disposed) this.handlers.onClose(event);
    };
    this.socket.onerror = () => {
      this.clearStartupTimer();
      if (!this.disposed) this.handlers.onError();
    };
    this.socket.onmessage = (message) => this.handleMessage(message);
  }

  private handleMessage(message: MessageEvent<string>) {
    if (this.disposed) return;
    if (typeof message.data !== "string") return;
    try {
      const event = JSON.parse(message.data) as SessionEvent;
      if (event.type === "session.accepted") {
        this.clearStartupTimer();
        this.accepted = true;
        this.sendJson({ type: "stream.start" });
      }
      if (event.type === "session.completed" || event.type === "error")
        this.clearStartupTimer();
      this.handlers.onEvent(event);
    } catch {
      this.clearStartupTimer();
      this.handlers.onError();
    }
  }

  // retentionSeconds is present only when the token grant says this account
  // records sessions; the worker still refuses unless the key allows it.
  sendCreate(retentionSeconds?: number) {
    if (this.disposed) return;
    this.sendJson({
      type: "session.create",
      protocol_version: "1.0",
      mode: "mt_asr",
      expected_num_speakers: PLAYGROUND_MAX_SPEAKERS,
      ...(retentionSeconds
        ? { store_content: true, retention_seconds: retentionSeconds }
        : {}),
    });
  }

  sendAudio(frame: Int16Array): number {
    if (
      this.disposed ||
      !(this.accepted && this.socket.readyState === WebSocket.OPEN)
    )
      return 0;
    if (this.audioBuffer.length + frame.length > AUDIO_MAX_PENDING_SAMPLES) {
      this.droppedSamples += frame.length;
      return 0;
    }

    this.audioBuffer.append(frame);
    while (this.audioBuffer.length >= AUDIO_FRAME_SAMPLES) {
      if (!this.sendBufferedAudio(AUDIO_FRAME_SAMPLES)) break;
    }
    return frame.length;
  }

  finish() {
    if (this.disposed) return;
    if (
      this.accepted &&
      this.socket.readyState === WebSocket.OPEN &&
      this.audioBuffer.length > 0
    ) {
      this.sendBufferedAudio(this.audioBuffer.length, true);
    }
    this.sendJson({ type: "stream.end" });
  }

  cancel() {
    if (this.disposed) return;
    this.clearStartupTimer();
    this.audioBuffer.clear();
    this.sendJson({ type: "session.cancel" });
  }

  get droppedAudioSamples(): number {
    return this.droppedSamples;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clearStartupTimer();
    this.socket.onopen = null;
    this.socket.onmessage = null;
    this.socket.onclose = null;
    this.socket.onerror = null;
    this.audioBuffer.clear();
    if (
      this.socket.readyState === WebSocket.CONNECTING ||
      this.socket.readyState === WebSocket.OPEN
    )
      this.socket.close();
  }

  private sendBufferedAudio(length: number, force = false): boolean {
    if (
      !force &&
      typeof this.socket.bufferedAmount === "number" &&
      this.socket.bufferedAmount > AUDIO_MAX_BUFFERED_BYTES
    )
      return false;
    const batch = this.audioBuffer.take(length);
    if (!batch) return false;
    this.socket.send(batch.buffer);
    return true;
  }

  private sendJson(value: object) {
    if (!this.disposed && this.socket.readyState === WebSocket.OPEN)
      this.socket.send(JSON.stringify(value));
  }
}
