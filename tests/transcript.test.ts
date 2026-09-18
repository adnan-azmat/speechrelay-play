import { describe, expect, it } from "vitest";
import {
  applyFinal,
  applyPartial,
  conversation,
  emptyTranscript,
  hasText,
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

const said = (state: TranscriptState) =>
  conversation(state).map((item) => [item.speaker, item.words.join(" ")]);

describe("transcript reconciliation", () => {
  it("accumulates in-order partials", () => {
    let state = applyPartial(emptyTranscript(), partial());
    state = applyPartial(
      state,
      partial({
        revision: 2,
        stable_prefix_words: 1,
        appended: ["world"],
        open_word: "",
      }),
    );
    expect(state.speakers.speaker_0).toMatchObject({
      committed: ["hello", "world"],
      openWord: "",
      revision: 2,
      gap: false,
    });
  });
  it("marks a dropped partial without corrupting committed words", () => {
    const state = applyPartial(
      applyPartial(emptyTranscript(), partial()),
      partial({ revision: 2, stable_prefix_words: 2, appended: ["bad"] }),
    );
    expect(state.speakers.speaker_0).toMatchObject({
      committed: ["hello"],
      gap: true,
    });
  });
  it("ignores later partials after a gap until a final fills it", () => {
    let state = applyPartial(
      applyPartial(emptyTranscript(), partial()),
      partial({ revision: 2, stable_prefix_words: 2 }),
    );
    state = applyPartial(
      state,
      partial({ revision: 3, stable_prefix_words: 1, appended: ["world"] }),
    );
    expect(state.speakers.speaker_0?.committed).toEqual(["hello"]);
    state = applyFinal(state, { speaker: "speaker_0", text: "hello world" });
    expect(state.speakers.speaker_0).toMatchObject({
      committed: ["hello", "world"],
      gap: false,
      corrected: false,
    });
  });
  it("ignores a stale or equal revision", () => {
    const state = applyPartial(emptyTranscript(), partial({ revision: 2 }));
    expect(
      applyPartial(state, partial({ revision: 2, appended: ["wrong"] })),
    ).toBe(state);
    expect(
      applyPartial(state, partial({ revision: 1, appended: ["wrong"] })),
    ).toBe(state);
  });
  it("supports four slots and ignores a fifth", () => {
    let state = emptyTranscript();
    for (let index = 0; index < 4; index += 1)
      state = applyPartial(state, partial({ speaker: `speaker_${index}` }));
    expect(Object.keys(state.speakers)).toHaveLength(4);
    expect(applyPartial(state, partial({ speaker: "speaker_4" }))).toBe(state);
  });
});

// #165: the conversation reads in the order it was spoken, and a final never
// rewrites words a reader has already seen.
describe("conversation order", () => {
  const exchange = () => {
    let state = applyPartial(
      emptyTranscript(),
      partial({ appended: ["hi", "there"], open_word: "" }),
    );
    state = applyPartial(
      state,
      partial({ speaker: "speaker_1", appended: ["hello"], open_word: "ho" }),
    );
    return applyPartial(
      state,
      partial({
        revision: 2,
        stable_prefix_words: 2,
        appended: ["how", "are"],
        open_word: "yo",
      }),
    );
  };

  it("keeps turns in arrival order and puts the in-flight word on the latest", () => {
    const items = conversation(exchange());
    expect(
      items.map((item) => [item.speaker, item.words, item.openWord]),
    ).toEqual([
      ["speaker_0", ["hi", "there"], ""],
      ["speaker_1", ["hello"], "ho"],
      ["speaker_0", ["how", "are"], "yo"],
    ]);
  });

  it("extends the current turn while the same speaker keeps talking", () => {
    const state = applyPartial(
      applyPartial(emptyTranscript(), partial()),
      partial({ revision: 2, stable_prefix_words: 1, appended: ["again"] }),
    );
    expect(said(state)).toEqual([["speaker_0", "hello again"]]);
  });

  it("adds only the missing tail when the final agrees with what is shown", () => {
    const before = exchange();
    const after = applyFinal(before, {
      speaker: "speaker_0",
      text: "hi there how are you",
    });
    expect(after.turns.slice(0, 2)).toEqual(before.turns.slice(0, 2));
    expect(said(after)).toEqual([
      ["speaker_0", "hi there"],
      ["speaker_1", "hello"],
      ["speaker_0", "how are you"],
    ]);
    expect(after.speakers.speaker_0?.corrected).toBe(false);
  });

  it("flags a final that disagrees instead of silently substituting it", () => {
    const after = applyFinal(exchange(), {
      speaker: "speaker_0",
      text: "high there",
    });
    expect(said(after)).toEqual([
      ["speaker_0", "high there"],
      ["speaker_1", "hello"],
    ]);
    expect(conversation(after)[0]?.corrected).toBe(true);
  });

  // What decides whether leaving the page would lose something (#187): a word
  // still in flight is text the visitor can see and would miss.
  it("counts an in-flight word as text worth keeping", () => {
    expect(hasText(emptyTranscript())).toBe(false);
    expect(
      hasText(
        applyPartial(
          emptyTranscript(),
          partial({ appended: [], open_word: "wh" }),
        ),
      ),
    ).toBe(true);
  });

  it("shows a speaker with only an in-flight word or a gap at the end", () => {
    const state = applyPartial(
      emptyTranscript(),
      partial({ appended: [], open_word: "wh" }),
    );
    expect(conversation(state)).toEqual([
      {
        speaker: "speaker_0",
        words: [],
        openWord: "wh",
        gap: false,
        corrected: false,
      },
    ]);
  });
});
