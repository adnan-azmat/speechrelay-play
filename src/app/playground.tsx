"use client";

import {
  memo,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import {
  allowanceSpent,
  fetchAccount,
  remainingLabel,
  signInUrl,
  type Account,
} from "@/lib/account";
import { REQUEST_TIMEOUT_MS, withDeadline } from "@/lib/deadline";
import { LEVEL_STEPS, levelSteps, peakLevel } from "@/lib/level";
import { publishAccount } from "@/lib/account-store";
import { config, isConfigured } from "@/lib/config";
import { fetchFleetStatus, reportAttempt, type FleetState } from "@/lib/fleet";
import {
  ACCOUNT_CHECK_FAILED,
  EXHAUSTED_DETAIL,
  START_TIMEOUT,
  AT_CAPACITY_DETAIL,
  AT_CAPACITY_TITLE,
  AUDIO_PROCESSING_FAILURE,
  CLEAR_AND_START_OVER,
  COPY_TRANSCRIPT,
  COPY_TRANSCRIPT_SO_FAR,
  DELAY_LABEL,
  DELAY_PENDING,
  DOWNLOAD_TRANSCRIPT,
  DOWNLOAD_TRANSCRIPT_SO_FAR,
  EMPTY_TRANSCRIPT,
  FINISH_TIMEOUT_DETAIL,
  FINISH_TIMEOUT_TITLE,
  FLEET_DOWN_COUNTED,
  FLEET_DOWN_DETAIL,
  FLEET_DOWN_TITLE,
  LEVEL_QUIET,
  LEVEL_SOUND,
  NO_SPEECH_DETAIL,
  NO_SPEECH_TITLE,
  OPEN_DASHBOARD,
  VIEW_IN_HISTORY,
  OPEN_WORD_NOTE,
  PHASE_STATUS,
  REFUSED_RETRY_STOPPED,
  RESULT_COPIED,
  RESULT_COPY_UNAVAILABLE,
  RESULT_DOWNLOAD_STARTED,
  RESULT_DOWNLOAD_UNAVAILABLE,
  SESSION_DETAILS_LABEL,
  SESSION_LENGTH_LABEL,
  SESSION_STATE_LISTENING,
  SESSION_STATE_NO_SOUND,
  SIGN_IN_ACTION,
  SIGN_IN_DETAIL,
  SIGN_IN_TITLE,
  SPEAKER_STATUS_LABEL,
  JUMP_TO_LATEST,
  OVERLAP_LABEL,
  OPEN_WORD_LEGEND,
  OPEN_WORD_SAMPLE,
  TRANSCRIPT_CORRECTED,
  TRANSCRIPT_GAP,
  TRANSCRIPT_HEADING,
  TRANSCRIPT_NOTE_PREFIX,
  TRANSCRIPT_KEPT,
  TRANSCRIPT_NOT_SAVED,
  TRANSCRIPT_TRIMMED,
  TRANSCRIPT_UNCONFIRMED,
  DRAINED_NEXT_STEP,
  ENDED_EARLY_DETAIL,
  ENDED_EARLY_TITLE,
  EXPORT_ENDED_EARLY,
  EXPORT_SO_FAR,
  EXPORT_UNCONFIRMED,
  INPUT_ENDED_BEFORE_START,
  INPUT_ENDED_DETAIL,
  INPUT_ENDED_TITLE,
  STOPPED_DETAIL,
  STOPPED_TITLE,
  closeOutcome,
  formatDuration,
  neverReached,
  CONNECTION_FAILED,
  microphoneFailure,
  quotaWarningMessage,
  speakerName,
  terminalMessage,
  tokenFailure,
  workerRefusal,
  type Failure,
  type TokenFailure,
} from "@/lib/messages";
import type { SessionEvent, StreamSession } from "@/lib/session";
import {
  applyFinal,
  applyPartial,
  conversation,
  emptyTranscript,
  hasOpenWord,
  hasText,
  observedLag,
  rollingAverage,
  UNKNOWN_SPEAKER,
  MAX_VISIBLE_WORDS,
  visibleConversation,
  type ConversationItem,
  type TranscriptState,
  type WindowStart,
} from "@/lib/transcript";
import styles from "./page.module.css";

type Phase =
  | "idle"
  | "checking"
  | "requesting mic"
  | "connecting"
  | "streaming"
  | "finishing"
  | "done"
  | "unconfirmed"
  | "sign in"
  | "error"
  | "not configured"
  | "fleet down"
  | "at capacity";
type SpeakerStatus = "candidate" | "admitted" | "suppressed";
const MAX_TOKEN_ATTEMPTS = 3;
const LEVEL_TICK_MS = 100;
// An interface choice, not a measurement: a muted or disconnected input sends
// digital silence, which never lights the meter's first step (-60 dBFS). The
// wait is long enough that an ordinary pause between sentences is not flagged.
const SILENCE_WARNING_MS = 5000;
// How long the page waits for `session.completed` after Finish before it says
// so and stops (#201). The worker's own finalization is measured in seconds:
// the worst figure recorded is 10.11 s p99, from burst input at four sessions
// (dicon_serve/docs/AZURE_VALIDATION.md §7). Three times that leaves a slow but
// working finalization room to arrive, and still ends a wait that never will.
const FINISH_TIMEOUT_MS = 30_000;
// Each press that reaches the worker spends a token, and a refused grant is
// only released once its token expires (#154), so repeated presses against a
// full or stopped fleet stop offering "Try again" until the page is reloaded.
const MAX_REFUSED_PRESSES = 3;

// The session and the resampler are loaded when a capture starts, not at
// module scope, so the page's first-load JavaScript does not carry them
// (#151). The type is erased at build time.
type StreamSessionClass = (typeof import("@/lib/session"))["StreamSession"];

// How much of the session the transcript is: still growing, confirmed by the
// worker, cut short by the service, or ended without confirmation. The screen
// and every export take their completeness wording from this one answer
// (#201, #297).
export type Completeness =
  | "so far"
  | "confirmed"
  | "ended early"
  | "unconfirmed";
const EXPORT_NOTE: Record<Completeness, string> = {
  "so far": EXPORT_SO_FAR,
  confirmed: "",
  "ended early": EXPORT_ENDED_EARLY,
  unconfirmed: EXPORT_UNCONFIRMED,
};

// The copied and downloaded text follows the conversation in the order it was
// spoken, with the same marks the screen shows (#161, #165). A stretch where
// people talked at once is headed as such, then gives each speaker's lane in
// the order the screen shows them (#252). Anything short of a confirmed
// transcript says so first, as a SpeechRelay note rather than speech (#297).
export function serializeTranscript(
  transcript: TranscriptState,
  quotaWarning: string,
  completeness: Completeness,
): string {
  const itemText = (item: ConversationItem) =>
    [
      speakerName(item.speaker),
      [...item.words, item.openWord ? `${item.openWord} ${OPEN_WORD_NOTE}` : ""]
        .filter(Boolean)
        .join(" "),
      item.gap ? `${TRANSCRIPT_NOTE_PREFIX} ${TRANSCRIPT_GAP}` : "",
      item.corrected ? `${TRANSCRIPT_NOTE_PREFIX} ${TRANSCRIPT_CORRECTED}` : "",
    ]
      .filter(Boolean)
      .join("\n");
  const blocks = conversation(transcript).map((block) =>
    block.overlap
      ? [`${OVERLAP_LABEL}:`, ...block.items.map(itemText)].join("\n")
      : itemText(block.items[0]!),
  );
  const note = EXPORT_NOTE[completeness];
  return [
    note ? `${TRANSCRIPT_NOTE_PREFIX} ${note}` : "",
    ...blocks,
    quotaWarning,
  ]
    .filter(Boolean)
    .join("\n\n");
}

// The page is three views of one session flow (#314): Prepare before Start,
// Live while audio flows, and Result once a session has ended or left words
// behind. They are presentation only; the capture, socket and transcript
// belong to the component, so moving between views never remounts them.
export type PlaygroundView = "prepare" | "live" | "result";

export default function Playground({
  example,
  help,
}: {
  /** The server-rendered example conversation; part of Prepare only. */
  example?: ReactNode;
  /** Server-rendered explanations: shown in Prepare, folded away in Result
      so they stay reachable without sitting in the result's reading path,
      and hidden during capture. */
  help?: ReactNode;
} = {}) {
  const [phase, setPhase] = useState<Phase>(() =>
    isConfigured() ? "idle" : "not configured",
  );
  const [message, setMessage] = useState("");
  const [tokenFailureState, setTokenFailureState] =
    useState<TokenFailure | null>(null);
  const [tokenAttemptCount, setTokenAttemptCount] = useState(0);
  // The transcript and its observed delay move together on every partial, so
  // they are one state update rather than two re-renders (#142). The open-word
  // legend waits for an open word: the served HEAT4 engine never sends one, so
  // explaining slanted words up front promises something that never appears
  // (#321). Once shown it stays, so the legend does not flicker per word.
  const [stream, setStream] = useState<{
    transcript: TranscriptState;
    lag?: number;
    openWordShown?: boolean;
  }>(() => ({ transcript: emptyTranscript() }));
  const { transcript, lag, openWordShown } = stream;
  const [speakers, setSpeakers] = useState<Record<string, SpeakerStatus>>({});
  const [fleetState, setFleetState] = useState<FleetState>("unknown");
  const [fleetDownCounted, setFleetDownCounted] = useState(false);
  const [refusedPresses, setRefusedPresses] = useState(0);
  const [quotaWarning, setQuotaWarning] = useState("");
  // The note reports the outcome of a copy or a download, so it carries
  // whether that worked: one red line for both answers told a visitor their
  // successful copy had failed.
  const [resultNote, setResultNote] = useState<{
    text: string;
    failed: boolean;
  }>({ text: "", failed: false });
  const tokenRef = useRef<string | undefined>(undefined);
  const sessionRef = useRef<StreamSession | undefined>(undefined);
  const streamRef = useRef<MediaStream | undefined>(undefined);
  const contextRef = useRef<AudioContext | undefined>(undefined);
  const sourceRef = useRef<MediaStreamAudioSourceNode | undefined>(undefined);
  const nodeRef = useRef<AudioWorkletNode | undefined>(undefined);
  const generationRef = useRef(0);
  const sentSecondsRef = useRef(0);
  const lagsRef = useRef<number[]>([]);
  const drainingRef = useRef(false);
  const terminalRef = useRef(false);
  const refusedRef = useRef(false);
  const retryCountRef = useRef(0);
  const [account, setAccount] = useState<Account>({ status: "checking" });
  const previousPhaseRef = useRef(phase);
  const interactedRef = useRef(false);
  const stateHeadingRef = useRef<HTMLHeadingElement>(null);
  const startButtonRef = useRef<HTMLButtonElement>(null);
  const finishButtonRef = useRef<HTMLButtonElement>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [level, setLevel] = useState(0);
  const [silent, setSilent] = useState(false);
  const peakRef = useRef(0);
  const quietSinceRef = useRef(0);
  const levelTimerRef = useRef<ReturnType<typeof setInterval> | undefined>(
    undefined,
  );
  const conversationRef = useRef<HTMLDivElement>(null);
  // Follow new text only while the reader is at the newest line; scrolling up
  // to reread must not be undone by the next word (#165). While they reread,
  // the shown window stays where it began, so the words they are reading are
  // not trimmed away as new ones arrive (#296).
  const followRef = useRef(true);
  const [paused, setPaused] = useState<WindowStart | undefined>(undefined);
  const following = paused === undefined;
  // Copy and download are the only ways a transcript outlives this tab, so the
  // page warns before leaving until one of them has been used (#187). It keeps
  // the text that was exported, not just that an export happened: a copy
  // taken while recording does not cover the words that came after (#290).
  const [exportedText, setExportedText] = useState<string | undefined>(
    undefined,
  );
  // True when this session's grant asked the worker to keep a copy in the
  // account (#107). Only then is the tab not the only copy.
  const [recorded, setRecorded] = useState(false);
  const finishTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  // Whether the worker confirmed the final transcript. Every other ending has
  // to say that what is on screen may not be all of it (#201).
  const [completed, setCompleted] = useState(false);
  // New hooks go below this line: tests/playground-*.test.tsx read state by
  // call order, so inserting one above shifts every index they use.
  // Whether any word actually arrived: a completed session with none is a
  // different outcome from one that transcribed something (#176). The ref is
  // read in the handler, which cannot see this render's transcript state, and
  // its answer is recorded as state for the render.
  const receivedWordsRef = useRef(false);
  const [noSpeech, setNoSpeech] = useState(false);
  // The strip's timer follows the local clock, so it does not drift with the
  // interval that wakes it. The start time is cleared by reset and read only
  // in handlers (#188).
  const startedAtRef = useRef<number | undefined>(undefined);
  const elapsedTimerRef = useRef<ReturnType<typeof setInterval> | undefined>(
    undefined,
  );
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [durationSeconds, setDurationSeconds] = useState<number | undefined>(
    undefined,
  );

  const startupControllerRef = useRef<AbortController | undefined>(undefined);
  const startupTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const startingRef = useRef(false);
  const restoreFocusRef = useRef(false);
  const probeControllerRef = useRef<AbortController | undefined>(undefined);
  // The drain warning is visible state, and a completion the visitor did not
  // ask for is titled as ended early rather than complete (#247).
  const [draining, setDraining] = useState(false);
  const [endedEarly, setEndedEarly] = useState(false);
  // The session was finished because the microphone stopped, not by the
  // visitor (#306).
  const [inputEnded, setInputEnded] = useState(false);
  // Moves on every Clear, so a clipboard write that finishes afterwards does
  // not report or acknowledge an export for the new transcript (#290).
  const exportEpochRef = useRef(0);

  const clearStartupTimer = () => {
    clearTimeout(startupTimerRef.current);
    startupTimerRef.current = undefined;
  };

  // The worklet delivers hundreds of frames a second; the meter keeps the
  // loudest peak between ticks and re-renders only on the tick.
  const startLevelMeter = () => {
    clearInterval(levelTimerRef.current);
    peakRef.current = 0;
    quietSinceRef.current = Date.now();
    levelTimerRef.current = setInterval(() => {
      const steps = levelSteps(peakRef.current);
      peakRef.current = 0;
      if (steps > 0) quietSinceRef.current = Date.now();
      setLevel(steps);
      setSilent(Date.now() - quietSinceRef.current >= SILENCE_WARNING_MS);
    }, LEVEL_TICK_MS);
  };

  const clearFinishTimeout = () => {
    clearTimeout(finishTimerRef.current);
    finishTimerRef.current = undefined;
  };

  const startElapsedTimer = () => {
    clearInterval(elapsedTimerRef.current);
    startedAtRef.current = Date.now();
    setElapsedSeconds(0);
    elapsedTimerRef.current = setInterval(() => {
      if (startedAtRef.current === undefined) return;
      setElapsedSeconds(Math.floor((Date.now() - startedAtRef.current) / 1000));
    }, 1000);
  };

  const cleanupAudio = () => {
    clearInterval(levelTimerRef.current);
    levelTimerRef.current = undefined;
    clearInterval(elapsedTimerRef.current);
    elapsedTimerRef.current = undefined;
    setLevel(0);
    setSilent(false);
    sourceRef.current?.disconnect();
    // Detach before disconnecting: a worklet message already in flight would
    // otherwise reach a capture whose audio graph is gone.
    if (nodeRef.current) nodeRef.current.port.onmessage = null;
    nodeRef.current?.disconnect?.();
    contextRef.current?.close().catch(() => undefined);
    // Detach first, so an ordinary stop is never read as a lost microphone.
    streamRef.current?.getTracks().forEach((track) => {
      track.onended = null;
      track.stop();
    });
    sourceRef.current = undefined;
    contextRef.current = undefined;
    streamRef.current = undefined;
    nodeRef.current = undefined;
  };

  const cancelStartup = () => {
    generationRef.current += 1;
    startupControllerRef.current?.abort();
    startupControllerRef.current = undefined;
    probeControllerRef.current?.abort();
    clearStartupTimer();
    clearFinishTimeout();
    sessionRef.current?.dispose();
    sessionRef.current = undefined;
    tokenRef.current = undefined;
    startingRef.current = false;
    cleanupAudio();
  };

  const startupTimedOut = (generation: number) => {
    if (generation !== generationRef.current) return;
    cancelStartup();
    restoreFocusRef.current = true;
    setPhase("error");
    setMessage(START_TIMEOUT);
  };

  // The teardown reads only refs and state setters, so the first render's copy
  // is as good as any later one. Holding it keeps the dependency stable: a new
  // function each render would end a live session at its next re-render.
  const [unmountTeardown] = useState(() => cancelStartup);
  useEffect(() => unmountTeardown, [unmountTeardown]);

  const showFleetDown = async (
    generation?: number,
    connectionFailed = false,
  ) => {
    if (generation !== undefined && generation !== generationRef.current)
      return;
    const controller = new AbortController();
    probeControllerRef.current?.abort();
    probeControllerRef.current = controller;
    setFleetState(connectionFailed ? "unknown" : "down");
    setFailure(connectionFailed ? CONNECTION_FAILED : null);
    setFleetDownCounted(false);
    setPhase("fleet down");
    setMessage("");
    setRefusedPresses((count) => count + 1);
    const counted = await reportAttempt(
      config.appOrigin!,
      "fleet_down",
      fetch,
      probeControllerRef.current?.signal,
    );
    if (generation !== undefined && generation !== generationRef.current)
      return;
    setFleetDownCounted(counted);
  };

  useEffect(() => {
    if (!isConfigured()) return;
    const appOrigin = config.appOrigin!;
    let mounted = true;
    const generation = generationRef.current;
    const controller = new AbortController();
    probeControllerRef.current = controller;
    void fetchAccount(appOrigin, fetch, controller.signal).then(
      (nextAccount) => {
        if (mounted && generation === generationRef.current) {
          setAccount(nextAccount);
          publishAccount(nextAccount);
        }
      },
    );
    const checkFleet = async () => {
      const nextFleetState = await fetchFleetStatus(
        appOrigin,
        fetch,
        controller.signal,
      );
      if (!mounted || generation !== generationRef.current) return;
      setFleetState(nextFleetState);
      if (nextFleetState === "down") {
        setPhase("fleet down");
        setMessage("");
        const counted = await reportAttempt(
          appOrigin,
          "fleet_down",
          fetch,
          controller.signal,
        );
        if (mounted && generation === generationRef.current)
          setFleetDownCounted(counted);
      }
    };
    void checkFleet();
    return () => {
      mounted = false;
      controller.abort();
    };
  }, []);

  // A phase change removes or disables the control the visitor just used, which
  // drops keyboard focus to the page. Once they have acted, move it to what the
  // phase shows: a result card's heading (so a screen reader reads why the
  // session stopped), otherwise the Start button. Not before they have acted,
  // so a fleet-down result found on load does not pull focus.
  useEffect(() => {
    if (previousPhaseRef.current === phase) return;
    previousPhaseRef.current = phase;
    if (!interactedRef.current) return;
    const focused = document.activeElement as HTMLButtonElement | null;
    if (
      !restoreFocusRef.current &&
      focused &&
      focused !== document.body &&
      !focused.disabled
    )
      return;
    restoreFocusRef.current = false;
    (
      stateHeadingRef.current ??
      startButtonRef.current ??
      finishButtonRef.current
    )?.focus();
  }, [phase]);

  useEffect(() => {
    const view = conversationRef.current;
    if (view && followRef.current) view.scrollTop = view.scrollHeight;
  }, [transcript, paused]);

  const handleEvent = (event: SessionEvent) => {
    if (event.type === "session.accepted") {
      clearStartupTimer();
      startingRef.current = false;
      tokenRef.current = undefined;
      retryCountRef.current = 0;
      setTokenAttemptCount(0);
      setRefusedPresses(0);
      startElapsedTimer();
      setPhase("streaming");
    }
    if (event.type === "speaker.update" && typeof event.speaker === "string") {
      const speaker = event.speaker;
      const status = event.status;
      if (
        typeof status === "string" &&
        (status === "candidate" ||
          status === "admitted" ||
          status === "suppressed")
      ) {
        setSpeakers((current) => ({ ...current, [speaker]: status }));
      }
    }
    if (event.type === "transcript.partial") {
      const partial = event as unknown as Parameters<typeof applyPartial>[1];
      let nextLag: number | undefined;
      if (typeof partial.audio_end_s === "number") {
        const next = [
          ...lagsRef.current,
          observedLag(sentSecondsRef.current, partial.audio_end_s),
        ].slice(-8);
        lagsRef.current = next;
        nextLag = rollingAverage(next);
      }
      setStream((current) => {
        const transcript = applyPartial(current.transcript, partial);
        if (hasText(transcript)) receivedWordsRef.current = true;
        return {
          transcript,
          lag: nextLag ?? current.lag,
          openWordShown: current.openWordShown || hasOpenWord(transcript),
        };
      });
    }
    if (event.type === "transcript.final")
      setStream((current) => {
        const transcript = applyFinal(
          current.transcript,
          event as unknown as Parameters<typeof applyFinal>[1],
        );
        if (hasText(transcript)) receivedWordsRef.current = true;
        return { ...current, transcript };
      });
    if (event.type === "drain.notice") {
      drainingRef.current = true;
      setDraining(true);
    }
    if (
      event.type === "quota.warning" &&
      typeof event.grace_audio_seconds === "number" &&
      typeof event.consumed_audio_seconds === "number"
    ) {
      setQuotaWarning(
        quotaWarningMessage(
          event.grace_audio_seconds - event.consumed_audio_seconds,
        ),
      );
    }
    if (event.type === "session.completed") {
      terminalRef.current = true;
      setCompleted(true);
      clearFinishTimeout();
      cleanupAudio();
      setPhase("done");
      const dropped = sessionRef.current?.droppedAudioSamples ?? 0;
      const droppedNote =
        dropped > 0
          ? ` Some audio was dropped because the connection could not keep up (${(
              dropped / 16000
            ).toFixed(1)} s).`
          : "";
      // Only `end_of_stream` answers the visitor's Finish; every other reason
      // means the service cut the session short. An older worker may send no
      // reason, and that is read as a normal completion.
      if (
        typeof event.reason === "string" &&
        event.reason !== "end_of_stream"
      ) {
        setEndedEarly(true);
        setNoSpeech(false);
        setMessage(
          `${ENDED_EARLY_DETAIL}${
            drainingRef.current ? ` ${DRAINED_NEXT_STEP}` : ""
          }${droppedNote}`,
        );
        return;
      }
      // A session that transcribed nothing is not a failure, and it still has
      // to report dropped audio, which may be why nothing was transcribed
      // (#176).
      if (receivedWordsRef.current) {
        setNoSpeech(false);
        setMessage(`Final transcript received.${droppedNote}`);
      } else {
        setNoSpeech(true);
        setMessage(`${NO_SPEECH_DETAIL}${droppedNote}`);
      }
    }
    if (event.type === "error") {
      refusedRef.current = true;
      clearFinishTimeout();
      if (
        typeof event.code === "string" &&
        event.code !== "overload" &&
        event.code !== "not_ready"
      ) {
        const refusal = workerRefusal(
          event.code,
          sessionRef.current?.wasAccepted === true,
          event.retryable === true,
        );
        setPhase("error");
        setFailure(refusal);
        setMessage(refusal.detail);
        return;
      }
      const code =
        typeof event.code === "number" ||
        event.code === "overload" ||
        event.code === "not_ready"
          ? event.code
          : 0;
      if (code === "overload" || code === 503) {
        setPhase("at capacity");
        setMessage(AT_CAPACITY_DETAIL);
        setRefusedPresses((count) => count + 1);
        return;
      }
      setPhase(code === 401 || code === 403 ? "sign in" : "error");
      setMessage(terminalMessage(code, false));
    }
  };

  const beginCapture = async () => {
    if (!isConfigured() || startingRef.current || sessionRef.current) return;
    interactedRef.current = true;
    if (retryCountRef.current >= MAX_TOKEN_ATTEMPTS) {
      setTokenFailureState(tokenFailure(503));
      setPhase("error");
      return;
    }
    cancelStartup();
    startingRef.current = true;
    const controller = new AbortController();
    startupControllerRef.current = controller;
    const generation = generationRef.current;
    const appOrigin = config.appOrigin!;
    // Leave "idle" before awaiting: the Start button is disabled on any other
    // phase, and the checks can take a couple of seconds. The status line names
    // what is being checked, and "connecting" is held back until the token
    // request is actually under way (#174).
    setPhase("checking");
    setMessage("");
    setTokenFailureState(null);
    // Ask again rather than trusting the check made on load: the visitor may
    // have signed out in another tab, and the microphone prompt must not come
    // before they are told to sign in (#129). The session and resampler load
    // in the same wait so their chunks do not add to the time before
    // connecting (#151).
    let nextFleetState: FleetState;
    let nextAccount: Account;
    let audio: typeof import("@/lib/audio");
    let session: typeof import("@/lib/session");
    try {
      const preflight = Promise.all([
        fetchFleetStatus(appOrigin, fetch, controller.signal),
        fetchAccount(appOrigin, fetch, controller.signal),
        import("@/lib/audio"),
        import("@/lib/session"),
      ]);
      [nextFleetState, nextAccount, audio, session] = await withDeadline(
        () => preflight,
        REQUEST_TIMEOUT_MS,
        controller.signal,
      );
    } catch (error) {
      // A chunk that will not load is a failed start, not a page left checking
      // forever (#151).
      if (generation !== generationRef.current) return;
      if (error instanceof Error && error.name === "TimeoutError") {
        startupTimedOut(generation);
        return;
      }
      cancelStartup();
      setPhase("error");
      setMessage("We could not start a session. Please retry.");
      return;
    }
    if (generation !== generationRef.current) return;
    setFleetState(nextFleetState);
    setAccount(nextAccount);
    publishAccount(nextAccount);
    if (nextAccount.status !== "signed in") {
      cancelStartup();
      restoreFocusRef.current = true;
      setPhase(nextAccount.status === "signed out" ? "sign in" : "error");
      setMessage(
        nextAccount.status === "signed out" ? "" : ACCOUNT_CHECK_FAILED,
      );
      return;
    }
    if (nextFleetState === "down") {
      cancelStartup();
      await showFleetDown(generationRef.current);
      return;
    }
    startupTimerRef.current = setTimeout(
      () => startupTimedOut(generation),
      REQUEST_TIMEOUT_MS,
    );
    setPhase("requesting mic");
    setMessage("");
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false },
      });
    } catch (error) {
      if (generation !== generationRef.current) return;
      cancelStartup();
      setFailure(microphoneFailure(error));
      setPhase("error");
      return;
    }
    try {
      if (generation !== generationRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;
      stream.getTracks().forEach((track) => {
        track.onended = () => sourceEnded(generation);
      });
      const context = new AudioContext();
      contextRef.current = context;
      const blobUrl = URL.createObjectURL(
        new Blob([audio.WORKLET_SOURCE], { type: "application/javascript" }),
      );
      try {
        await withDeadline(
          () => context.audioWorklet.addModule(blobUrl),
          REQUEST_TIMEOUT_MS,
          controller.signal,
        );
      } finally {
        URL.revokeObjectURL(blobUrl);
      }
      if (generation !== generationRef.current) return;
      const source = context.createMediaStreamSource(stream);
      sourceRef.current = source;
      const node = new AudioWorkletNode(context, "capture-processor");
      nodeRef.current = node;
      const resampler = new audio.PcmResampler(context.sampleRate, 16000);
      startLevelMeter();
      node.port.onmessage = ({
        data,
      }: MessageEvent<Float32Array | { flushed?: boolean }>) => {
        if (generation !== generationRef.current) return;
        if (data instanceof Float32Array) {
          peakRef.current = Math.max(peakRef.current, peakLevel(data));
          const pcm = resampler.push(data);
          sentSecondsRef.current +=
            (sessionRef.current?.sendAudio(pcm) ?? 0) / 16000;
          return;
        }
        // The worklet answered a flush, so its tail is on its way to the
        // session and the stream can end (#148).
        if (terminalRef.current || refusedRef.current) return;
        sessionRef.current?.finish();
        cleanupAudio();
      };
      source.connect(node);
      node.connect(context.destination);
      clearStartupTimer();
      setPhase("connecting");
      await fetchTokenAndConnect(generation, session.StreamSession);
    } catch (error) {
      if (generation !== generationRef.current) return;
      if (error instanceof Error && error.name === "TimeoutError") {
        startupTimedOut(generation);
        return;
      }
      cancelStartup();
      // The token request handles its own failures, so what reaches here is
      // the audio graph: the microphone was already granted.
      setFailure(AUDIO_PROCESSING_FAILURE);
      setPhase("error");
    }
  };

  const fetchTokenAndConnect = async (
    generation: number,
    StreamSession: StreamSessionClass,
  ) => {
    if (!isConfigured()) return;
    const workerWsUrl = config.workerWsUrl;
    try {
      retryCountRef.current += 1;
      setTokenAttemptCount(retryCountRef.current);
      const { response, body } = await withDeadline(
        async (signal) => {
          const response = await fetch(
            `${config.appOrigin}/api/playground/token`,
            {
              method: "POST",
              credentials: "include",
              signal,
            },
          );
          const body = (await response.json().catch(() => null)) as {
            token?: unknown;
            expires_at?: unknown;
            store_content?: unknown;
            retention_seconds?: unknown;
            error?: { code?: unknown };
          } | null;
          return { response, body };
        },
        REQUEST_TIMEOUT_MS,
        startupControllerRef.current?.signal,
      );
      if (generation !== generationRef.current) return;
      if (!response.ok) {
        const code =
          typeof body?.error?.code === "string" ? body.error.code : undefined;
        const failure = tokenFailure(response.status, code);
        cancelStartup();
        if (failure?.kind === "auth") {
          setAccount({ status: "signed out" });
          publishAccount({ status: "signed out" });
        }
        if (failure) {
          setTokenFailureState(failure);
          setPhase(failure.signIn ? "sign in" : "error");
          setMessage(failure.detail);
          return;
        }
        setPhase("error");
        setMessage("We could not start a session. Please retry.");
        return;
      }
      if (
        typeof body?.token !== "string" ||
        typeof body.expires_at !== "string"
      )
        throw new Error("invalid token response");
      tokenRef.current = body.token;
      const retentionSeconds =
        body.store_content === true &&
        typeof body.retention_seconds === "number"
          ? body.retention_seconds
          : undefined;
      setRecorded(retentionSeconds !== undefined);
      sessionRef.current = new StreamSession(workerWsUrl!, tokenRef.current, {
        onTimeout: () => startupTimedOut(generation),
        onOpen: () => {
          if (generation !== generationRef.current) return;
          sessionRef.current?.sendCreate(retentionSeconds);
        },
        onEvent: (event) => {
          if (generation !== generationRef.current) return;
          handleEvent(event);
          if (event.type === "error" || event.type === "session.completed")
            cancelStartup();
          if (
            event.type === "error" &&
            (event.code === "overload" || event.code === 503)
          ) {
            const controller = new AbortController();
            probeControllerRef.current = controller;
            void reportAttempt(
              config.appOrigin!,
              "at_capacity",
              fetch,
              controller.signal,
            );
          }
        },
        onError: () => {
          if (generation !== generationRef.current) return;
          // See the matching rationale above closeOutcome: a late error must not
          // replace a specific terminal outcome.
          if (terminalRef.current || refusedRef.current) return;
          const neverAccepted = sessionRef.current?.wasAccepted === false;
          cancelStartup();
          // Browsers report a failed upgrade as error before close. Disposal
          // removes that close handler, so report the startup failure here.
          if (neverAccepted) {
            void showFleetDown(generationRef.current, true);
            return;
          }
          setPhase("error");
          setMessage(terminalMessage(1006, drainingRef.current));
        },
        onClose: (event) => {
          if (generation !== generationRef.current) return;
          const accepted = sessionRef.current?.wasAccepted ?? false;
          cancelStartup();
          // Preserve the existing refusal budget and attempt counting without
          // treating a failed handshake as evidence of a stopped service.
          if (
            neverReached(event.code, accepted, {
              terminal: terminalRef.current,
              refused: refusedRef.current,
            })
          ) {
            void showFleetDown(generationRef.current, true);
            return;
          }
          const outcome = closeOutcome(event.code, drainingRef.current, {
            terminal: terminalRef.current,
            refused: refusedRef.current,
          });
          if (outcome) {
            if (outcome.phase === "at capacity")
              setRefusedPresses((count) => count + 1);
            setPhase(outcome.phase);
            setMessage(outcome.message);
          }
        },
      });
    } catch (error) {
      if (generation !== generationRef.current) return;
      if (error instanceof Error && error.name === "TimeoutError") {
        startupTimedOut(generation);
        return;
      }
      cancelStartup();
      setPhase("error");
      setMessage("We could not start a session. Please retry.");
    }
  };

  const stop = () => {
    setPhase("finishing");
    // Freeze the elapsed time here; cleanup below stops the timer, and the
    // result summary carries the number (#188).
    if (startedAtRef.current !== undefined)
      setDurationSeconds(
        Math.floor((Date.now() - startedAtRef.current) / 1000),
      );
    const node = nodeRef.current;
    if (node && typeof node.port?.postMessage === "function") {
      // Ask the worklet to send its partial block, then end the stream from the
      // flush acknowledgement so that audio cannot arrive after stream.end.
      node.port.postMessage({ flush: true });
    } else {
      sessionRef.current?.finish();
      cleanupAudio();
    }
    const generation = generationRef.current;
    finishTimerRef.current = setTimeout(() => {
      if (generation !== generationRef.current) return;
      if (terminalRef.current || refusedRef.current) return;
      // The socket is still open and simply silent, so drop it: a
      // `session.completed` arriving later would contradict what the page has
      // just told the visitor. The worklet may never have acknowledged the
      // flush either, and that acknowledgement is what normally releases the
      // microphone, so release it here; the new generation also turns away a
      // late acknowledgement (#284).
      terminalRef.current = true;
      cancelStartup();
      setPhase("unconfirmed");
      setMessage("");
    }, FINISH_TIMEOUT_MS);
  };
  // An input that ends never comes back by itself, so the page does not wait
  // for it as it would for a quiet one (#306). Before the session starts there
  // is nothing to keep; once it runs, Finish ends it with what was heard, and
  // a new session needs a fresh press. While Finish is already under way, its
  // own bounded wait decides the ending.
  const sourceEnded = (generation: number) => {
    if (generation !== generationRef.current) return;
    if (terminalRef.current || refusedRef.current || finishTimerRef.current)
      return;
    if (!sessionRef.current?.wasAccepted) {
      cancelStartup();
      restoreFocusRef.current = true;
      setFailure(INPUT_ENDED_BEFORE_START);
      setPhase("error");
      setMessage("");
      return;
    }
    setInputEnded(true);
    stop();
  };
  const cancel = () => {
    sessionRef.current?.cancel();
    // The shared teardown also moves to a new generation, so a completion
    // already on its way cannot turn this stop into a confirmed transcript.
    cancelStartup();
    terminalRef.current = true;
    setPhase("done");
    setMessage(STOPPED_DETAIL);
  };
  const reset = (preserveAttemptCount = false) => {
    interactedRef.current = true;
    cancelStartup();
    const generation = generationRef.current;
    setStream({ transcript: emptyTranscript() });
    setExportedText(undefined);
    exportEpochRef.current += 1;
    setRecorded(false);
    followRef.current = true;
    setPaused(undefined);
    setSpeakers({});
    setQuotaWarning("");
    setResultNote({ text: "", failed: false });
    setTokenFailureState(null);
    setFailure(null);
    sentSecondsRef.current = 0;
    lagsRef.current = [];
    drainingRef.current = false;
    setDraining(false);
    setEndedEarly(false);
    setInputEnded(false);
    terminalRef.current = false;
    setCompleted(false);
    receivedWordsRef.current = false;
    setNoSpeech(false);
    clearInterval(elapsedTimerRef.current);
    elapsedTimerRef.current = undefined;
    startedAtRef.current = undefined;
    setElapsedSeconds(0);
    setDurationSeconds(undefined);
    refusedRef.current = false;
    if (!preserveAttemptCount) {
      retryCountRef.current = 0;
      setTokenAttemptCount(0);
    }
    setFleetDownCounted(false);
    setFleetState("unknown");
    setPhase("idle");
    setMessage("");
    if (!isConfigured()) return;
    const appOrigin = config.appOrigin!;
    const controller = new AbortController();
    probeControllerRef.current = controller;
    void (async () => {
      const nextFleetState = await fetchFleetStatus(
        appOrigin,
        fetch,
        controller.signal,
      );
      if (generation !== generationRef.current) return;
      setFleetState(nextFleetState);
      if (nextFleetState === "down") await showFleetDown(generation);
    })();
  };
  const retry = () => {
    reset(true);
    void beginCapture();
  };
  const visibleSpeakers = Object.keys({ ...transcript.speakers, ...speakers })
    .filter((speaker) => /^speaker_[0-7]$/.test(speaker))
    .sort();
  const hasResults = Object.values(transcript.speakers).some(
    (speaker) =>
      speaker.length > 0 || speaker.openWord.trim().length > 0 || speaker.gap,
  );
  const durationLabel =
    durationSeconds === undefined
      ? undefined
      : `${SESSION_LENGTH_LABEL} ${formatDuration(durationSeconds)}`;
  const transcriptText = () =>
    serializeTranscript(transcript, quotaWarning, completeness);
  const {
    blocks: visibleBlocks,
    trimmed: transcriptTrimmed,
    start: windowStart,
  } = visibleConversation(transcript, MAX_VISIBLE_WORDS, paused);
  const copyTranscript = async () => {
    // The text and the transcript it belongs to are fixed now: words that
    // arrive while the clipboard write is pending were not copied (#290).
    const text = transcriptText();
    const epoch = exportEpochRef.current;
    try {
      if (!navigator.clipboard?.writeText) throw new Error("unavailable");
      await navigator.clipboard.writeText(text);
      if (epoch !== exportEpochRef.current) return;
      setExportedText(text);
      setResultNote({ text: RESULT_COPIED, failed: false });
    } catch {
      if (epoch !== exportEpochRef.current) return;
      setResultNote({ text: RESULT_COPY_UNAVAILABLE, failed: true });
    }
  };
  const followConversation = () => {
    const view = conversationRef.current;
    if (!view) return;
    const atEnd = view.scrollHeight - view.scrollTop - view.clientHeight < 24;
    followRef.current = atEnd;
    if (atEnd) setPaused(undefined);
    else if (!paused) setPaused(windowStart);
  };
  const jumpToLatest = () => {
    const view = conversationRef.current;
    if (view) {
      view.scrollTop = view.scrollHeight;
      // The button disappears once pressed; keep keyboard readers in the
      // words rather than dropping focus to the page.
      view.focus({ preventScroll: true });
    }
    followRef.current = true;
    setPaused(undefined);
  };
  const downloadTranscript = () => {
    if (!URL.createObjectURL) {
      setResultNote({ text: RESULT_DOWNLOAD_UNAVAILABLE, failed: true });
      return;
    }
    const text = transcriptText();
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "speechrelay-transcript.txt";
    link.click();
    URL.revokeObjectURL(url);
    setExportedText(text);
    setResultNote({ text: RESULT_DOWNLOAD_STARTED, failed: false });
  };

  const active = (
    [
      "idle",
      "checking",
      "requesting mic",
      "connecting",
      "streaming",
      "finishing",
    ] as Phase[]
  ).includes(phase);
  const completeness: Completeness = !completed
    ? active
      ? "so far"
      : "unconfirmed"
    : endedEarly
      ? "ended early"
      : "confirmed";
  const view: PlaygroundView =
    phase === "streaming" || phase === "finishing"
      ? "live"
      : hasResults || phase === "done" || phase === "unconfirmed"
        ? "result"
        : "prepare";

  // An unrecorded transcript exists only in this tab, and a reload or a
  // closed tab destroys it. Until its current text has been copied or
  // downloaded, the browser's own leave prompt is the last chance to keep it
  // (#187, #290). The comparison serialises the whole transcript, so it runs
  // only once something has been exported, not on every word before that.
  const unsaved =
    !recorded &&
    hasText(transcript) &&
    (exportedText === undefined || exportedText !== transcriptText());
  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);

  // The server shell in page.tsx renders the static copy and the layout's one
  // <main>; this island renders only the states that change (#119, #151).
  return (
    <div data-session-view={view}>
      {phase === "not configured" ? (
        <State
          headingRef={stateHeadingRef}
          title="Playground not configured"
          detail="This page needs its dashboard origin and worker connection before a session can start."
        />
      ) : null}
      {active ? <AccountStatus account={account} /> : null}
      {phase === "sign in" ? (
        <State
          headingRef={stateHeadingRef}
          title={tokenFailureState?.title ?? SIGN_IN_TITLE}
          detail={tokenFailureState?.detail ?? SIGN_IN_DETAIL}
          link={
            !config.appOrigin || tokenFailureState?.signIn === false
              ? undefined
              : // A signed-in account without a linked provider would bounce
                // straight back here, so it goes to the dashboard instead.
                tokenFailureState?.kind === "unverified"
                ? { href: config.appOrigin, label: "Go to dashboard" }
                : {
                    href: signInUrl(config.appOrigin),
                    label: SIGN_IN_ACTION,
                  }
          }
          action={
            hasResults
              ? undefined
              : tokenFailureState?.retryable &&
                  tokenAttemptCount < MAX_TOKEN_ATTEMPTS
                ? retry
                : undefined
          }
          followup={
            tokenFailureState?.retryable &&
            tokenAttemptCount >= MAX_TOKEN_ATTEMPTS
              ? "Automatic retrying has stopped so your remaining free playground time is not spent. Reload the page to start over."
              : undefined
          }
        />
      ) : null}
      {phase === "fleet down" ? (
        <State
          headingRef={stateHeadingRef}
          title={failure?.title ?? FLEET_DOWN_TITLE}
          detail={failure?.detail ?? FLEET_DOWN_DETAIL}
          followup={
            refusedPresses >= MAX_REFUSED_PRESSES
              ? REFUSED_RETRY_STOPPED
              : fleetDownCounted
                ? FLEET_DOWN_COUNTED
                : undefined
          }
          waitlist
          action={
            !hasResults && refusedPresses < MAX_REFUSED_PRESSES
              ? () => reset()
              : undefined
          }
        />
      ) : null}
      {phase === "at capacity" ? (
        <State
          headingRef={stateHeadingRef}
          title={AT_CAPACITY_TITLE}
          detail={AT_CAPACITY_DETAIL}
          followup={
            refusedPresses >= MAX_REFUSED_PRESSES
              ? REFUSED_RETRY_STOPPED
              : undefined
          }
          action={
            !hasResults && refusedPresses < MAX_REFUSED_PRESSES
              ? () => reset()
              : undefined
          }
        />
      ) : null}
      {phase === "error" ? (
        <State
          headingRef={stateHeadingRef}
          title={
            tokenFailureState?.title ?? failure?.title ?? "Unable to continue"
          }
          detail={tokenFailureState?.detail ?? failure?.detail ?? message}
          action={
            hasResults
              ? undefined
              : tokenFailureState?.retryable &&
                  tokenAttemptCount < MAX_TOKEN_ATTEMPTS
                ? retry
                : tokenFailureState || failure?.retryable === false
                  ? undefined
                  : () => reset()
          }
          followup={
            tokenFailureState?.retryable &&
            tokenAttemptCount >= MAX_TOKEN_ATTEMPTS
              ? "Automatic retrying has stopped so your remaining free playground time is not spent. Reload the page to start over."
              : undefined
          }
        />
      ) : null}
      {phase === "done" ? (
        <State
          headingRef={stateHeadingRef}
          title={
            !completed
              ? STOPPED_TITLE
              : endedEarly
                ? ENDED_EARLY_TITLE
                : inputEnded
                  ? INPUT_ENDED_TITLE
                  : noSpeech
                    ? NO_SPEECH_TITLE
                    : "Session complete"
          }
          detail={inputEnded ? `${INPUT_ENDED_DETAIL} ${message}` : message}
          followup={durationLabel}
          action={hasResults ? undefined : () => reset()}
        />
      ) : null}
      {phase === "unconfirmed" ? (
        <State
          headingRef={stateHeadingRef}
          title={FINISH_TIMEOUT_TITLE}
          detail={FINISH_TIMEOUT_DETAIL}
          followup={durationLabel}
          action={hasResults ? undefined : () => reset()}
        />
      ) : null}
      {active ? (
        <div className={view === "live" ? styles.sessionBar : styles.controls}>
          {/* Live keeps its state, clock, meter and Finish in one bar, so
                the conversation below is what the page is about (#300). */}
          {phase === "streaming" ? (
            <SessionStrip
              level={level}
              silent={silent}
              elapsedSeconds={elapsedSeconds}
            />
          ) : null}
          {/* Once audio flows, Finish takes the primary place: Start cannot
                be used again until the session ends. */}
          {/* A spent allowance hides Start rather than invite a refusal, and
                is never a sign-in prompt (#89, #226). */}
          {(phase === "idle" &&
            (account.status === "signed out" || allowanceSpent(account))) ||
          phase === "streaming" ||
          phase === "finishing" ? null : (
            <button
              ref={startButtonRef}
              type="button"
              className={styles.primary}
              onClick={beginCapture}
              disabled={phase !== "idle"}
              aria-describedby="playground-status"
            >
              Start microphone
            </button>
          )}
          {phase === "checking" ||
          phase === "requesting mic" ||
          phase === "connecting" ? (
            <button
              type="button"
              className={styles.textButton}
              onClick={() => {
                cancelStartup();
                restoreFocusRef.current = true;
                setMessage("");
                setPhase(account.status === "signed out" ? "sign in" : "idle");
              }}
            >
              Cancel start
            </button>
          ) : null}
          {view === "live" ? (
            <div className={styles.barActions}>
              <button
                ref={finishButtonRef}
                type="button"
                className={styles.primary}
                onClick={stop}
                disabled={phase === "finishing"}
              >
                Finish session
              </button>
              {phase === "streaming" ? (
                <button
                  type="button"
                  className={styles.textButton}
                  onClick={cancel}
                >
                  Stop without final transcript
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
      {/* Always mounted: a live region inserted together with its text is
            often not announced. Result cards take focus instead, and
            transcript lanes stay outside so words are never read out one by
            one. */}
      {/* While the strip carries the state above, the sentence is a
            duplicate on screen; it stays mounted and announced, and becomes
            visible again for the silent warning, which has advice the strip
            does not carry. */}
      <p
        id="playground-status"
        role="status"
        className={`${styles.status} ${
          (phase === "streaming" && !silent && !draining) ||
          (phase === "idle" &&
            (account.status === "signed out" || allowanceSpent(account)))
            ? styles.srOnly
            : ""
        }`}
      >
        {!active
          ? ""
          : phase === "idle" && account.status === "signed out"
            ? PHASE_STATUS.signedOut
            : phase === "idle" && allowanceSpent(account)
              ? EXHAUSTED_DETAIL
              : phase === "streaming" && draining
                ? PHASE_STATUS.draining
                : phase === "streaming" && silent
                  ? PHASE_STATUS.silent
                  : PHASE_STATUS[phase as keyof typeof PHASE_STATUS]}
      </p>
      {active && phase !== "idle" ? (
        <>
          {/* The observed delay is a detail of the running session, not its
                headline (#188). */}
          <details className={styles.details}>
            <summary>{SESSION_DETAILS_LABEL}</summary>
            <p className={styles.delay}>
              {DELAY_LABEL}{" "}
              {lag === undefined ? DELAY_PENDING : `${lag.toFixed(1)} s`}
            </p>
          </details>
          {!hasResults ? (
            <p className={styles.empty}>{EMPTY_TRANSCRIPT}</p>
          ) : null}
        </>
      ) : null}
      {/* A result answers how to keep it before anything else: whether it
            is all of it, whether it is saved, and the actions that keep it,
            ahead of the words and well ahead of clearing them (#302). */}
      {view === "result" && hasResults ? (
        <div className={styles.keep}>
          {completeness === "unconfirmed" ? (
            <p className={styles.transcriptNotice}>{TRANSCRIPT_UNCONFIRMED}</p>
          ) : null}
          {unsaved ? (
            <p className={styles.transcriptNotice}>{TRANSCRIPT_NOT_SAVED}</p>
          ) : null}
          {recorded && hasText(transcript) ? (
            <p className={styles.transcriptNotice}>{TRANSCRIPT_KEPT}</p>
          ) : null}
          <div className={styles.resultActions}>
            {/* A recorded result leads with where it is kept. The page lists
                  every saved session, so the link carries no id (#189). */}
            {recorded && config.appOrigin ? (
              <a
                className={styles.secondary}
                href={`${config.appOrigin}/dashboard/sessions`}
              >
                {VIEW_IN_HISTORY}
              </a>
            ) : null}
            {/* Keeping an unrecorded transcript is the one thing that cannot
                  wait, so its download is the view's primary action. A
                  recorded one is already kept and needs none. */}
            <button
              type="button"
              className={recorded ? styles.secondary : styles.primary}
              onClick={downloadTranscript}
            >
              {DOWNLOAD_TRANSCRIPT}
            </button>
            <button
              type="button"
              className={styles.secondary}
              onClick={copyTranscript}
            >
              {COPY_TRANSCRIPT}
            </button>
          </div>
          <p
            role="status"
            className={
              resultNote.failed ? styles.resultNoteFailed : styles.resultNote
            }
          >
            {resultNote.text}
          </p>
        </div>
      ) : null}
      {hasResults || (active && visibleSpeakers.length > 0) ? (
        <section
          className={styles.results}
          aria-labelledby="transcript-heading"
        >
          <h2 id="transcript-heading">{TRANSCRIPT_HEADING}</h2>
          {quotaWarning ? (
            <p className={styles.quotaWarning}>{quotaWarning}</p>
          ) : null}
          <ul className={styles.speakerKey} aria-label="Speakers">
            {visibleSpeakers.map((speaker) => (
              <li key={speaker} data-speaker={speakerIndex(speaker)}>
                <SpeakerMark speaker={speaker} />
                <span>{speakerName(speaker)}</span>
                {/* The usual status is said, not shown: eight repeated
                      chips pushed the words off a phone screen (#300). A
                      voice that is only detected, or refused a track, still
                      says so on screen. */}
                {(speakers[speaker] ?? "candidate") === "admitted" ? (
                  <span className={styles.srOnly}>
                    , {SPEAKER_STATUS_LABEL.admitted}
                  </span>
                ) : (
                  <span
                    className={`${styles.keyStatus} ${
                      styles[speakers[speaker] ?? "candidate"]
                    }`}
                  >
                    {SPEAKER_STATUS_LABEL[speakers[speaker] ?? "candidate"]}
                  </span>
                )}
              </li>
            ))}
          </ul>
          {/* A focusable scroll area so keyboard users can scroll it. It is
                not a live region: words are never read out as they arrive. */}
          {transcriptTrimmed ? (
            <p className={styles.transcriptNotice}>{TRANSCRIPT_TRIMMED}</p>
          ) : null}
          <div
            ref={conversationRef}
            className={styles.conversation}
            role="region"
            aria-label="Conversation"
            tabIndex={0}
            onScroll={followConversation}
          >
            <ol>
              {visibleBlocks.map((block, index) =>
                block.overlap ? (
                  <li key={index} className={styles.overlap}>
                    <p className={styles.overlapLabel}>{OVERLAP_LABEL}</p>
                    <ul className={styles.lanes}>
                      {block.items.map((item) => (
                        <Turn key={item.speaker} {...item} />
                      ))}
                    </ul>
                  </li>
                ) : (
                  <Turn key={index} {...block.items[0]!} />
                ),
              )}
            </ol>
          </div>
          {following ? null : (
            <button
              type="button"
              className={styles.secondary}
              onClick={jumpToLatest}
            >
              {JUMP_TO_LATEST}
            </button>
          )}
          {active && openWordShown ? (
            <p className={styles.legend}>
              <span className={styles.openWord}>{OPEN_WORD_SAMPLE}</span>{" "}
              {OPEN_WORD_LEGEND}
            </p>
          ) : null}
          {/* While the session runs, the exports take what there is so far,
                and the page says whether that is the only copy. Once it ends,
                the keep block above the words carries both (#302). */}
          {view === "live" ? (
            <>
              {unsaved ? (
                <p className={styles.transcriptNotice}>
                  {TRANSCRIPT_NOT_SAVED}
                </p>
              ) : null}
              {recorded && hasText(transcript) ? (
                <p className={styles.transcriptNotice}>{TRANSCRIPT_KEPT}</p>
              ) : null}
              <div className={styles.resultActions}>
                <button
                  type="button"
                  className={styles.secondary}
                  onClick={copyTranscript}
                >
                  {COPY_TRANSCRIPT_SO_FAR}
                </button>
                <button
                  type="button"
                  className={styles.secondary}
                  onClick={downloadTranscript}
                >
                  {DOWNLOAD_TRANSCRIPT_SO_FAR}
                </button>
              </div>
              {/* Mounted with the exports so a note set by a later click is
                    announced; the lanes stay outside it. */}
              <p
                role="status"
                className={
                  resultNote.failed
                    ? styles.resultNoteFailed
                    : styles.resultNote
                }
              >
                {resultNote.text}
              </p>
            </>
          ) : (
            <>
              {/* Clearing is the last thing a result offers, and its label
                    says what it throws away. */}
              <div className={styles.controls}>
                <button
                  type="button"
                  className={styles.secondary}
                  onClick={() => reset()}
                >
                  {CLEAR_AND_START_OVER}
                </button>
              </div>
              {/* The account lives in the dashboard (#189). */}
              {config.appOrigin ? (
                <p className={styles.transcriptNotice}>
                  <a href={`${config.appOrigin}/dashboard`}>{OPEN_DASHBOARD}</a>{" "}
                  for your account and usage.
                </p>
              ) : null}
            </>
          )}
        </section>
      ) : null}
      {/* Prepare shows the example and the help; Result folds the help away
            and drops the example, which is not this visitor's conversation
            (#301); Live shows neither. The first render is Prepare, so both
            are in the server-rendered page. */}
      {view === "result" ? (
        help ? (
          <details className={styles.help}>
            <summary>How the playground works</summary>
            {help}
          </details>
        ) : null
      ) : (
        <div
          className={styles.explanations}
          hidden={view === "live" || (active && phase !== "idle")}
        >
          {example}
          {help}
        </div>
      )}
    </div>
  );
}

/**
 * What this visitor must do before a session can start, and what they have
 * left — nothing about who they are. Identity moved to the site header (#185),
 * where it is the same on all four sites; what stays here is the gate on the
 * action, which #129 requires to be visible before the microphone is asked
 * for, and the remaining allowance (#197), which belongs next to the decision
 * to spend it.
 */
function AccountStatus({ account }: { account: Account }) {
  const appOrigin = config.appOrigin;
  if (!appOrigin) return null;
  if (account.status === "signed in") {
    if (account.remainingSeconds === null) return null;
    // The refusal's own sentence says "used up" plainly; the label would
    // only repeat it.
    return (
      <p className={styles.account}>
        {allowanceSpent(account)
          ? EXHAUSTED_DETAIL
          : remainingLabel(account.remainingSeconds)}
      </p>
    );
  }
  if (account.status === "signed out" || account.status === "unknown") {
    return (
      <section className={styles.account} aria-label="Sign in">
        <p>
          {account.status === "signed out"
            ? "You are not signed in. A free account is needed to start a session."
            : "We could not check whether you are signed in."}
        </p>
        <a
          className={
            account.status === "signed out" ? styles.primary : styles.secondary
          }
          href={signInUrl(appOrigin)}
        >
          {SIGN_IN_ACTION}
        </a>
      </section>
    );
  }
  return null;
}

// The running session's visible state: what is happening, for how long, and
// the meter as evidence (#188). It sits outside the status live region, so the
// clock is never announced every second.
function SessionStrip({
  level,
  silent,
  elapsedSeconds,
}: {
  level: number;
  silent: boolean;
  elapsedSeconds: number;
}) {
  return (
    <div className={styles.sessionStrip}>
      <span className={styles.sessionState}>
        {silent ? SESSION_STATE_NO_SOUND : SESSION_STATE_LISTENING}
      </span>
      {/* role="timer" is a live region whose announcements are off, so a
          screen reader can read the clock on request but is never woken by
          it. */}
      <span role="timer" className={styles.sessionTimer}>
        {formatDuration(elapsedSeconds)}
      </span>
      <LevelMeter level={level} />
    </div>
  );
}

function LevelMeter({ level }: { level: number }) {
  return (
    <div className={styles.level}>
      <div
        className={styles.levelBars}
        role="meter"
        aria-label="Microphone level"
        aria-valuemin={0}
        aria-valuemax={LEVEL_STEPS}
        aria-valuenow={level}
      >
        {Array.from({ length: LEVEL_STEPS }, (_, step) => (
          <span key={step} data-lit={step < level ? "" : undefined} />
        ))}
      </div>
      {/* The words carry the state too, so the meter is never the only channel
          and reduced motion can hide the moving bars. */}
      <span>{level > 0 ? LEVEL_SOUND : LEVEL_QUIET}</span>
    </div>
  );
}

function State({
  headingRef,
  title,
  detail,
  action,
  link,
  followup,
  waitlist = false,
  actionLabel = "Try again",
}: {
  headingRef?: RefObject<HTMLHeadingElement | null>;
  title: string;
  detail: string;
  action?: () => void;
  link?: { href: string; label: string };
  followup?: string;
  waitlist?: boolean;
  actionLabel?: string;
}) {
  return (
    <div className={styles.state}>
      <h2 ref={headingRef} tabIndex={-1}>
        {title}
      </h2>
      <p>{detail}</p>
      {followup ? <p>{followup}</p> : null}
      {link ? (
        <a
          className={action ? styles.secondary : styles.primary}
          href={link.href}
        >
          {link.label}
        </a>
      ) : null}
      {waitlist && config.apiWaitlistUrl ? (
        <p>
          <a className={styles.secondary} href={config.apiWaitlistUrl}>
            Join the API waitlist
          </a>
        </p>
      ) : null}
      {action ? (
        <button className={styles.primary} type="button" onClick={action}>
          {actionLabel}
        </button>
      ) : null}
    </div>
  );
}
const SPEAKER_MARKS = ["●", "■", "▲", "◆", "○", "□", "△", "◇"];

// Unattributed words take a neutral colour and their own mark, never a
// numbered speaker's.
function speakerIndex(speaker: string): number | "unknown" {
  if (speaker === UNKNOWN_SPEAKER) return "unknown";
  return Number(speaker.slice("speaker_".length));
}

// A shape as well as a colour, so a speaker is never told apart by colour
// alone; the name beside it is what assistive technology reads.
function SpeakerMark({ speaker }: { speaker: string }) {
  const index = speakerIndex(speaker);
  return (
    <span className={styles.mark} aria-hidden="true">
      {index === "unknown" ? "?" : SPEAKER_MARKS[index]}
    </span>
  );
}

// Memoised on its committed words and notes, so one speaker's new word does
// not re-render every other speaker's turn (#142). `words` is the stable array
// `visibleConversation` reads from its per-turn cache, not a fresh join.
const Turn = memo(function Turn({
  speaker,
  words,
  openWord,
  gap,
  corrected,
}: {
  speaker: string;
  words: string[];
  openWord: string;
  gap: boolean;
  corrected: boolean;
}) {
  return (
    <li className={styles.turn} data-speaker={speakerIndex(speaker)}>
      <h3>
        <SpeakerMark speaker={speaker} />
        {speakerName(speaker)}
      </h3>
      <p>
        {words.join(" ")}
        {openWord ? (
          <>
            {words.length ? " " : null}
            <span className={styles.openWord}>
              {openWord}
              <span className={styles.srOnly}> {OPEN_WORD_NOTE}</span>
            </span>
          </>
        ) : null}
      </p>
      {gap ? <Note text={TRANSCRIPT_GAP} /> : null}
      {corrected ? <Note text={TRANSCRIPT_CORRECTED} /> : null}
    </li>
  );
});

function Note({ text }: { text: string }) {
  return (
    <p className={styles.note}>
      <span className={styles.srOnly}>{TRANSCRIPT_NOTE_PREFIX} </span>
      {text}
    </p>
  );
}
