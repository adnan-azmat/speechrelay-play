import { expect, test } from "@playwright/test";
import { openPlayground, seedTranscript, trackLeaveGuard } from "./fixtures";
import {
  DELAY_LABEL,
  ENDED_EARLY_TITLE,
  PHASE_STATUS,
  FINISH_TIMEOUT_TITLE,
  SESSION_DETAILS_LABEL,
  SESSION_LENGTH_LABEL,
  SESSION_STATE_LISTENING,
  TRANSCRIPT_NOT_SAVED,
  TRANSCRIPT_UNCONFIRMED,
} from "../src/lib/messages";

// #201: the worker accepts stream.end and then says nothing — it crashed, the
// fleet scaled to zero, or the socket stalled while still open. The page used
// to sit on "Finishing the session" for ever with Finish disabled.
test("ends the session when the final transcript never arrives", async ({
  page,
}) => {
  await page.clock.install();
  const assertNoUnexpectedApiRequests = await openPlayground(page);
  await seedTranscript(page);

  await page.getByRole("button", { name: "Finish session" }).click();
  await expect(page.locator("#playground-status")).toHaveText(
    /Finishing the session/,
  );

  await page.clock.fastForward(35_000);

  await expect(
    page.getByRole("heading", { name: FINISH_TIMEOUT_TITLE }),
  ).toBeVisible();
  await expect(page.getByText("alpha transcript words")).toBeVisible();
  await expect(page.getByText(TRANSCRIPT_UNCONFIRMED)).toBeVisible();
  for (const name of ["Copy transcript", "Download transcript"])
    await expect(page.getByRole("button", { name })).toBeEnabled();
  await expect(
    page.getByRole("button", { name: "Clear transcript and start over" }),
  ).toBeVisible();
  assertNoUnexpectedApiRequests();
});

// #284: Chromium's real worklet answers the flush, which is what normally
// releases the microphone. With the flush request swallowed, the timeout alone
// must stop the tracks and close the audio context.
test("releases the microphone when the flush is never acknowledged", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const post = MessagePort.prototype.postMessage;
    MessagePort.prototype.postMessage = function (
      this: MessagePort,
      ...args: Parameters<MessagePort["postMessage"]>
    ) {
      if ((args[0] as { flush?: boolean } | null)?.flush) return;
      return post.apply(this, args);
    } as MessagePort["postMessage"];
    const contexts: AudioContext[] = [];
    (window as unknown as { __contexts: AudioContext[] }).__contexts = contexts;
    const Native = window.AudioContext;
    window.AudioContext = class extends Native {
      constructor(options?: AudioContextOptions) {
        super(options);
        contexts.push(this);
      }
    };
  });
  await page.clock.install();
  const assertNoUnexpectedApiRequests = await openPlayground(page);
  await seedTranscript(page);
  const capture = () =>
    page.evaluate(() => ({
      tracks: window.__playwrightTracks.map((track) => track.readyState),
      contexts: (
        window as unknown as { __contexts: AudioContext[] }
      ).__contexts.map((context) => context.state),
      ended: window.__playwrightSockets[0]!.sent.some((frame) =>
        frame.value?.includes('"stream.end"'),
      ),
    }));

  await page.getByRole("button", { name: "Finish session" }).click();
  await page.clock.fastForward(20_000);
  expect(await capture()).toEqual({
    tracks: ["live"],
    contexts: ["running"],
    ended: false,
  });

  await page.clock.fastForward(15_000);
  await expect(
    page.getByRole("heading", { name: FINISH_TIMEOUT_TITLE }),
  ).toBeFocused();
  await expect
    .poll(capture)
    .toEqual({ tracks: ["ended"], contexts: ["closed"], ended: false });
  expect(await page.evaluate(() => window.__playwrightSockets[0]!.closed)).toBe(
    true,
  );
  await expect(page.getByText("alpha transcript words")).toBeVisible();
  assertNoUnexpectedApiRequests();
});

test("keeps its ordinary ending when the final transcript arrives", async ({
  page,
}) => {
  await page.clock.install();
  const assertNoUnexpectedApiRequests = await openPlayground(page);
  await seedTranscript(page);

  await page.getByRole("button", { name: "Finish session" }).click();
  await page.evaluate(() =>
    window.__driveSocket({ type: "session.completed" }),
  );
  await page.clock.fastForward(60_000);

  await expect(
    page.getByRole("heading", { name: "Session complete" }),
  ).toBeVisible();
  await expect(page.getByText(TRANSCRIPT_UNCONFIRMED)).toHaveCount(0);
  assertNoUnexpectedApiRequests();
});

// #247: a scale-in drains the worker. The page warns at the notice and calls
// the cancelled completion that follows an early end, not a complete one.
test("warns before a drain and says the drained session ended early", async ({
  page,
}) => {
  const assertNoUnexpectedApiRequests = await openPlayground(page);
  await seedTranscript(page);

  await page.evaluate(() => window.__driveSocket({ type: "drain.notice" }));
  await expect(page.locator("#playground-status")).toBeVisible();
  await expect(page.locator("#playground-status")).toHaveText(
    PHASE_STATUS.draining,
  );
  await expect(
    page.getByRole("button", { name: "Finish session" }),
  ).toBeEnabled();

  await page.evaluate(() => {
    window.__driveSocket({ type: "session.completed", reason: "cancelled" });
    window.__closeSocketAt(0, 1001);
  });
  await expect(
    page.getByRole("heading", { name: ENDED_EARLY_TITLE }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Session complete" }),
  ).toHaveCount(0);
  await expect(page.getByText("alpha transcript words")).toBeVisible();
  assertNoUnexpectedApiRequests();
});

// #188: the strip is the running session's visible state, its clock is not a
// live region, the observed delay is behind a disclosure, and the duration
// freezes into the result summary.
test("shows the listening state and elapsed time, and freezes it on Finish", async ({
  page,
}) => {
  await page.clock.install();
  const assertNoUnexpectedApiRequests = await openPlayground(page);
  await seedTranscript(page);

  await expect(
    page.getByText(SESSION_STATE_LISTENING, { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("00:00", { exact: true })).toBeVisible();
  await expect(page.locator("#playground-status")).not.toContainText("00:00");

  await expect(page.getByText(DELAY_LABEL)).toBeHidden();
  await page.getByText(SESSION_DETAILS_LABEL).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText(DELAY_LABEL)).toBeVisible();

  await page.clock.fastForward(65_000);
  await expect(page.getByText("01:05", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Finish session" }).click();
  await page.evaluate(() =>
    window.__driveSocket({ type: "session.completed" }),
  );
  await expect(page.getByText(`${SESSION_LENGTH_LABEL} 01:05`)).toBeVisible();
  assertNoUnexpectedApiRequests();
});

// #187: until sessions are stored, the transcript exists only in this tab.
test("warns that the transcript is unsaved until it is exported", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"], {
    origin: "http://127.0.0.1:3100",
  });
  await trackLeaveGuard(page);
  const assertNoUnexpectedApiRequests = await openPlayground(page);
  await seedTranscript(page);

  await expect(page.getByText(TRANSCRIPT_NOT_SAVED)).toBeVisible();
  expect(
    await page.evaluate(() => window.__leaveGuardRegistered === true),
  ).toBe(true);

  await page.getByRole("button", { name: "Copy transcript" }).click();

  await expect(page.getByText(TRANSCRIPT_NOT_SAVED)).toHaveCount(0);
  expect(
    await page.evaluate(() => window.__leaveGuardRegistered === true),
  ).toBe(false);
  assertNoUnexpectedApiRequests();
});
