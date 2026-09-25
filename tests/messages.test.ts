import { describe, expect, it } from "vitest";
import {
  AT_CAPACITY_DETAIL,
  AUDIO_PROCESSING_FAILURE,
  microphoneFailure,
  closeOutcome,
  formatDuration,
  neverReached,
  grantLimitMessage,
  quotaWarningMessage,
  terminalMessage,
  tokenFailure,
  workerRefusal,
} from "@/lib/messages";

describe("terminalMessage", () => {
  it("preserves the draining message", () => {
    expect(terminalMessage(1001, true)).toBe(
      "The service is restarting and ended this session. You can start a new session; it may be refused until the service is back.",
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
      "The service is starting up. Please try again in a moment.",
    );
  });

  // #176: the fallback leads with plain words and what to do next; the close
  // code survives only as a footnote for a bug report.
  it("gives an unmapped close plain recovery copy with the code as a footnote", () => {
    for (const code of [1011, 1001, 999]) {
      const message = terminalMessage(code, false);
      expect(message).toContain(
        "The session ended before its final transcript arrived, so it may not be complete. Start another session to try again.",
      );
      expect(message.endsWith(`(Code ${code}.)`)).toBe(true);
    }
  });
});

describe("formatDuration (#188)", () => {
  it("renders mm:ss with both parts padded", () => {
    expect(formatDuration(0)).toBe("00:00");
    expect(formatDuration(5)).toBe("00:05");
    expect(formatDuration(65)).toBe("01:05");
    expect(formatDuration(3600)).toBe("60:00");
  });

  it("floors a fraction of a second and never goes negative", () => {
    expect(formatDuration(65.9)).toBe("01:05");
    expect(formatDuration(-3)).toBe("00:00");
  });
});

describe("grantLimitMessage", () => {
  it("explains that today's playground session limit is used", () => {
    expect(grantLimitMessage()).toBe(
      "You have used all of today's playground sessions. Please try again tomorrow.",
    );
  });
});

describe("neverReached (#200)", () => {
  const open = { terminal: false, refused: false };

  it("recognises an abnormal close before acceptance", () => {
    expect(neverReached(1006, false, open)).toBe(true);
  });

  it("leaves a 1006 during a live session as a lost connection", () => {
    // Accepted means the worker answered, so something really did drop.
    expect(neverReached(1006, true, open)).toBe(false);
  });

  it("claims nothing when the close carries its own reason", () => {
    // 1013 is capacity and 1001 is a drain; both say what happened already.
    for (const code of [1000, 1001, 1013, 401, 403]) {
      expect(neverReached(code, false, open), String(code)).toBe(false);
    }
  });

  it("changes nothing after a refusal or a completed session", () => {
    expect(neverReached(1006, false, { terminal: false, refused: true })).toBe(
      false,
    );
    expect(neverReached(1006, false, { terminal: true, refused: false })).toBe(
      false,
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
        "The service is restarting and ended this session. You can start a new session; it may be refused until the service is back.",
    });
  });
});

describe("tokenFailure", () => {
  it("maps every row of the precedence table to its kind", () => {
    expect(tokenFailure(401)?.kind).toBe("auth");
    expect(tokenFailure(403, "playground_lifetime_exhausted")?.kind).toBe(
      "exhausted",
    );
    expect(tokenFailure(403, "playground_account_unverified")?.kind).toBe(
      "unverified",
    );
    expect(tokenFailure(403, "no_organization")?.kind).toBe("unavailable");
    expect(tokenFailure(404)?.kind).toBe("unavailable");
    expect(tokenFailure(429)?.kind).toBe("throttled");
    expect(tokenFailure(500, "configuration_error")?.kind).toBe("unavailable");
    expect(tokenFailure(500)?.kind).toBe("busy");
    expect(tokenFailure(503)?.kind).toBe("busy");
    expect(tokenFailure(403)?.kind).toBe("unknown");
  });

  it("never sends a spent allowance back through sign-in", () => {
    // A user whose allowance is spent must never be sent back through
    // sign-in: offering the link is what turns a refusal into a loop.
    const failure = tokenFailure(403, "playground_lifetime_exhausted");
    expect(failure?.signIn).toBe(false);
    expect(failure?.detail).toContain("Signing in again will not add more.");
  });

  it("still offers sign-in for a missing session", () => {
    expect(tokenFailure(401)?.signIn).toBe(true);
  });

  it("offers sign-in only for auth and unverified", () => {
    const cases: Array<[number, string | undefined]> = [
      [401, undefined],
      [403, "playground_account_unverified"],
      [403, "playground_lifetime_exhausted"],
      [403, "no_organization"],
      [404, undefined],
      [429, undefined],
      [500, "configuration_error"],
      [500, undefined],
      [503, undefined],
      [403, undefined],
      [418, "teapot"],
    ];
    for (const [status, code] of cases) {
      const failure = tokenFailure(status, code);
      expect(failure).not.toBeNull();
      if (failure?.kind === "auth" || failure?.kind === "unverified") {
        expect(failure.signIn).toBe(true);
      } else {
        expect(failure?.signIn).toBe(false);
      }
    }
  });

  it("returns null below 400", () => {
    expect(tokenFailure(201)).toBeNull();
    expect(tokenFailure(200)).toBeNull();
  });

  it("maps unrecognised failures to unknown", () => {
    expect(tokenFailure(403)?.kind).toBe("unknown");
    expect(tokenFailure(418, "teapot")?.kind).toBe("unknown");
  });

  it("marks only busy as retryable", () => {
    expect(tokenFailure(500)?.retryable).toBe(true);
    expect(tokenFailure(401)?.retryable).toBe(false);
    expect(tokenFailure(403, "playground_account_unverified")?.retryable).toBe(
      false,
    );
    expect(tokenFailure(403, "playground_lifetime_exhausted")?.retryable).toBe(
      false,
    );
    expect(tokenFailure(429)?.retryable).toBe(false);
    expect(tokenFailure(404)?.retryable).toBe(false);
    expect(tokenFailure(500, "configuration_error")?.retryable).toBe(false);
    expect(tokenFailure(403)?.retryable).toBe(false);
  });

  it("keeps the throttled detail equal to grantLimitMessage()", () => {
    expect(tokenFailure(429)?.detail).toBe(grantLimitMessage());
  });

  it("uses the exact user-visible strings", () => {
    expect(tokenFailure(401)).toEqual({
      kind: "auth",
      title: "Sign in to try the playground",
      detail:
        "The playground is free, and it needs a SpeechRelay account. Sign in with Google or GitHub, and you will come back here ready to start.",
      retryable: false,
      signIn: true,
    });
    expect(tokenFailure(403, "playground_account_unverified")).toEqual({
      kind: "unverified",
      title: "Link a Google or GitHub account",
      detail:
        "Playground access requires signing in with Google or GitHub, so free time can be counted against one account.",
      retryable: false,
      signIn: true,
    });
    expect(tokenFailure(403, "playground_lifetime_exhausted")).toEqual({
      kind: "exhausted",
      title: "You have used all of your free playground time",
      detail:
        "This account's free playground allowance is used up. Signing in again will not add more.",
      retryable: false,
      signIn: false,
    });
    expect(tokenFailure(429)).toEqual({
      kind: "throttled",
      title: "You have used today's playground sessions",
      detail: grantLimitMessage(),
      retryable: false,
      signIn: false,
    });
    expect(tokenFailure(503)).toEqual({
      kind: "busy",
      title: "The playground could not start a session",
      detail:
        "The playground could not start a session just now. Please try again.",
      retryable: true,
      signIn: false,
    });
    expect(tokenFailure(404)).toEqual({
      kind: "unavailable",
      title: "The playground is not available",
      detail: "The playground is not accepting sessions at the moment.",
      retryable: false,
      signIn: false,
    });
    expect(tokenFailure(418, "teapot")).toEqual({
      kind: "unknown",
      title: "Unable to continue",
      detail:
        "The playground could not start a session, and the reason was not one we recognise.",
      retryable: false,
      signIn: false,
    });
  });
});

describe("quotaWarningMessage", () => {
  it("rounds a normal value", () => {
    expect(quotaWarningMessage(12.4)).toBe(
      "This session has used its free audio allowance and will stop in about 12 s.",
    );
  });

  it("renders a negative value as 0", () => {
    expect(quotaWarningMessage(-5)).toBe(
      "This session has used its free audio allowance and will stop in about 0 s.",
    );
  });

  it("renders NaN as 0", () => {
    expect(quotaWarningMessage(NaN)).toBe(
      "This session has used its free audio allowance and will stop in about 0 s.",
    );
  });
});

describe("microphoneFailure", () => {
  // #164: one sentence once covered a denied permission, a missing device and
  // a broken worklet alike, so the visitor could not tell which fix applied.
  it("gives a denied permission, a missing device and a busy device their own message", () => {
    const titles = ["NotAllowedError", "NotFoundError", "NotReadableError"].map(
      (name) => microphoneFailure(new DOMException("", name)).title,
    );
    expect(new Set(titles).size).toBe(3);
    expect(
      microphoneFailure(new DOMException("", "NotAllowedError")).detail,
    ).toMatch(/Allow microphone access/);
    expect(
      microphoneFailure(new DOMException("", "NotFoundError")).detail,
    ).toMatch(/Connect or turn on a microphone/);
  });

  it("does not blame permissions for an unrecognised failure", () => {
    const unknown = microphoneFailure(
      new TypeError("mediaDevices is undefined"),
    );
    for (const failure of [unknown, AUDIO_PROCESSING_FAILURE])
      expect(`${failure.title} ${failure.detail}`).not.toMatch(/permission/i);
  });
});

// #241: a refusal that is not about capacity said "final transcript … (Code 0)"
// and offered Try again even when the worker said retrying would not help.
describe("workerRefusal", () => {
  it("says a refused start recorded nothing and follows the frame's retryable", () => {
    for (const code of ["forbidden", "validation"]) {
      const refusal = workerRefusal(code, false, false);
      expect(refusal.title).toBe("The session could not start");
      expect(refusal.detail).toContain("nothing was recorded");
      expect(refusal.detail).toContain("Reload the page");
      expect(refusal.detail).not.toMatch(/Code|final transcript/);
      expect(refusal.retryable).toBe(false);
    }
    expect(workerRefusal("validation", false, true)).toMatchObject({
      retryable: true,
      detail: expect.stringMatching(/Try again\.$/),
    });
  });

  it("asks to retry later after an internal failure", () => {
    expect(workerRefusal("internal", false, false).detail).toBe(
      "The service had a problem, so the session did not start and nothing was recorded. Reload the page and try again in a few minutes.",
    );
  });

  it("does not claim nothing was recorded once the session was accepted", () => {
    const refusal = workerRefusal("forbidden", true, false);
    expect(refusal.title).toBe("The session was stopped");
    expect(refusal.detail).not.toContain("nothing was recorded");
  });
});
