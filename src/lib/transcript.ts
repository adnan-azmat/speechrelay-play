export const MAX_SPEAKERS = 4;

export type SpeakerTranscript = {
  committed: string[];
  openWord: string;
  revision: number;
  gap: boolean;
};

export type TranscriptState = Record<string, SpeakerTranscript>;

export type PartialTranscript = {
  speaker: string;
  revision: number;
  stable_prefix_words: number;
  appended: string[];
  open_word: string;
  audio_end_s: number;
};

export type FinalTranscript = { speaker: string; text: string };

const emptySpeaker = (): SpeakerTranscript => ({
  committed: [],
  openWord: "",
  revision: 0,
  gap: false,
});

function validSpeaker(speaker: string): boolean {
  return /^speaker_[0-3]$/.test(speaker);
}

export function applyPartial(
  state: TranscriptState,
  event: PartialTranscript,
): TranscriptState {
  if (!validSpeaker(event.speaker)) return state;
  const prior = state[event.speaker] ?? emptySpeaker();
  if (event.revision <= prior.revision || prior.gap) return state;

  const next =
    event.stable_prefix_words === prior.committed.length
      ? {
          ...prior,
          committed: [...prior.committed, ...event.appended],
          openWord: event.open_word,
          revision: event.revision,
          gap: false,
        }
      : { ...prior, revision: event.revision, gap: true };
  return { ...state, [event.speaker]: next };
}

export function applyFinal(
  state: TranscriptState,
  event: FinalTranscript,
): TranscriptState {
  if (!validSpeaker(event.speaker)) return state;
  const prior = state[event.speaker] ?? emptySpeaker();
  const text = event.text.trim();
  return {
    ...state,
    [event.speaker]: {
      committed: text ? text.split(/\s+/) : [],
      openWord: "",
      revision: prior.revision,
      gap: false,
    },
  };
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
