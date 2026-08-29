import { describe, expect, it } from "vitest";
import {
  applyFinal,
  applyPartial,
  type TranscriptState,
} from "@/lib/transcript";

const partial = (
  overrides: Partial<Parameters<typeof applyPartial>[1]> = {},
) => ({
  speaker: "speaker_0",
  revision: 1,
  stable_prefix_words: 0,
  appended: ["hello"],
  open_word: "wo",
  audio_end_s: 0,
  ...overrides,
});

describe("transcript reconciliation", () => {
  it("accumulates in-order partials", () => {
    let state: TranscriptState = {};
    state = applyPartial(state, partial());
    state = applyPartial(
      state,
      partial({
        revision: 2,
        stable_prefix_words: 1,
        appended: ["world"],
        open_word: "",
      }),
    );
    expect(state.speaker_0).toMatchObject({
      committed: ["hello", "world"],
      openWord: "",
      revision: 2,
      gap: false,
    });
  });
  it("marks a dropped partial without corrupting committed words", () => {
    const state = applyPartial(
      applyPartial({}, partial()),
      partial({ revision: 2, stable_prefix_words: 2, appended: ["bad"] }),
    );
    expect(state.speaker_0).toMatchObject({ committed: ["hello"], gap: true });
  });
  it("ignores later partials after a gap until a final", () => {
    let state = applyPartial(
      applyPartial({}, partial()),
      partial({ revision: 2, stable_prefix_words: 2 }),
    );
    state = applyPartial(
      state,
      partial({ revision: 3, stable_prefix_words: 1, appended: ["world"] }),
    );
    expect(state.speaker_0?.committed).toEqual(["hello"]);
    state = applyFinal(state, { speaker: "speaker_0", text: "hello world" });
    expect(state.speaker_0).toMatchObject({
      committed: ["hello", "world"],
      gap: false,
    });
  });
  it("replaces a speaker with final text", () => {
    const state = applyFinal(applyPartial({}, partial()), {
      speaker: "speaker_0",
      text: "settled text",
    });
    expect(state.speaker_0).toMatchObject({
      committed: ["settled", "text"],
      openWord: "",
      gap: false,
    });
  });
  it("ignores a stale or equal revision", () => {
    const state = applyPartial({}, partial({ revision: 2 }));
    expect(
      applyPartial(state, partial({ revision: 2, appended: ["wrong"] })),
    ).toBe(state);
    expect(
      applyPartial(state, partial({ revision: 1, appended: ["wrong"] })),
    ).toBe(state);
  });
  it("supports four slots and ignores a fifth", () => {
    let state: TranscriptState = {};
    for (let index = 0; index < 4; index += 1)
      state = applyPartial(state, partial({ speaker: `speaker_${index}` }));
    expect(Object.keys(state)).toHaveLength(4);
    expect(applyPartial(state, partial({ speaker: "speaker_4" }))).toBe(state);
  });
});
