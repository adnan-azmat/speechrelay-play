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

/**
 * A run of one speaker's committed words, `[start, end)`, in arrival order.
 * `from` and `to` are the session audio positions (`audio_end_s`) of the
 * partials that started and last extended it.
 */
export type Turn = {
  speaker: string;
  start: number;
  end: number;
  from: number;
  to: number;
};

export type TranscriptState = {
  speakers: Record<string, SpeakerTranscript>;
  turns: Turn[];
  /** The latest `audio_end_s` seen; a final's missing tail is placed here. */
  audioEnd: number;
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
  audioEnd: 0,
});

const emptySpeaker = (): SpeakerTranscript =>
  new SpeakerTranscript(WordBuffer.empty(), "", 0, false, false);

/** Words the worker could not attribute to one speaker (HEAT4, #251). */
export const UNKNOWN_SPEAKER = "unknown";

function validSpeaker(speaker: string): boolean {
  return speaker === UNKNOWN_SPEAKER || /^speaker_[0-7]$/.test(speaker);
}

// A speaker whose unfinished word arrives after someone else has spoken gets an
// empty turn where that word arrived (#295). It holds the word's place in the
// conversation, and the speaker's next committed words fill it there instead of
// the word sitting on their earlier, settled turn. A speaker has at most one,
// always their latest turn.
function pendingIndex(turns: Turn[], speaker: string): number {
  const index = turns.findLastIndex((turn) => turn.speaker === speaker);
  return index >= 0 && turns[index]!.start === turns[index]!.end ? index : -1;
}

const withoutPending = (turns: Turn[], speaker: string): Turn[] => {
  const index = pendingIndex(turns, speaker);
  return index < 0
    ? turns
    : [...turns.slice(0, index), ...turns.slice(index + 1)];
};

// Words that continue the latest turn, or fill the speaker's empty turn,
// extend it; anything else starts a new turn, so the list keeps the order in
// which speakers' words arrived.
function withWords(
  turns: Turn[],
  speaker: string,
  start: number,
  end: number,
  at: number,
): Turn[] {
  if (end <= start) return turns;
  const pending = pendingIndex(turns, speaker);
  if (pending >= 0)
    return turns.map((turn, index) =>
      index === pending ? { ...turn, end, to: at } : turn,
    );
  const last = turns.at(-1);
  if (last?.speaker === speaker && last.end === start)
    return [...turns.slice(0, -1), { ...last, end, to: at }];
  return [...turns, { speaker, start, end, from: at, to: at }];
}

// Where a speaker's unfinished word belongs once their committed words are
// placed: on their latest turn while nobody has spoken since, otherwise on an
// empty turn at the end. Clearing the word removes an empty turn.
function withOpenWord(
  turns: Turn[],
  speaker: string,
  length: number,
  openWord: string,
  at: number,
): Turn[] {
  if (!openWord) return withoutPending(turns, speaker);
  if (pendingIndex(turns, speaker) >= 0 || turns.at(-1)?.speaker === speaker)
    return turns;
  return [...turns, { speaker, start: length, end: length, from: at, to: at }];
}

export function applyPartial(
  state: TranscriptState,
  event: PartialTranscript,
): TranscriptState {
  if (!validSpeaker(event.speaker)) return state;
  const prior = state.speakers[event.speaker] ?? emptySpeaker();
  if (event.revision <= prior.revision || prior.gap) return state;

  // A partial without a usable position is placed at the latest one seen.
  const at = Number.isFinite(event.audio_end_s)
    ? event.audio_end_s
    : state.audioEnd;
  const audioEnd = Math.max(state.audioEnd, at);
  if (event.stable_prefix_words !== prior.length)
    return {
      ...state,
      audioEnd,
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
    turns: withOpenWord(
      withWords(state.turns, event.speaker, prior.length, next.length, at),
      event.speaker,
      next.length,
      next.openWord,
      at,
    ),
    audioEnd,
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
  // A disagreeing final rewrites the speaker's turns, so an empty turn holding
  // an unfinished word is dropped first; an agreeing one fills it in place.
  let turns = state.turns;
  if (!agrees)
    turns = withoutPending(turns, event.speaker).flatMap((turn) =>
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
    turns: withoutPending(
      withWords(turns, event.speaker, covered, words.length, state.audioEnd),
      event.speaker,
    ),
    audioEnd: state.audioEnd,
  };
}

/** Whether any speaker has text worth keeping, settled or still in flight. */
export function hasText(state: TranscriptState): boolean {
  return Object.values(state.speakers).some(
    (speaker) => speaker.length > 0 || speaker.openWord !== "",
  );
}

/** Whether any speaker's unfinished word is on screen now. */
export function hasOpenWord(state: TranscriptState): boolean {
  return Object.values(state.speakers).some((speaker) => speaker.openWord);
}

export type ConversationItem = {
  speaker: string;
  words: string[];
  /** Set on a speaker's latest item only. */
  openWord: string;
  gap: boolean;
  corrected: boolean;
};

/**
 * One step of the conversation: a single speaker's turn, or, while two or
 * more people talk at once, one lane per speaker (owner, #252). Lanes are in
 * the order their speakers first spoke in the stretch; nothing is merged or
 * reordered within a speaker.
 */
export type ConversationBlock = {
  overlap: boolean;
  items: ConversationItem[];
};

// Interface choices, not measurements (#252). HEAT4 publishes committed words
// in batches per speaker, one batch per 0.64 s of audio in the saved traces,
// so overlapping speakers alternate into one-word turns. Turns that follow
// each other within just over two such steps belong to one stretch; a stretch
// is shown as lanes only when a speaker comes back after someone else spoke,
// which a plain exchange of turns never does. A turn of fifteen or more words
// is a turn of its own even inside a busy stretch, so a long answer followed
// by a quick reply is not read as overlap. On the two saved sessions this
// leaves at most one one-word turn outside the lanes.
export const OVERLAP_GAP_S = 1.3;
export const SOLO_TURN_WORDS = 15;

function interleaved(run: readonly Turn[]): boolean {
  const earlier = new Set<string>();
  for (let index = 2; index < run.length; index++) {
    earlier.add(run[index - 2]!.speaker);
    const speaker = run[index]!.speaker;
    if (speaker !== run[index - 1]!.speaker && earlier.has(speaker))
      return true;
  }
  return false;
}

/** Turns grouped into single turns and overlapping stretches, in order. */
export function groupTurns(
  turns: readonly Turn[],
): { overlap: boolean; turns: Turn[] }[] {
  const groups: { overlap: boolean; turns: Turn[] }[] = [];
  let run: Turn[] = [];
  const flush = () => {
    if (interleaved(run)) groups.push({ overlap: true, turns: run });
    else for (const turn of run) groups.push({ overlap: false, turns: [turn] });
    run = [];
  };
  for (const turn of turns) {
    const solo = turn.end - turn.start >= SOLO_TURN_WORDS;
    const last = run.at(-1);
    if (last && (solo || turn.from - last.to > OVERLAP_GAP_S)) flush();
    if (solo) groups.push({ overlap: false, turns: [turn] });
    else run.push(turn);
  }
  flush();
  return groups;
}

// A turn object is replaced only when that turn changes, so its words can be
// read once and reused by React's memoised lane (#142). A lane is keyed on
// its speaker's last turn in the stretch and reused while its turns are the
// same objects.
const wordsByTurn = new WeakMap<Turn, string[]>();
const wordsByLane = new WeakMap<Turn, { turns: Turn[]; words: string[] }>();

function turnWords(state: TranscriptState, turn: Turn): string[] {
  let words = wordsByTurn.get(turn);
  if (!words) {
    words = state.speakers[turn.speaker]!.range(turn.start, turn.end);
    wordsByTurn.set(turn, words);
  }
  return words;
}

function laneWords(state: TranscriptState, turns: Turn[]): string[] {
  if (turns.length === 1) return turnWords(state, turns[0]!);
  const cached = wordsByLane.get(turns.at(-1)!);
  if (
    cached?.turns.length === turns.length &&
    cached.turns.every((turn, index) => turn === turns[index])
  )
    return cached.words;
  const words = turns.flatMap((turn) => turnWords(state, turn));
  wordsByLane.set(turns.at(-1)!, { turns, words });
  return words;
}

const item = (speaker: string, words: string[]): ConversationItem => ({
  speaker,
  words,
  openWord: "",
  gap: false,
  corrected: false,
});

function blocksOf(
  state: TranscriptState,
  turns: readonly Turn[],
  tail = true,
): ConversationBlock[] {
  const blocks = groupTurns(turns).map(({ overlap, turns }) => {
    if (!overlap)
      return {
        overlap,
        items: [item(turns[0]!.speaker, turnWords(state, turns[0]!))],
      };
    const lanes = new Map<string, Turn[]>();
    for (const turn of turns)
      lanes.set(turn.speaker, [...(lanes.get(turn.speaker) ?? []), turn]);
    return {
      overlap,
      items: [...lanes].map(([speaker, own]) =>
        item(speaker, laneWords(state, own)),
      ),
    };
  });
  // In-flight words and notes belong at the end of the conversation, so a
  // window that stops short of it leaves them out.
  if (!tail) return blocks;
  // Each speaker's in-flight word and notes go on that speaker's latest item;
  // a speaker with none yet gets a turn at the end.
  for (const [speaker, entry] of Object.entries(state.speakers)) {
    if (!entry.openWord && !entry.gap && !entry.corrected) continue;
    let latest = blocks
      .findLast((block) => block.items.some((each) => each.speaker === speaker))
      ?.items.find((each) => each.speaker === speaker);
    if (!latest) {
      latest = item(speaker, []);
      blocks.push({ overlap: false, items: [latest] });
    }
    latest.openWord = entry.openWord;
    latest.gap = entry.gap;
    latest.corrected = entry.corrected;
  }
  return blocks;
}

/** The whole transcript as a reader follows it, for copy and download. */
export function conversation(state: TranscriptState): ConversationBlock[] {
  return blocksOf(state, state.turns);
}

// Enough words to fill several screens. A long session keeps only this tail in
// the DOM; copy and download still read the whole transcript (#142).
export const MAX_VISIBLE_WORDS = 1500;

/** Where a window of the conversation begins: a speaker's word position. */
export type WindowStart = { speaker: string; word: number };

export type VisibleConversation = {
  blocks: ConversationBlock[];
  /** Whether earlier words were left out. */
  trimmed: boolean;
  start: WindowStart | undefined;
};

function windowOf(
  state: TranscriptState,
  turns: Turn[],
  trimmed: boolean,
  tail: boolean,
): VisibleConversation {
  const first = turns[0];
  return {
    blocks: blocksOf(state, turns, tail),
    trimmed,
    start: first && { speaker: first.speaker, word: first.start },
  };
}

/**
 * The tail of the conversation that fits under a word budget, with the first
 * shown turn cut to the budget when a single turn is longer than it. Only the
 * words actually shown are read, so a long turn is not materialised to discard
 * most of it. The stretch at the cut is grouped from the turns shown, so it
 * can differ from the full export.
 *
 * With `from`, the window instead begins where an earlier window began and
 * runs forward under the same budget (#296). A reader who has scrolled back
 * keeps every word above them while new words arrive; the window reaches the
 * newest words only while they still fit. A start that no longer exists, as
 * after a final that rewrote the speaker's words, falls back to the tail.
 */
export function visibleConversation(
  state: TranscriptState,
  maxWords = MAX_VISIBLE_WORDS,
  from?: WindowStart,
): VisibleConversation {
  const turns = state.turns;
  const anchor = from
    ? turns.findIndex(
        (turn) =>
          turn.speaker === from.speaker &&
          turn.start <= from.word &&
          (from.word < turn.end || from.word === turn.start),
      )
    : -1;
  if (anchor >= 0) {
    const shown: Turn[] = [];
    let words = 0;
    let index = anchor;
    for (; index < turns.length && words < maxWords; index++) {
      const turn = turns[index]!;
      const start = index === anchor ? from!.word : turn.start;
      const end = Math.min(turn.end, start + maxWords - words);
      shown.push(
        start === turn.start && end === turn.end
          ? turn
          : { ...turn, start, end },
      );
      words += end - start;
      if (end < turn.end) break;
    }
    const tail = index >= turns.length;
    return windowOf(
      state,
      shown,
      anchor > 0 || from!.word > turns[anchor]!.start,
      tail,
    );
  }
  let first = turns.length;
  let words = 0;
  let cut: Turn | undefined;
  while (first > 0) {
    const turn = turns[first - 1]!;
    const length = turn.end - turn.start;
    if (words + length > maxWords) {
      const keep = maxWords - words;
      if (keep > 0) cut = { ...turn, start: turn.end - keep };
      break;
    }
    words += length;
    first -= 1;
  }
  const shown = turns.slice(first);
  return windowOf(state, cut ? [cut, ...shown] : shown, first > 0, true);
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
