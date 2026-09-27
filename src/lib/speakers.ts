// Next replaces this explicit public env access at build time. The default is
// the served HEAT4 limit (owner, 2026-09-27): eight speakers, four at once.
const configuredSpeakers = process.env.NEXT_PUBLIC_PLAYGROUND_MAX_SPEAKERS;
export const PLAYGROUND_MAX_SPEAKERS = /^[1-8]$/.test(configuredSpeakers ?? "")
  ? Number(configuredSpeakers)
  : 8;
// The worker transcribes at most four voices at the same moment.
export const PLAYGROUND_SIMULTANEOUS_SPEAKERS = Math.min(
  PLAYGROUND_MAX_SPEAKERS,
  4,
);
const NUMBER_WORDS = [
  "zero",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
];
const max = PLAYGROUND_MAX_SPEAKERS;
const simultaneous = PLAYGROUND_SIMULTANEOUS_SPEAKERS;
const title = NUMBER_WORDS[max]!;
export const PLAYGROUND_LIMIT_TITLE = `${title[0]!.toUpperCase()}${title.slice(1)}-speaker playground`;
// At eight this is the owner-approved consent wording (DECISIONS 2026-09-27):
// "This playground handles up to eight speakers per session, four at a time."
export const PLAYGROUND_CAPACITY_SENTENCE = `This playground handles ${
  max === 1
    ? "one speaker per session"
    : max > simultaneous
      ? `up to ${NUMBER_WORDS[max]} speakers per session, ${NUMBER_WORDS[simultaneous]} at a time`
      : `up to ${NUMBER_WORDS[max]} speakers per session`
}.`;
// What a visitor does with the others in the room; one speaker talks alone.
const others =
  max === 2
    ? "one other person"
    : `up to ${NUMBER_WORDS[max - 1]} other people`;
export const PLAYGROUND_TALK_WITH = max === 1 ? "talk" : `talk with ${others}`;
export const PLAYGROUND_TALK_STEP =
  max === 1
    ? "Talk. The transcript appears as you speak."
    : `Talk, alone or with ${others}. The transcript appears as you speak, separated by speaker.`;
// One speaker has no overlap to describe.
export const PLAYGROUND_OVERLAP_SENTENCE =
  max > 1
    ? `When more than ${NUMBER_WORDS[simultaneous]} people talk at the same moment, SpeechRelay separates ${NUMBER_WORDS[simultaneous]} voices; extra voices are not given their own track.`
    : "";
