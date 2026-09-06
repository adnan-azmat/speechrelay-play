/** Convert browser float audio to little-endian PCM sample values for the worker. */
function toInt16(sample: number) {
  return Math.max(-32768, Math.min(32767, Math.round(sample * 32768)));
}

export class PcmResampler {
  private carry = new Float32Array();
  private phase = 0;
  private readonly ratio: number;

  constructor(inputRate: number, outputRate: number) {
    this.ratio = inputRate / outputRate;
  }

  push(input: Float32Array): Int16Array {
    if (input.length === 0) return new Int16Array();

    const buf = new Float32Array(this.carry.length + input.length);
    buf.set(this.carry);
    buf.set(input, this.carry.length);
    const output: number[] = [];

    while (Math.floor(this.phase) + 1 <= buf.length - 1) {
      const lower = Math.floor(this.phase);
      const fraction = this.phase - lower;
      const sample = buf[lower]! * (1 - fraction) + buf[lower + 1]! * fraction;
      output.push(toInt16(sample));
      this.phase += this.ratio;
    }

    const consumed = Math.min(Math.floor(this.phase), buf.length);
    this.carry = buf.slice(consumed);
    this.phase -= consumed;
    return Int16Array.from(output);
  }

  flush(): Int16Array {
    const output: number[] = [];

    while (Math.floor(this.phase) <= this.carry.length - 1) {
      const lower = Math.floor(this.phase);
      const upper = Math.min(lower + 1, this.carry.length - 1);
      const fraction = this.phase - lower;
      const sample =
        this.carry[lower]! * (1 - fraction) + this.carry[upper]! * fraction;
      output.push(toInt16(sample));
      this.phase += this.ratio;
    }

    this.carry = new Float32Array();
    this.phase = 0;
    return Int16Array.from(output);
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
