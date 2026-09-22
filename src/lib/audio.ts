/**
 * The capture worklet's source. It lives with the rest of the audio code so
 * the page's first-load JavaScript does not carry it (#151).
 *
 * The worklet coalesces render quanta (128 frames) into ~80 ms blocks and
 * transfers them, so the main thread wakes about a dozen times a second
 * instead of ~375 (#148). The blocks stay shorter than the level meter's tick
 * so the meter still sees sound every tick. It flushes on request so the tail
 * is not lost when the visitor finishes.
 */
export const WORKLET_SOURCE = `class CaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.capacity = Math.max(1, Math.round(sampleRate * 0.08));
    this.buffer = new Float32Array(this.capacity);
    this.length = 0;
    this.port.onmessage = (event) => {
      if (event.data && event.data.flush) {
        this.emit();
        this.port.postMessage({ flushed: true });
      }
    };
  }
  emit() {
    if (this.length === 0) return;
    const block = this.buffer.subarray(0, this.length);
    this.port.postMessage(block, [this.buffer.buffer]);
    this.buffer = new Float32Array(this.capacity);
    this.length = 0;
  }
  process(inputs) {
    const input = inputs[0] && inputs[0][0];
    if (input) {
      let offset = 0;
      while (offset < input.length) {
        const take = Math.min(this.capacity - this.length, input.length - offset);
        this.buffer.set(input.subarray(offset, offset + take), this.length);
        this.length += take;
        offset += take;
        if (this.length === this.capacity) this.emit();
      }
    }
    return true;
  }
}
registerProcessor('capture-processor', CaptureProcessor);`;

/** Convert browser float audio to little-endian PCM sample values for the worker. */
function toInt16(sample: number) {
  return Math.max(-32768, Math.min(32767, Math.round(sample * 32768)));
}

export class PcmResampler {
  // The carry is the few unconsumed samples from the previous chunk. It is
  // reused rather than reallocated every push, which matters when the worklet
  // posts a block every few hundred milliseconds (see #148).
  private carry = new Float32Array(4);
  private carryLength = 0;
  private phase = 0;
  private readonly ratio: number;

  constructor(inputRate: number, outputRate: number) {
    this.ratio = inputRate / outputRate;
  }

  /** The sample at `index` in the concatenation of carry and the new input. */
  private at(index: number, input: Float32Array): number {
    return index < this.carryLength
      ? this.carry[index]!
      : input[index - this.carryLength]!;
  }

  private retainCarry(
    consumed: number,
    remaining: number,
    input: Float32Array,
  ): void {
    if (remaining > this.carry.length) {
      const grown = new Float32Array(
        Math.max(remaining, this.carry.length * 2),
      );
      grown.set(this.carry);
      this.carry = grown;
    }
    for (let index = 0; index < remaining; index++) {
      const source = consumed + index;
      this.carry[index] =
        source < this.carryLength
          ? this.carry[source]!
          : input[source - this.carryLength]!;
    }
    this.carryLength = remaining;
  }

  push(input: Float32Array): Int16Array {
    if (input.length === 0) return new Int16Array();

    const total = this.carryLength + input.length;
    // At most one output per ratio of input; the few extra slots absorb the
    // fractional phase carried in from before.
    const output = new Int16Array(Math.ceil(total / this.ratio) + 2);
    let written = 0;

    while (Math.floor(this.phase) + 1 <= total - 1) {
      const lower = Math.floor(this.phase);
      const fraction = this.phase - lower;
      const sample =
        this.at(lower, input) * (1 - fraction) +
        this.at(lower + 1, input) * fraction;
      output[written++] = toInt16(sample);
      this.phase += this.ratio;
    }

    const consumed = Math.min(Math.floor(this.phase), total);
    this.retainCarry(consumed, total - consumed, input);
    this.phase -= consumed;
    return output.subarray(0, written);
  }

  flush(): Int16Array {
    const output = new Int16Array(Math.ceil(this.carryLength / this.ratio) + 2);
    let written = 0;

    while (Math.floor(this.phase) <= this.carryLength - 1) {
      const lower = Math.floor(this.phase);
      const upper = Math.min(lower + 1, this.carryLength - 1);
      const fraction = this.phase - lower;
      const sample =
        this.carry[lower]! * (1 - fraction) + this.carry[upper]! * fraction;
      output[written++] = toInt16(sample);
      this.phase += this.ratio;
    }

    this.carryLength = 0;
    this.phase = 0;
    return output.subarray(0, written);
  }
}

export function toPcm16(
  input: Float32Array,
  inputRate: number,
  outputRate: number,
): Int16Array {
  const resampler = new PcmResampler(inputRate, outputRate);
  const pushed = resampler.push(input);
  const flushed = resampler.flush();
  const output = new Int16Array(pushed.length + flushed.length);
  output.set(pushed);
  output.set(flushed, pushed.length);
  return output;
}
