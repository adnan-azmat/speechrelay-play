export const MAX_SPEAKERS = 4;

export type SpeakerTranscript = {
  committed: string[];
  openWord: string;
  revision: number;
  gap: boolean;
  /** The final text disagreed with words already shown for this speaker. */
  corrected: boolean;
};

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

const emptySpeaker = (): SpeakerTranscript => ({
  committed: [],
  openWord: "",
  revision: 0,
  gap: false,
  corrected: false,
});

function validSpeaker(speaker: string): boolean {
  return /^speaker_[0-3]$/.test(speaker);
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

  if (event.stable_prefix_words !== prior.committed.length)
    return {
      ...state,
      speakers: {
        ...state.speakers,
        [event.speaker]: { ...prior, revision: event.revision, gap: true },
      },
    };
  const committed = [...prior.committed, ...event.appended];
  return {
    speakers: {
      ...state.speakers,
      [event.speaker]: {
        ...prior,
        committed,
        openWord: event.open_word,
        revision: event.revision,
      },
    },
    turns: withWords(
      state.turns,
      event.speaker,
      prior.committed.length,
      committed.length,
    ),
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
  const agrees = prior.committed.every((word, index) => words[index] === word);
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
    ? prior.committed.length
    : Math.max(
        0,
        ...turns
          .filter((turn) => turn.speaker === event.speaker)
          .map((turn) => turn.end),
      );
  return {
    speakers: {
      ...state.speakers,
      [event.speaker]: {
        committed: words,
        openWord: "",
        revision: prior.revision,
        gap: false,
        corrected: prior.corrected || !agrees,
      },
    },
    turns: withWords(turns, event.speaker, covered, words.length),
  };
}

/** Whether any speaker has text worth keeping, settled or still in flight. */
export function hasText(state: TranscriptState): boolean {
  return Object.values(state.speakers).some(
    (speaker) => speaker.committed.length > 0 || speaker.openWord !== "",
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

/**
 * The transcript as a reader follows it: turns in order, with each speaker's
 * in-flight word and notes on that speaker's latest turn. A speaker with notes
 * or an in-flight word but no settled words yet gets an item at the end.
 */
export function conversation(state: TranscriptState): ConversationItem[] {
  const items: ConversationItem[] = state.turns.map((turn) => ({
    speaker: turn.speaker,
    words: state.speakers[turn.speaker]!.committed.slice(turn.start, turn.end),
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
