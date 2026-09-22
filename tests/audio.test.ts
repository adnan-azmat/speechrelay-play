import { describe, expect, it } from "vitest";
import { PcmResampler, toPcm16 } from "@/lib/audio";
import { LEVEL_STEPS, levelSteps, peakLevel } from "@/lib/level";

describe("toPcm16", () => {
  it("resamples a 48 kHz input to the expected 16 kHz count", () =>
    expect(toPcm16(new Float32Array(480), 48000, 16000)).toHaveLength(160));
  it("clamps samples instead of wrapping them", () =>
    expect(
      Array.from(toPcm16(new Float32Array([1.5, -1.5]), 16000, 16000)),
    ).toEqual([32767, -32768]));
  it("maps silence to zeros and preserves emptiness", () => {
    expect(Array.from(toPcm16(new Float32Array([0, 0]), 16000, 16000))).toEqual(
      [0, 0],
    );
    expect(toPcm16(new Float32Array(), 48000, 16000)).toHaveLength(0);
  });
});

function concatenate(chunks: Int16Array[]) {
  const output = new Int16Array(
    chunks.reduce((length, chunk) => length + chunk.length, 0),
  );
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.length;
  }
  return output;
}

function unevenChunks(input: Float32Array) {
  const sizes = [1, 2, 3, 5, 128, 333, 1024];
  const chunks: Float32Array[] = [];
  let offset = 0;
  let index = 0;
  while (offset < input.length) {
    const size = sizes[index % sizes.length]!;
    chunks.push(input.slice(offset, offset + size));
    offset += size;
    index += 1;
  }
  return chunks;
}

// The implementation #148 replaced, kept here so the optimised resampler is
// proved byte-identical to it rather than merely plausible.
const referenceToInt16 = (sample: number) =>
  Math.max(-32768, Math.min(32767, Math.round(sample * 32768)));

class ReferenceResampler {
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
      output.push(referenceToInt16(sample));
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
      output.push(referenceToInt16(sample));
      this.phase += this.ratio;
    }
    this.carry = new Float32Array();
    this.phase = 0;
    return Int16Array.from(output);
  }
}

const signal = (length: number) =>
  Float32Array.from(
    { length },
    (_, index) =>
      Math.sin(index / 7) * 0.6 +
      Math.sin(index / 31.7) * 0.3 +
      (index % 13) / 40,
  );

describe("PcmResampler", () => {
  const rates = [48000, 44100, 32000, 24000, 16000];
  const input = Float32Array.from({ length: 4096 }, (_, index) =>
    Math.sin(index / 7),
  );

  it("produces PCM byte-identical to the implementation it replaced", () => {
    const chunkSizes = [512, 1, 333, 5120, 7];
    const rate = 48000;
    const source = signal(rate * 60);
    const optimised = new PcmResampler(rate, 16000);
    const reference = new ReferenceResampler(rate, 16000);
    const produced: Int16Array[] = [];
    const expected: Int16Array[] = [];
    let offset = 0;
    let which = 0;

    while (offset < source.length) {
      const size = chunkSizes[which++ % chunkSizes.length]!;
      const chunk = source.subarray(offset, offset + size);
      offset += size;
      produced.push(optimised.push(chunk));
      expected.push(reference.push(chunk));
    }
    produced.push(optimised.flush());
    expected.push(reference.flush());

    const actual = concatenate(produced);
    expect(actual).toEqual(concatenate(expected));
    expect(actual.length).toBeGreaterThan(16_000 * 59);
  });

  it.each(rates)("is invariant to chunking at %d Hz", (inputRate) => {
    const single = new PcmResampler(inputRate, 16000);
    const chunked = new PcmResampler(inputRate, 16000);
    const singleOutput = concatenate([single.push(input), single.flush()]);
    const chunkedOutput = concatenate([
      ...unevenChunks(input).map((chunk) => chunked.push(chunk)),
      chunked.flush(),
    ]);

    expect(chunkedOutput).toEqual(singleOutput);
  });

  it.each(rates)("preserves duration at %d Hz", (inputRate) => {
    const resampler = new PcmResampler(inputRate, 16000);
    const output = concatenate([resampler.push(input), resampler.flush()]);
    const expected = Math.round((4096 * 16000) / inputRate);

    expect(Math.abs(output.length - expected)).toBeLessThanOrEqual(1);
  });

  it("shows why the partition test rejects stateless conversion", () => {
    const single = toPcm16(input, 44100, 16000);
    const chunked = concatenate(
      unevenChunks(input).map((chunk) => toPcm16(chunk, 44100, 16000)),
    );

    // This proves the partition-invariance check rejects the old behavior.
    expect(chunked).not.toEqual(single);
  });
});

describe("microphone level", () => {
  it("reads the loudest sample in a frame, either polarity", () =>
    expect(peakLevel(new Float32Array([0.1, -0.5, 0.25]))).toBe(0.5));
  it("maps silence to no steps and full scale to every step", () => {
    expect(levelSteps(peakLevel(new Float32Array(128)))).toBe(0);
    expect(levelSteps(0.001)).toBe(0);
    expect(levelSteps(1)).toBe(LEVEL_STEPS);
  });
  it("lights about half the meter for a signal at -30 dBFS", () =>
    expect(levelSteps(10 ** (-30 / 20))).toBe(LEVEL_STEPS / 2));
});
