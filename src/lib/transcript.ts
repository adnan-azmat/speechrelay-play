export const MAX_SPEAKERS = 8;

type WordChunk = {
  readonly words: string[];
  readonly start: number;
  readonly prev?: WordChunk;
};

/**
 * A speaker's committed words, held as the chunks partials arrived in. Append
 * shares every earlier chunk, so one partial costs its own words rather than a
 * copy of the whole transcript (#142). Reads walk the chunks back to the range
 * they need; rendering and export only ever ask for a window or a whole turn.
 */
class WordBuffer {
  private constructor(
    private readonly head: WordChunk | undefined,
    readonly length: number,
  ) {}

  static empty(): WordBuffer {
    return new WordBuffer(undefined, 0);
  }

  static of(words: string[]): WordBuffer {
    return words.length === 0
      ? WordBuffer.empty()
      : new WordBuffer({ words, start: 0 }, words.length);
  }

  append(words: string[]): WordBuffer {
    if (words.length === 0) return this;
    return new WordBuffer(
      { words, start: this.length, prev: this.head },
      this.length + words.length,
    );
  }

  /** The words in `[start, end)`. */
  range(start: number, end: number): string[] {
    if (end <= start) return [];
    const chunks: WordChunk[] = [];
    let node = this.head;
    while (node && node.start + node.words.length > start) {
      chunks.push(node);
      node = node.prev;
    }
    const words: string[] = [];
    for (let index = chunks.length - 1; index >= 0; index--) {
      const chunk = chunks[index]!;
      const from = Math.max(start, chunk.start) - chunk.start;
      const to = Math.min(end, chunk.start + chunk.words.length) - chunk.start;
      for (let word = from; word < to; word++) words.push(chunk.words[word]!);
    }
    return words;
  }

  toArray(): string[] {
    return this.range(0, this.length);
  }
}

export class SpeakerTranscript {
  constructor(
    private readonly buffer: WordBuffer,
    readonly openWord: string,
    readonly revision: number,
    readonly gap: boolean,
    readonly corrected: boolean,
  ) {}

  /** Every committed word, in order. Flattening is for export, not rendering. */
  get committed(): string[] {
    return this.buffer.toArray();
  }

  get length(): number {
    return this.buffer.length;
  }

  range(start: number, end: number): string[] {
    return this.buffer.range(start, end);
  }

  private copy(changes: {
    buffer?: WordBuffer;
    openWord?: string;
    revision?: number;
    gap?: boolean;
    corrected?: boolean;
  }): SpeakerTranscript {
    return new SpeakerTranscript(
      changes.buffer ?? this.buffer,
      changes.openWord ?? this.openWord,
      changes.revision ?? this.revision,
      changes.gap ?? this.gap,
      changes.corrected ?? this.corrected,
    );
  }

  withGap(revision: number): SpeakerTranscript {
    return this.copy({ revision, gap: true });
  }

  appendWords(
    words: string[],
    changes: { openWord: string; revision: number },
  ): SpeakerTranscript {
    return this.copy({ buffer: this.buffer.append(words), ...changes });
  }

  replaceWords(
    words: string[],
    changes: { corrected: boolean },
  ): SpeakerTranscript {
    return this.copy({
      buffer: WordBuffer.of(words),
      openWord: "",
      gap: false,
      ...changes,
    });
  }
}

/** A run of one speaker's committed words, `[start, end)`, in arrival order. */
export type Turn = { speaker: string; start: number; end: number };

export type TranscriptState = {
  speakers: Record<string, SpeakerTranscript>;
  turns: Turn[];
};

export type PartialTranscript = {
  speaker: string;
  revision: number;
  stable_prefix_words: number;
  appended: string[];
  open_word: string;
  audio_end_s: number;
};

export type FinalTranscript = { speaker: string; text: string };

export const emptyTranscript = (): TranscriptState => ({
  speakers: {},
  turns: [],
});

const emptySpeaker = (): SpeakerTranscript =>
  new SpeakerTranscript(WordBuffer.empty(), "", 0, false, false);

/** Words the worker could not attribute to one speaker (HEAT4, #251). */
export const UNKNOWN_SPEAKER = "unknown";

function validSpeaker(speaker: string): boolean {
  return speaker === UNKNOWN_SPEAKER || /^speaker_[0-7]$/.test(speaker);
}

// Words that continue the latest turn extend it; anything else starts a new
// turn, so the list keeps the order in which speakers' words arrived.
function withWords(
  turns: Turn[],
  speaker: string,
  start: number,
  end: number,
): Turn[] {
  if (end <= start) return turns;
  const last = turns.at(-1);
  if (last?.speaker === speaker && last.end === start)
    return [...turns.slice(0, -1), { ...last, end }];
  return [...turns, { speaker, start, end }];
}

export function applyPartial(
  state: TranscriptState,
  event: PartialTranscript,
): TranscriptState {
  if (!validSpeaker(event.speaker)) return state;
  const prior = state.speakers[event.speaker] ?? emptySpeaker();
  if (event.revision <= prior.revision || prior.gap) return state;

  if (event.stable_prefix_words !== prior.length)
    return {
      ...state,
      speakers: {
        ...state.speakers,
        [event.speaker]: prior.withGap(event.revision),
      },
    };
  const next = prior.appendWords(event.appended, {
    openWord: event.open_word,
    revision: event.revision,
  });
  return {
    speakers: {
      ...state.speakers,
      [event.speaker]: next,
    },
    turns: withWords(state.turns, event.speaker, prior.length, next.length),
  };
}

export function applyFinal(
  state: TranscriptState,
  event: FinalTranscript,
): TranscriptState {
  if (!validSpeaker(event.speaker)) return state;
  const prior = state.speakers[event.speaker] ?? emptySpeaker();
  const text = event.text.trim();
  const words = text ? text.split(/\s+/) : [];
  // Committed words never revise, so the final text normally starts with what
  // is already on screen and only the missing tail is added. If it does not,
  // the words shown are replaced and the change is flagged rather than hidden.
  const agrees = prior
    .range(0, prior.length)
    .every((word, index) => words[index] === word);
  let turns = state.turns;
  if (!agrees)
    turns = turns.flatMap((turn) =>
      turn.speaker !== event.speaker
        ? [turn]
        : turn.start >= words.length
          ? []
          : [{ ...turn, end: Math.min(turn.end, words.length) }],
    );
  const covered = agrees
    ? prior.length
    : Math.max(
        0,
        ...turns
          .filter((turn) => turn.speaker === event.speaker)
          .map((turn) => turn.end),
      );
  return {
    speakers: {
      ...state.speakers,
      [event.speaker]: prior.replaceWords(words, {
        corrected: prior.corrected || !agrees,
      }),
    },
    turns: withWords(turns, event.speaker, covered, words.length),
  };
}

/** Whether any speaker has text worth keeping, settled or still in flight. */
export function hasText(state: TranscriptState): boolean {
  return Object.values(state.speakers).some(
    (speaker) => speaker.length > 0 || speaker.openWord !== "",
  );
}

export type ConversationItem = {
  speaker: string;
  words: string[];
  /** Set on a speaker's latest item only. */
  openWord: string;
  gap: boolean;
  corrected: boolean;
};

// A turn object is replaced only when that turn changes, so its words can be
// read once and reused by React's memoised lane (#142).
const wordsByTurn = new WeakMap<Turn, string[]>();

function turnWords(state: TranscriptState, turn: Turn): string[] {
  let words = wordsByTurn.get(turn);
  if (!words) {
    words = state.speakers[turn.speaker]!.range(turn.start, turn.end);
    wordsByTurn.set(turn, words);
  }
  return words;
}

/**
 * The transcript as a reader follows it: turns in order, with each speaker's
 * in-flight word and notes on that speaker's latest turn. A speaker with notes
 * or an in-flight word but no settled words yet gets an item at the end.
 */
export function conversation(state: TranscriptState): ConversationItem[] {
  const items: ConversationItem[] = state.turns.map((turn) => ({
    speaker: turn.speaker,
    words: turnWords(state, turn),
    openWord: "",
    gap: false,
    corrected: false,
  }));
  for (const [speaker, entry] of Object.entries(state.speakers)) {
    if (!entry.openWord && !entry.gap && !entry.corrected) continue;
    let latest = items.findLast((item) => item.speaker === speaker);
    if (!latest) {
      latest = {
        speaker,
        words: [],
        openWord: "",
        gap: false,
        corrected: false,
      };
      items.push(latest);
    }
    latest.openWord = entry.openWord;
    latest.gap = entry.gap;
    latest.corrected = entry.corrected;
  }
  return items;
}

// Enough words to fill several screens. A long session keeps only this tail in
// the DOM; copy and download still read the whole transcript (#142).
export const MAX_VISIBLE_WORDS = 1500;

/**
 * The tail of the conversation that fits under a word budget, with the first
 * shown item cut to the budget when a single turn is longer than it. Only the
 * words actually shown are read, so a long turn is not materialised to discard
 * most of it. `trimmed` says whether anything was left out.
 */
export function visibleConversation(
  state: TranscriptState,
  maxWords = MAX_VISIBLE_WORDS,
): { items: ConversationItem[]; trimmed: boolean } {
  const items: ConversationItem[] = [];
  let first = state.turns.length;
  let words = 0;
  let trimmed = false;
  while (first > 0) {
    const turn = state.turns[first - 1]!;
    const length = turn.end - turn.start;
    if (words + length > maxWords) {
      const keep = maxWords - words;
      if (keep > 0) {
        items.push({
          speaker: turn.speaker,
          words: state.speakers[turn.speaker]!.range(turn.end - keep, turn.end),
          openWord: "",
          gap: false,
          corrected: false,
        });
        first -= 1;
      }
      trimmed = true;
      break;
    }
    items.push({
      speaker: turn.speaker,
      words: turnWords(state, turn),
      openWord: "",
      gap: false,
      corrected: false,
    });
    words += length;
    first -= 1;
  }
  items.reverse();
  for (const [speaker, entry] of Object.entries(state.speakers)) {
    if (!entry.openWord && !entry.gap && !entry.corrected) continue;
    let latest = items.findLast((item) => item.speaker === speaker);
    if (!latest) {
      latest = {
        speaker,
        words: [],
        openWord: "",
        gap: false,
        corrected: false,
      };
      items.push(latest);
    }
    latest.openWord = entry.openWord;
    latest.gap = entry.gap;
    latest.corrected = entry.corrected;
  }
  return { items, trimmed: trimmed || first > 0 };
}

/** Recent client-observed audio lead over a partial's processed audio position. */
export function observedLag(
  sentAudioSeconds: number,
  audioEndSeconds: number,
): number {
  return Math.max(0, sentAudioSeconds - audioEndSeconds);
}

export function rollingAverage(values: number[]): number | undefined {
  return values.length
    ? values.reduce((total, value) => total + value, 0) / values.length
    : undefined;
}
