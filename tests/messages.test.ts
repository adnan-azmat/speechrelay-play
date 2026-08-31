import { describe, expect, it } from "vitest";
import {
  AT_CAPACITY_DETAIL,
  closeOutcome,
  grantLimitMessage,
  terminalMessage,
} from "@/lib/messages";

describe("terminalMessage", () => {
  it("preserves the draining message", () => {
    expect(terminalMessage(1001, true)).toBe(
      "The fleet is rolling. Start another session when capacity returns.",
    );
  });

  it("maps connection, credit, and sign-in failures", () => {
    expect(terminalMessage(1006, false)).toBe(
      "Connection lost. Your session cannot be resumed; please start another.",
    );
    expect(terminalMessage(402, false)).toBe("This account is out of credit.");
    expect(terminalMessage(401, false)).toBe("Sign in to try the playground.");
    expect(terminalMessage(403, false)).toBe("Sign in to try the playground.");
  });

  it("maps overload responses and 1013 closes to capacity", () => {
    expect(terminalMessage("overload", false)).toBe(AT_CAPACITY_DETAIL);
    expect(terminalMessage(503, false)).toBe(AT_CAPACITY_DETAIL);
    expect(terminalMessage(1013, false)).toBe(AT_CAPACITY_DETAIL);
  });

  it("maps a not-ready handshake", () => {
    expect(terminalMessage("not_ready", false)).toBe(
      "The fleet is starting up. Please try again in a moment.",
    );
  });

  it("includes unmapped close codes in the fallback", () => {
    expect(terminalMessage(1011, false)).toBe(
      "The session ended before its final transcript arrived (code 1011).",
    );
    expect(terminalMessage(1001, false)).toBe(
      "The session ended before its final transcript arrived (code 1001).",
    );
    expect(terminalMessage(999, false)).toBe(
      "The session ended before its final transcript arrived (code 999).",
    );
  });
});

describe("grantLimitMessage", () => {
  it("explains that today's playground session limit is used", () => {
    expect(grantLimitMessage()).toBe(
      "You have used all of today's playground sessions. Please try again tomorrow.",
    );
  });
});

describe("closeOutcome", () => {
  const open = { terminal: false, refused: false };

  it("changes nothing after a server refusal", () => {
    // The regression: the worker sends its error event BEFORE closing, so a
    // close that returned an outcome here would overwrite "all sessions are
    // busy" with the generic session-ended message.
    expect(closeOutcome(1013, false, { terminal: false, refused: true })).toBe(
      null,
    );
    expect(closeOutcome(4400, false, { terminal: false, refused: true })).toBe(
      null,
    );
  });

  it("changes nothing after a completed session", () => {
    expect(closeOutcome(1000, false, { terminal: true, refused: false })).toBe(
      null,
    );
  });

  it("reads an unheralded 1013 as capacity", () => {
    expect(closeOutcome(1013, false, open)).toEqual({
      phase: "at capacity",
      message: AT_CAPACITY_DETAIL,
    });
  });

  it("routes auth closes to sign in and everything else to error", () => {
    expect(closeOutcome(401, false, open)).toEqual({
      phase: "sign in",
      message: "Sign in to try the playground.",
    });
    expect(closeOutcome(403, false, open)?.phase).toBe("sign in");
    expect(closeOutcome(1006, false, open)).toEqual({
      phase: "error",
      message:
        "Connection lost. Your session cannot be resumed; please start another.",
    });
    expect(closeOutcome(1001, true, open)).toEqual({
      phase: "error",
      message:
        "The fleet is rolling. Start another session when capacity returns.",
    });
  });
});
