import { expect, test } from "@playwright/test";
import { openPlayground, seedTranscript, trackLeaveGuard } from "./fixtures";
import {
  FINISH_TIMEOUT_TITLE,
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
