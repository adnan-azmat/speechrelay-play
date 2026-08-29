import { describe, expect, it } from "vitest";
import { toPcm16 } from "@/lib/audio";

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
