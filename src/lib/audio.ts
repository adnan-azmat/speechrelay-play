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

export const LEVEL_STEPS = 10;

/** The largest absolute sample in one capture frame, from 0 to 1. */
export function peakLevel(frame: Float32Array): number {
  let peak = 0;
  for (const sample of frame) peak = Math.max(peak, Math.abs(sample));
  return Math.min(peak, 1);
}

// Speech level is heard on a logarithmic scale, so the meter spans -60 dBFS
// (step 0) to full scale (the top step) rather than raw amplitude, where
// ordinary speech would barely light the first steps.
export function levelSteps(peak: number): number {
  if (!(peak > 0)) return 0;
  const decibels = 20 * Math.log10(Math.min(peak, 1));
  return Math.max(0, Math.round(((decibels + 60) / 60) * LEVEL_STEPS));
}
