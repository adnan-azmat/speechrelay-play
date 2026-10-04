import { describe, expect, it } from "vitest";
import {
  applyFinal,
  applyPartial,
  conversation,
  emptyTranscript,
  hasText,
  visibleConversation,
  type ConversationBlock,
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

const items = (state: TranscriptState) =>
  conversation(state).flatMap((block) => block.items);

const said = (state: TranscriptState) =>
  items(state).map((item) => [item.speaker, item.words.join(" ")]);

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
  it("supports eight slots and ignores a ninth", () => {
    let state = emptyTranscript();
    for (let index = 0; index < 8; index += 1)
      state = applyPartial(state, partial({ speaker: `speaker_${index}` }));
    expect(Object.keys(state.speakers)).toHaveLength(8);
    expect(applyPartial(state, partial({ speaker: "speaker_8" }))).toBe(state);
  });
  // HEAT4 publishes words it cannot attribute under `unknown`; they are real
  // transcript and must not be dropped (REVIEW-2, #251).
  it("keeps unattributed words as their own speaker", () => {
    let state = applyPartial(
      emptyTranscript(),
      partial({ speaker: "unknown", open_word: "" }),
    );
    state = applyFinal(state, { speaker: "speaker_0", text: "hi" });
    state = applyFinal(state, { speaker: "unknown", text: "hello there" });
    // At one audio moment these interleave, so they are one stretch of lanes
    // in which the unknown words keep a lane of their own (#252).
    expect(conversation(state).map((block) => block.overlap)).toEqual([true]);
    expect(said(state)).toEqual([
      ["unknown", "hello there"],
      ["speaker_0", "hi"],
    ]);
  });
});

// #142: only a bounded tail of the conversation is rendered, so a long session
// does not grow the DOM; the model still holds every word.
describe("visibleConversation", () => {
  // Turns a few seconds apart, so none of them is a stretch of overlap.
  const say = (state: TranscriptState, speaker: string, words: string[]) =>
    applyPartial(state, {
      speaker,
      revision: (state.speakers[speaker]?.revision ?? 0) + 1,
      stable_prefix_words: state.speakers[speaker]?.length ?? 0,
      appended: words,
      open_word: "",
      audio_end_s: state.audioEnd + 3,
    });
  const shown = (blocks: ConversationBlock[]) =>
    blocks.flatMap((block) => block.items);

  const conversationState = () => {
    let state = say(emptyTranscript(), "speaker_0", ["a", "b", "c"]);
    state = say(state, "speaker_1", ["d", "e"]);
    return say(state, "speaker_0", ["f", "g"]);
  };

  it("keeps everything when the conversation fits the budget", () => {
    const state = conversationState();
    const visible = visibleConversation(state, 7);

    expect(visible.trimmed).toBe(false);
    expect(visible.blocks).toEqual(conversation(state));
  });

  it("keeps the tail of the turns under the budget", () => {
    const visible = visibleConversation(conversationState(), 4);

    expect(visible.trimmed).toBe(true);
    expect(
      shown(visible.blocks).map((item) => [item.speaker, item.words]),
    ).toEqual([
      ["speaker_1", ["d", "e"]],
      ["speaker_0", ["f", "g"]],
    ]);
  });

  // #296: a reader who scrolled back keeps the words they are reading while
  // new ones arrive past the budget.
  describe("from where an earlier window began", () => {
    const longTurn = () =>
      say(
        emptyTranscript(),
        "speaker_0",
        Array.from({ length: 6 }, (_, index) => `w${index}`),
      );
    const words = (blocks: ConversationBlock[]) =>
      shown(blocks).flatMap((item) => item.words);

    it("keeps a single long turn's first shown word", () => {
      const before = visibleConversation(longTurn(), 6);
      expect(before.start).toEqual({ speaker: "speaker_0", word: 0 });
      const later = say(longTurn(), "speaker_0", ["w6", "w7", "w8"]);
      expect(words(visibleConversation(later, 6).blocks)[0]).toBe("w3");
      const paused = visibleConversation(later, 6, before.start);
      expect(words(paused.blocks)).toEqual([
        "w0",
        "w1",
        "w2",
        "w3",
        "w4",
        "w5",
      ]);
      expect(paused.trimmed).toBe(false);
    });

    it("keeps alternating turns that the tail would evict", () => {
      const state = conversationState();
      const before = visibleConversation(state, 4);
      expect(before.start).toEqual({ speaker: "speaker_1", word: 0 });
      let later = say(state, "speaker_1", ["h", "i"]);
      later = say(later, "speaker_0", ["j"]);
      expect(
        shown(visibleConversation(later, 4, before.start).blocks).map(
          (item) => [item.speaker, item.words],
        ),
      ).toEqual([
        ["speaker_1", ["d", "e"]],
        ["speaker_0", ["f", "g"]],
      ]);
    });

    it("leaves in-flight words out until the window reaches the end", () => {
      const later = applyPartial(longTurn(), {
        speaker: "speaker_0",
        revision: 2,
        stable_prefix_words: 6,
        appended: ["w6"],
        open_word: "w7",
        audio_end_s: 9,
      });
      const start = { speaker: "speaker_0", word: 0 };
      expect(shown(visibleConversation(later, 6, start).blocks)).toEqual([
        expect.objectContaining({ openWord: "" }),
      ]);
      expect(
        shown(visibleConversation(later, 7, start).blocks).at(-1)?.openWord,
      ).toBe("w7");
    });

    it("survives an agreeing final and falls back to the tail when the start is gone", () => {
      const final = applyFinal(longTurn(), {
        speaker: "speaker_0",
        text: "w0 w1 w2 w3 w4 w5 w6",
      });
      expect(
        words(
          visibleConversation(final, 6, { speaker: "speaker_0", word: 1 })
            .blocks,
        )[0],
      ).toBe("w1");
      const rewritten = applyFinal(longTurn(), {
        speaker: "speaker_0",
        text: "x0 x1",
      });
      expect(
        words(
          visibleConversation(rewritten, 6, { speaker: "speaker_0", word: 4 })
            .blocks,
        ),
      ).toEqual(["x0", "x1"]);
    });
  });

  it("cuts a single long turn to the budget", () => {
    let state = emptyTranscript();
    state = say(state, "speaker_0", ["a", "b", "c", "d", "e", "f"]);
    const visible = visibleConversation(state, 4);

    expect(visible.trimmed).toBe(true);
    expect(shown(visible.blocks)[0]?.words).toEqual(["c", "d", "e", "f"]);
  });
});

// #142: appending a partial used to copy every committed word, so the cost of
// the last hundred partials of a long session dwarfed the first hundred.
describe("append cost", () => {
  const WORDS_PER_PARTIAL = 8;
  const next = (state: TranscriptState, index: number) =>
    applyPartial(
      state,
      partial({
        revision: index + 1,
        stable_prefix_words: index * WORDS_PER_PARTIAL,
        appended: Array.from(
          { length: WORDS_PER_PARTIAL },
          (_, word) => `w${word}`,
        ),
        open_word: "",
      }),
    );

  function run(from: number, to: number) {
    let state = emptyTranscript();
    for (let index = 0; index < from; index += 1) state = next(state, index);
    const started = performance.now();
    for (let index = from; index < to; index += 1) state = next(state, index);
    return { state, elapsed: performance.now() - started };
  }

  it("does not grow with the transcript already committed", () => {
    const window = 200;
    // Warm the loop up so the first window is measured in the same state.
    run(0, window);

    const first = run(0, window);
    const last = run(3000 - window, 3000);

    expect(last.state.speakers.speaker_0?.length).toBe(
      3000 * WORDS_PER_PARTIAL,
    );
    expect(last.elapsed).toBeLessThan(first.elapsed * 8);
  });

  it("still reads back the complete text across many chunks", () => {
    let state = emptyTranscript();
    const expected = Array.from({ length: 2000 }, (_, index) => `w${index}`);
    for (let index = 0; index < expected.length; index += 1)
      state = applyPartial(
        state,
        partial({
          revision: index + 1,
          stable_prefix_words: index,
          appended: [expected[index]!],
          open_word: "",
        }),
      );

    expect(state.speakers.speaker_0?.committed).toEqual(expected);
    expect(items(state).flatMap((item) => item.words)).toEqual(expected);
  });
});

// #165: the conversation reads in the order it was spoken, and a final never
// rewrites words a reader has already seen.
describe("conversation order", () => {
  // Turns seconds apart: an ordinary exchange, not people talking at once.
  const exchange = () => {
    let state = applyPartial(
      emptyTranscript(),
      partial({ appended: ["hi", "there"], open_word: "" }),
    );
    state = applyPartial(
      state,
      partial({
        speaker: "speaker_1",
        appended: ["hello"],
        open_word: "ho",
        audio_end_s: 3,
      }),
    );
    return applyPartial(
      state,
      partial({
        revision: 2,
        stable_prefix_words: 2,
        appended: ["how", "are"],
        open_word: "yo",
        audio_end_s: 6,
      }),
    );
  };

  it("keeps turns in arrival order and puts the in-flight word on the latest", () => {
    expect(
      items(exchange()).map((item) => [
        item.speaker,
        item.words,
        item.openWord,
      ]),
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
    expect(items(after)[0]?.corrected).toBe(true);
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

  // #295: A commits, B replies, then A comes back with only an unfinished
  // word. The word belongs after B's reply, and stays there when it commits.
  describe("a returning speaker's unfinished word", () => {
    const returning = (speaker = "speaker_0") => {
      let state = applyPartial(
        emptyTranscript(),
        partial({
          speaker,
          appended: ["Earlier", "answer."],
          open_word: "",
          audio_end_s: 1,
        }),
      );
      state = applyPartial(
        state,
        partial({
          speaker: "speaker_1",
          appended: ["Later", "reply."],
          open_word: "",
          audio_end_s: 5,
        }),
      );
      return applyPartial(
        state,
        partial({
          speaker,
          revision: 2,
          stable_prefix_words: 2,
          appended: [],
          open_word: "Return",
          audio_end_s: 9,
        }),
      );
    };
    const shown = (state: TranscriptState) =>
      items(state).map((item) => [item.speaker, item.words, item.openWord]);

    it("shows the word after the later reply, not on the settled turn", () => {
      expect(shown(returning())).toEqual([
        ["speaker_0", ["Earlier", "answer."], ""],
        ["speaker_1", ["Later", "reply."], ""],
        ["speaker_0", [], "Return"],
      ]);
    });

    it("commits into the same place, with no extra turn", () => {
      let state = applyPartial(
        returning(),
        partial({
          revision: 3,
          stable_prefix_words: 2,
          appended: [],
          open_word: "Returni",
          audio_end_s: 9.5,
        }),
      );
      expect(shown(state).slice(1)).toEqual([
        ["speaker_1", ["Later", "reply."], ""],
        ["speaker_0", [], "Returni"],
      ]);
      state = applyPartial(
        state,
        partial({
          revision: 4,
          stable_prefix_words: 2,
          appended: ["Returning"],
          open_word: "again",
          audio_end_s: 10,
        }),
      );
      expect(shown(state)).toEqual([
        ["speaker_0", ["Earlier", "answer."], ""],
        ["speaker_1", ["Later", "reply."], ""],
        ["speaker_0", ["Returning"], "again"],
      ]);
      expect(
        shown(
          applyFinal(state, {
            speaker: "speaker_0",
            text: "Earlier answer. Returning again",
          }),
        ),
      ).toEqual([
        ["speaker_0", ["Earlier", "answer."], ""],
        ["speaker_1", ["Later", "reply."], ""],
        ["speaker_0", ["Returning", "again"], ""],
      ]);
    });

    it("removes the place when the word is withdrawn or the final adds nothing", () => {
      const cleared = applyPartial(
        returning(),
        partial({
          revision: 3,
          stable_prefix_words: 2,
          appended: [],
          open_word: "",
          audio_end_s: 10,
        }),
      );
      const settled = applyFinal(returning(), {
        speaker: "speaker_0",
        text: "Earlier answer.",
      });
      for (const state of [cleared, settled])
        expect(shown(state)).toEqual([
          ["speaker_0", ["Earlier", "answer."], ""],
          ["speaker_1", ["Later", "reply."], ""],
        ]);
    });

    it("treats unknown words the same way under their own label", () => {
      expect(shown(returning("unknown")).map(([speaker]) => speaker)).toEqual([
        "unknown",
        "speaker_1",
        "unknown",
      ]);
    });
  });

  it("shows a speaker with only an in-flight word or a gap at the end", () => {
    const state = applyPartial(
      emptyTranscript(),
      partial({ appended: [], open_word: "wh" }),
    );
    expect(conversation(state)).toEqual([
      {
        overlap: false,
        items: [
          {
            speaker: "speaker_0",
            words: [],
            openWord: "wh",
            gap: false,
            corrected: false,
          },
        ],
      },
    ]);
  });
});

it("keeps words when N3 replaces an early slot with slot 5", () => {
  let state = applyFinal(emptyTranscript(), {
    speaker: "speaker_0",
    text: "early words",
  });
  state = applyPartial(
    state,
    partial({ speaker: "speaker_5", appended: ["late"], open_word: "" }),
  );
  state = applyFinal(state, { speaker: "speaker_5", text: "late words" });
  expect(said(state)).toEqual([
    ["speaker_0", "early words"],
    ["speaker_5", "late words"],
  ]);
});
