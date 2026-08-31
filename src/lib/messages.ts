export const FLEET_DOWN_TITLE = "The playground is not running right now";
export const FLEET_DOWN_DETAIL =
  "SpeechRelay's transcription fleet runs on demand, and it is stopped at the moment. Nothing is wrong with your microphone or your connection.";
export const FLEET_DOWN_COUNTED =
  "Your visit has been counted. That is how we decide when to keep the fleet running.";
export const AT_CAPACITY_TITLE = "All sessions are busy";
export const AT_CAPACITY_DETAIL =
  "All sessions are busy right now. Please try again in a few minutes.";

export function grantLimitMessage(): string {
  return "You have used all of today's playground sessions. Please try again tomorrow.";
}

export function terminalMessage(
  code: number | "overload" | "not_ready",
  draining: boolean,
): string {
  if (draining && code === 1001)
    return "The fleet is rolling. Start another session when capacity returns.";
  if (code === 1006)
    return "Connection lost. Your session cannot be resumed; please start another.";
  if (code === 402) return "This account is out of credit.";
  if (code === 401 || code === 403) return "Sign in to try the playground.";
  if (code === "not_ready")
    return "The fleet is starting up. Please try again in a moment.";
  if (code === "overload") return terminalMessage(503, draining);
  if (code === 503 || code === 1013) return AT_CAPACITY_DETAIL;
  return `The session ended before its final transcript arrived (code ${code}).`;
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
