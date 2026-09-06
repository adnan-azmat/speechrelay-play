import { expect, test } from "@playwright/test";
import { appSockets, openPlayground, seedTranscript } from "./fixtures";

test("does not reconnect after an unexpected close, and keeps the transcript", async ({
  page,
}) => {
  const assertNoUnexpectedApiRequests = await openPlayground(page);
  await seedTranscript(page);
  await page.evaluate(() => window.__closeSocketAt(0, 1006));

  await expect(
    page.getByText(
      "Connection lost. Your session cannot be resumed; please start another.",
    ),
  ).toBeVisible();
  await expect(page.getByText("alpha transcript words")).toBeVisible();
  await expect
    .poll(async () => (await appSockets(page)).length, { timeout: 3_500 })
    .toBe(1);
  assertNoUnexpectedApiRequests();
});

test("starts a clean second session and ignores the old socket", async ({
  page,
}) => {
  const assertNoUnexpectedApiRequests = await openPlayground(page);
  await seedTranscript(page);
  await page.evaluate(() => window.__closeSocketAt(0, 1006));

  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(
    page.getByRole("button", { name: "Start microphone" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Start microphone" }).click();
  // appSocket finds the old socket first, so wait for the new socket by count.
  await expect.poll(async () => (await appSockets(page)).length).toBe(2);
  await page.evaluate(() =>
    window.__driveSocketAt(1, { type: "session.accepted" }),
  );
  await page.evaluate(() =>
    window.__driveSocketAt(0, {
      type: "transcript.final",
      speaker: "speaker_0",
      text: "old socket text",
    }),
  );

  await expect(page.getByText("old socket text")).toHaveCount(0);
  expect((await appSockets(page))[0]?.closed).toBe(true);
  await expect
    .poll(async () =>
      page.evaluate(() => window.__playwrightSockets[0]?.onmessage === null),
    )
    .toBe(true);
  assertNoUnexpectedApiRequests();
});
