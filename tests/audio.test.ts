import { describe, expect, it } from "vitest";
import {
  LEVEL_STEPS,
  PcmResampler,
  levelSteps,
  peakLevel,
  toPcm16,
} from "@/lib/audio";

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

describe("PcmResampler", () => {
  const rates = [48000, 44100, 32000, 24000, 16000];
  const input = Float32Array.from({ length: 4096 }, (_, index) =>
    Math.sin(index / 7),
  );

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
