import { PLAYGROUND_TALK_STEP } from "@/lib/speakers";
import { UNKNOWN_SPEAKER } from "@/lib/transcript";
export const START_TIMEOUT =
  "We could not finish starting the session. Check your connection and try again.";
export const ACCOUNT_CHECK_FAILED =
  "We could not check whether you are signed in. Try again.";

export const FLEET_DOWN_TITLE =
  "The transcription service is unavailable right now.";
export const FLEET_DOWN_DETAIL =
  "We could not reach the service. You can try again later.";
export const FLEET_DOWN_COUNTED =
  "Your visit has been counted. That is how we decide when to keep the service running.";
export const REFUSED_RETRY_STOPPED =
  "Trying again has stopped after several refused attempts. Reload the page when you want to try again.";
// A failed or refused session can leave text on screen; the action that throws
// it away says so, where "Try again" would hide the loss (#146).
export const CLEAR_AND_START_OVER = "Clear transcript and start over";
export const AT_CAPACITY_TITLE = "All sessions are busy";
export const AT_CAPACITY_DETAIL =
  "All sessions are busy right now, so this session was not started. Capacity is limited; please try again later.";

export const SIGN_IN_TITLE = "Sign in to try the playground";
export const SIGN_IN_DETAIL =
  "The playground is free, and it needs a SpeechRelay account. Sign in with Google or GitHub, and you will come back here ready to start.";
export const SIGN_IN_ACTION = "Sign in with Google or GitHub";
export const SIGN_IN_TO_START = "Sign in with Google or GitHub to start.";

export const HOW_IT_WORKS_STEPS = [
  "Sign in with Google or GitHub. The playground is free, and each account has a limited amount of free use.",
  "Press Start microphone and allow your browser to use your microphone.",
  PLAYGROUND_TALK_STEP,
  "Press Finish session for the final transcript, then copy or download it.",
];
// Keep in step with the privacy policy and the docs' retention page (#107).
export const HOW_IT_WORKS_AUDIO =
  "Your audio is sent to SpeechRelay to transcribe it. The audio and transcript are kept in your account for 30 days unless you choose a different period or turn storage off in your dashboard, where you can also delete them at any time. Tell anyone else you record.";
// The service transcribes English only (DECISIONS 2026-09-25, docs Limits);
// the Prepare view says so before Start, signed in or out (#309).
export const LANGUAGE_NOTE = "Speech is transcribed in English only.";
export const AVAILABILITY_NOTE =
  "The playground has limited availability, so a session may be refused.";

// What the status line says while a session can be started or is running. The
// phase names are the code's; a visitor reads these sentences instead (#147).
export const PHASE_STATUS = {
  idle: "When you press Start microphone, your browser asks to use your microphone so SpeechRelay can hear the conversation.",
  signedOut: "Sign in with Google or GitHub to start a session.",
  checking:
    "Checking that you are signed in and that the playground is available.",
  "requesting mic":
    "Waiting for you to allow microphone access in your browser.",
  connecting: "Connecting to SpeechRelay.",
  streaming: "Listening. Talk, and the transcript appears below.",
  silent:
    "Listening, but no sound is reaching SpeechRelay from your microphone. Check that it is not muted and that the right microphone is selected in your browser or system settings.",
  finishing: "Finishing the session and waiting for the final transcript.",
  // `drain.notice` carries no deadline, so the copy gives none (#247).
  draining:
    "The service is restarting, so this session will end shortly. Press Finish session to end it now and keep what has been transcribed so far.",
};
// A completion the visitor did not ask for: the worker drained, hit the
// allowance or timed out. Its transcript can stop mid-sentence (#247).
export const ENDED_EARLY_TITLE = "Session ended early";
export const ENDED_EARLY_DETAIL =
  "The service ended this session before you finished it, so the transcript may stop mid-sentence.";
export const DRAINED_NEXT_STEP =
  "You can start a new session; it may be refused until the service is back.";
// Shared by the token route's refusal and the account line shown before Start
// (#226), so a spent allowance reads the same wherever it is found.
export const EXHAUSTED_TITLE = "You have used all of your free playground time";
export const EXHAUSTED_DETAIL =
  "This account's free playground allowance is used up. Signing in again will not add more.";
export const LEVEL_SOUND = "Hearing sound";
export const LEVEL_QUIET = "Quiet";

// `retryable: false` withdraws "Try again"; left out, the panel offers it.
export type Failure = { title: string; detail: string; retryable?: boolean };

/**
 * A worker `error` frame whose code is not about capacity: `forbidden`,
 * `validation`, `internal` and any code added later (#241). Before
 * `session.accepted` the worker had not created a session, so nothing was
 * recorded. `retryable` is the frame's own: the worker marks a refusal that
 * the same request would meet again as not retryable, and a new page load is
 * then the way to a fresh token and request.
 */
export function workerRefusal(
  code: string,
  accepted: boolean,
  retryable: boolean,
): Failure {
  const next = retryable
    ? "Try again."
    : code === "internal"
      ? "Reload the page and try again in a few minutes."
      : "Reload the page to start a new session.";
  const cause =
    code === "internal"
      ? "The service had a problem"
      : "The service did not accept a request from this page";
  return accepted
    ? {
        title: "The session was stopped",
        detail: `${cause}, so it stopped this session. ${next}`,
        retryable,
      }
    : {
        title: "The session could not start",
        detail: `${cause}, so the session did not start and nothing was recorded. ${next}`,
        retryable,
      };
}

export const CONNECTION_FAILED: Failure = {
  title: "The connection could not be established.",
  detail:
    "The session did not start. Check your connection and try again later.",
};

// getUserMedia names its failures; each gets the fix that applies to it, so a
// denied permission, a missing device and a busy device read differently.
export function microphoneFailure(error: unknown): Failure {
  const name = error instanceof Error ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError")
    return {
      title: "Microphone permission was not given",
      detail:
        "Your browser did not let this page use the microphone. Allow microphone access for this site in the address bar or your browser settings, then try again.",
    };
  if (name === "NotFoundError" || name === "OverconstrainedError")
    return {
      title: "No microphone found",
      detail:
        "Your browser found no microphone to use. Connect or turn on a microphone, check that your system recognises it, then try again.",
    };
  if (name === "NotReadableError" || name === "AbortError")
    return {
      title: "The microphone could not be started",
      detail:
        "Your microphone is there but could not be started, often because another app is using it. Close other apps that use the microphone, then try again.",
    };
  return {
    title: "This browser cannot use the microphone here",
    detail:
      "This page could not reach a microphone in this browser. Try again in another up-to-date browser.",
  };
}

// An input that ends does not come back by itself, unlike one that is muted
// and only goes quiet (#306). Before the session starts nothing was
// transcribed; once it runs, the page finishes it with what was heard.
export const INPUT_ENDED_TITLE = "The microphone stopped";
export const INPUT_ENDED_DETAIL =
  "It stopped sending audio, so SpeechRelay finished the session with what it had already heard.";
export const INPUT_ENDED_BEFORE_START: Failure = {
  title: INPUT_ENDED_TITLE,
  detail:
    "It stopped before the session started, so nothing was transcribed. Check that it is connected and allowed for this site, then start again.",
};

export const AUDIO_PROCESSING_FAILURE: Failure = {
  title: "Audio processing could not start",
  detail:
    "Your microphone was allowed, but this browser could not start processing its audio. Reload the page and try again, or use another up-to-date browser.",
};
export const SPEAKER_STATUS_LABEL = {
  candidate: "Voice detected",
  admitted: "Has its own track",
  suppressed: "Not given its own track",
};
export const DELAY_LABEL =
  "Delay behind the speaker, observed in this session, in this browser:";
export const DELAY_PENDING = "shown once your first words are transcribed";
// The live-session strip (#188): a short state word, the elapsed time from the
// local clock, and the level meter as supporting evidence. The long silent
// explanation stays in the announced status line.
export const SESSION_STATE_LISTENING = "Listening";
export const SESSION_STATE_NO_SOUND = "No sound reaching SpeechRelay";
export const SESSION_DETAILS_LABEL = "Session details";
export const SESSION_LENGTH_LABEL = "Session length:";

/** A duration as mm:ss. Minutes are not capped: a long session shows 123:45. */
export function formatDuration(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}
export const EMPTY_TRANSCRIPT =
  "The transcript appears here once you start talking, in the order people speak.";
export const TRANSCRIPT_GAP =
  "Some words were missed here; the final transcript will fill them in.";
// Screen readers and copied text cannot see italics or a highlight, so the
// in-flight word and SpeechRelay's own notes are marked in words (#161).
export const OPEN_WORD_NOTE = "(last word still being transcribed)";
export const TRANSCRIPT_NOTE_PREFIX = "Note from SpeechRelay:";
export const TRANSCRIPT_HEADING = "Transcript";
export const OPEN_WORD_SAMPLE = "Slanted, underlined words";
export const OPEN_WORD_LEGEND = "are still being transcribed and may change.";
export const TRANSCRIPT_CORRECTED =
  "The final transcript changed some of this speaker's earlier words.";
export const JUMP_TO_LATEST = "Jump to latest words";
// Heads a stretch where two or more people talked at once and each speaker's
// words are shown in their own lane (#252). The export uses it too.
export const OVERLAP_LABEL = "Speaking at the same time";
// What a session that stopped waiting for its final transcript says (#201). It
// never claims the transcript is complete, because it is not known to be.
export const FINISH_TIMEOUT_TITLE = "The final transcript did not arrive";
export const FINISH_TIMEOUT_DETAIL =
  "SpeechRelay stopped waiting for the final transcript, so this session is over. What was transcribed before then is below; copy or download it to keep it.";
// Shown with the transcript whenever the session ended without SpeechRelay
// confirming the final text, so every ending answers "is this all of it?".
export const TRANSCRIPT_UNCONFIRMED =
  "This session ended before SpeechRelay confirmed the final transcript. The text shown may not include everything that was said.";
// A copied or downloaded transcript is read by people who never saw the page,
// so it carries the same answer as a note ahead of the speech (#297).
export const EXPORT_SO_FAR =
  "The session was still running when this was exported, so this is the transcript so far.";
export const EXPORT_UNCONFIRMED =
  "This session ended before SpeechRelay confirmed the final transcript, so this text may not include everything that was said.";
export const EXPORT_ENDED_EARLY =
  "The service ended this session before it was finished, so the transcript may stop mid-sentence.";
// The visitor's own Stop is not a confirmed completion (#297).
export const STOPPED_TITLE = "Session stopped";
export const STOPPED_DETAIL =
  "You stopped the session before SpeechRelay sent the final transcript.";
// Until session storage ships (#99), a transcript exists only in this tab.
// The words name the dashboard's Recordings page, where the copy appears.
export const TRANSCRIPT_KEPT =
  "A copy is kept in your account. It appears in Recordings a few minutes after the session ends.";
export const TRANSCRIPT_NOT_SAVED =
  "Not saved. Download this transcript before you leave — it is the only copy.";
// #189: after a session the visitor has a transcript and no clear next step,
// and the dashboard is where their account is.
export const OPEN_DASHBOARD = "Open dashboard";
// Offered only when this session was recorded; the page lists every saved
// session, so the link carries no session id (#189).
export const VIEW_IN_HISTORY = "Open Recordings";
// The conversation shows only recent turns so a long session does not grow the
// DOM without bound; copy and download still carry the whole transcript (#142).
export const TRANSCRIPT_TRIMMED =
  "Earlier words are not shown here. Copy or download the transcript to read all of it.";
// While the session is running the text can still grow, so the export actions
// say what they copy (#176). They keep the same names once it has ended.
export const COPY_TRANSCRIPT = "Copy transcript";
export const DOWNLOAD_TRANSCRIPT = "Download transcript";
export const COPY_TRANSCRIPT_SO_FAR = "Copy transcript so far";
export const DOWNLOAD_TRANSCRIPT_SO_FAR = "Download transcript so far";
export const RESULT_COPIED = "Transcript copied.";
export const RESULT_COPY_UNAVAILABLE = "Copy is not available in this browser.";
export const RESULT_DOWNLOAD_STARTED =
  "Transcript download started: speechrelay-transcript.txt.";
export const RESULT_DOWNLOAD_UNAVAILABLE =
  "Download is not available in this browser.";
// A session that completes with no words is not a failure and should not read
// like one: nothing went wrong, no speech was heard (#176). The second
// sentence is #164's silence advice, because it is the commonest cause.
export const NO_SPEECH_TITLE = "No speech was transcribed";
export const NO_SPEECH_DETAIL =
  "SpeechRelay was listening but did not transcribe any words. If you were speaking, check that your microphone is not muted and that the right microphone is selected in your browser or system settings.";

/** "speaker_0" is the protocol's slot name; visitors count from one. */
export function speakerName(speaker: string): string {
  if (speaker === UNKNOWN_SPEAKER) return "Unknown speaker";
  return `Speaker ${Number(speaker.slice("speaker_".length)) + 1}`;
}

export function grantLimitMessage(): string {
  return "You have used all of today's playground sessions. Please try again tomorrow.";
}

export function terminalMessage(
  code: number | "overload" | "not_ready",
  draining: boolean,
): string {
  if (draining && code === 1001)
    return `The service is restarting and ended this session. ${DRAINED_NEXT_STEP}`;
  if (code === 1006)
    return "Connection lost. Your session cannot be resumed; please start another.";
  if (code === 402) return "This account is out of credit.";
  if (code === 401 || code === 403) return "Sign in to try the playground.";
  if (code === "not_ready")
    return "The service is starting up. Please try again in a moment.";
  if (code === "overload") return terminalMessage(503, draining);
  if (code === 503 || code === 1013) return AT_CAPACITY_DETAIL;
  // Plain-language recovery first; the close code, when it is kept at all, is
  // a footnote at the end (#176).
  return `The session ended before its final transcript arrived, so it may not be complete. Start another session to try again. (Code ${code}.)`;
}

export type ClosePhase = "at capacity" | "sign in" | "error";
export type CloseOutcome = { phase: ClosePhase; message: string } | null;

/**
 * What a WebSocket close should change on screen, or null for "change
 * nothing".
 *
 * The worker refuses a session by ACCEPTING the socket, sending an error
 * event, and only then closing (dicon_serve/service/app.py). The error event
 * therefore arrives first and has already said something specific and true;
 * a close that overwrote it replaced "all sessions are busy" with a generic
 * "the session ended", which is why `refused` short-circuits here.
 */
/**
 * An abnormal close before acceptance means startup failed, but cannot tell
 * whether the cause was the service or the visitor's connection.
 */
export function neverReached(
  code: number,
  accepted: boolean,
  state: { terminal: boolean; refused: boolean },
): boolean {
  if (state.terminal || state.refused) return false;
  return code === 1006 && !accepted;
}

export function closeOutcome(
  code: number,
  draining: boolean,
  state: { terminal: boolean; refused: boolean },
): CloseOutcome {
  if (state.terminal || state.refused) return null;
  if (code === 1013)
    return { phase: "at capacity", message: AT_CAPACITY_DETAIL };
  return {
    phase: code === 401 || code === 403 ? "sign in" : "error",
    message: terminalMessage(code, draining),
  };
}

export type TokenFailureKind =
  | "auth"
  | "unverified"
  | "exhausted"
  | "throttled"
  | "busy"
  | "unavailable"
  | "unknown";

export type TokenFailure = {
  kind: TokenFailureKind;
  title: string;
  detail: string;
  /** Whether trying the same request again could plausibly succeed. */
  retryable: boolean;
  /** Whether to offer the dashboard sign-in link. */
  signIn: boolean;
};

// signIn is false for exhausted and throttled because a user whose allowance
// is spent gains nothing by signing in again, and offering the link is what
// turns a refusal into a loop.
export function tokenFailure(
  status: number,
  code?: string,
): TokenFailure | null {
  if (status < 400) return null;
  if (status === 401)
    return {
      kind: "auth",
      title: SIGN_IN_TITLE,
      detail: SIGN_IN_DETAIL,
      retryable: false,
      signIn: true,
    };
  if (status === 403 && code === "playground_lifetime_exhausted")
    return {
      kind: "exhausted",
      title: EXHAUSTED_TITLE,
      detail: EXHAUSTED_DETAIL,
      retryable: false,
      signIn: false,
    };
  if (status === 403 && code === "playground_account_unverified")
    return {
      kind: "unverified",
      title: "Link a Google or GitHub account",
      detail:
        "Playground access requires signing in with Google or GitHub, so free time can be counted against one account.",
      retryable: false,
      signIn: true,
    };
  if (status === 403 && code === "no_organization")
    return {
      kind: "unavailable",
      title: "The playground is not available",
      detail: "The playground is not accepting sessions at the moment.",
      retryable: false,
      signIn: false,
    };
  if (status === 404)
    return {
      kind: "unavailable",
      title: "The playground is not available",
      detail: "The playground is not accepting sessions at the moment.",
      retryable: false,
      signIn: false,
    };
  if (status === 429)
    return {
      kind: "throttled",
      title: "You have used today's playground sessions",
      // Call grantLimitMessage() so the two copies can never drift.
      detail: grantLimitMessage(),
      retryable: false,
      signIn: false,
    };
  if (status === 500 && code === "configuration_error")
    return {
      kind: "unavailable",
      title: "The playground is not available",
      detail: "The playground is not accepting sessions at the moment.",
      retryable: false,
      signIn: false,
    };
  if (status >= 500)
    return {
      kind: "busy",
      title: "The playground could not start a session",
      detail:
        "The playground could not start a session just now. Please try again.",
      retryable: true,
      signIn: false,
    };
  return {
    kind: "unknown",
    title: "Unable to continue",
    detail:
      "The playground could not start a session, and the reason was not one we recognise.",
    retryable: false,
    signIn: false,
  };
}

export function quotaWarningMessage(graceRemainingSeconds: number): string {
  const remaining = Number.isNaN(graceRemainingSeconds)
    ? 0
    : Math.max(0, Math.round(graceRemainingSeconds));
  return `This session has used its free audio allowance and will stop in about ${remaining} s.`;
}
