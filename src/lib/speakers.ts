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
  "",
  "One",
  "Two",
  "Three",
  "Four",
  "Five",
  "Six",
  "Seven",
  "Eight",
];
export const PLAYGROUND_LIMIT_TITLE = `${NUMBER_WORDS[PLAYGROUND_MAX_SPEAKERS]}-speaker playground`;
export const PLAYGROUND_OTHERS =
  PLAYGROUND_MAX_SPEAKERS === 2
    ? "one other person"
    : `up to ${PLAYGROUND_MAX_SPEAKERS - 1} other people`;
