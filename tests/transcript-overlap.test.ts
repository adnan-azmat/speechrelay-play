import { describe, expect, it } from "vitest";
import {
  applyFinal,
  applyPartial,
  conversation,
  emptyTranscript,
  groupTurns,
  type Turn,
  type TranscriptState,
} from "@/lib/transcript";
import demo from "./fixtures/heat4-demo-transcript.json";
import rollout from "./fixtures/heat4-rollout-transcript.json";

// #252: HEAT4 publishes committed words in batches per speaker, so people
// talking at once came out as one-word turns in publication order. The two
// fixtures are the transcript events of real HEAT4 sessions (workspace
// docs/planning/2026-09-27/heat4-demo/ and rollout-251/ ui-events.json).
type Recorded = {
  type: string;
  speaker: string;
  revision?: number;
  stable_prefix_words?: number;
  appended?: string[];
  open_word?: string;
  audio_end_s?: number;
  text?: string;
};

function replay(events: Recorded[]): TranscriptState {
  return events.reduce(
    (state, event) =>
      event.type === "transcript.final"
        ? applyFinal(state, { speaker: event.speaker, text: event.text! })
        : applyPartial(state, {
            speaker: event.speaker,
            revision: event.revision!,
            stable_prefix_words: event.stable_prefix_words!,
            appended: event.appended!,
            open_word: event.open_word!,
            audio_end_s: event.audio_end_s!,
          }),
    emptyTranscript(),
  );
}

const oneWord = (state: TranscriptState) =>
  state.turns.filter((turn) => turn.end - turn.start === 1).length;

describe("overlapping speech in recorded HEAT4 sessions", () => {
  it.each([
    ["demo", demo as Recorded[]],
    ["rollout", rollout as Recorded[]],
  ])("the %s session reads as lanes without one-word turns", (_, events) => {
    const state = replay(events);
    const blocks = conversation(state);
    const plain = blocks.filter((block) => !block.overlap);
    const items = blocks.flatMap((block) => block.items);

    // The fragmentation this fixes: a third or more of all turns were one word.
    expect(oneWord(state) * 3).toBeGreaterThan(state.turns.length);
    // The agreed bound: at most one turn of one word outside a stretch of
    // overlap, and one-word turns and lanes at most a sixth of what is shown.
    expect(
      plain.filter((block) => block.items[0]!.words.length === 1).length,
    ).toBeLessThanOrEqual(1);
    expect(
      items.filter((item) => item.words.length === 1).length * 6,
    ).toBeLessThanOrEqual(items.length);
    expect(blocks.length * 4).toBeLessThan(state.turns.length);

    // Nothing merged into an invented order: each speaker's words, read
    // block by block, are exactly that speaker's transcript.
    for (const [speaker, transcript] of Object.entries(state.speakers))
      expect(
        items
          .filter((item) => item.speaker === speaker)
          .flatMap((item) => item.words),
        speaker,
      ).toEqual(transcript.committed);
  });

  it("keeps unattributed words in a lane or turn of their own", () => {
    const items = conversation(replay(rollout as Recorded[])).flatMap(
      (block) => block.items,
    );
    expect(items.filter((item) => item.speaker === "unknown")).not.toEqual([]);
  });
});

describe("groupTurns", () => {
  const turn = (speaker: string, from: number, words = 1, to = from): Turn => ({
    speaker,
    start: 0,
    end: words,
    from,
    to,
  });
  const shape = (turns: Turn[]) =>
    groupTurns(turns).map((group) =>
      group.overlap ? group.turns.map((each) => each.speaker) : "turn",
    );

  it("leaves a quick exchange as turns when nobody comes back", () => {
    expect(shape([turn("a", 0, 5, 2), turn("b", 2.5, 4)])).toEqual([
      "turn",
      "turn",
    ]);
  });

  it("makes lanes when a speaker comes back while another is talking", () => {
    expect(shape([turn("a", 0), turn("b", 0.64), turn("a", 1.28)])).toEqual([
      ["a", "b", "a"],
    ]);
  });

  it("ends the stretch at a pause or a long turn", () => {
    expect(
      shape([
        turn("a", 0),
        turn("b", 0.64),
        turn("a", 1.28),
        turn("b", 3),
        turn("a", 3.64),
        turn("b", 4.28, 16, 9),
      ]),
    ).toEqual([["a", "b", "a"], "turn", "turn", "turn"]);
  });
});
