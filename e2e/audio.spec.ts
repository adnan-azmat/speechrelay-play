import { expect, test } from "@playwright/test";
import {
  acceptSession,
  appSocket,
  openPlayground,
  silentMicrophone,
  startSession,
} from "./fixtures";

test("sends 320 ms PCM audio only after session acceptance", async ({
  page,
}) => {
  const assertNoUnexpectedApiRequests = await openPlayground(page);
  await startSession(page);
  await expect
    .poll(async () =>
      (await appSocket(page))?.sent.some((frame) => frame.binary),
    )
    .toBe(false);

  await acceptSession(page);
  await expect
    .poll(async () =>
      (await appSocket(page))?.sent.filter((frame) => frame.binary),
    )
    .toContainEqual({ binary: true, byteLength: 10240 });
  assertNoUnexpectedApiRequests();
});

// #164: the meter must follow the real signal. Chromium's fake capture device
// plays a tone, and the silent fixture delivers digital silence like a muted
// input, so the same page has to tell the two apart.
test("shows the microphone level while sound arrives", async ({ page }) => {
  const assertNoUnexpectedApiRequests = await openPlayground(page);
  await startSession(page);
  await acceptSession(page);
  // The fake device beeps in short bursts, so a backing-off poll can keep
  // sampling between them; check every animation frame for the bars and the
  // words agreeing.
  await page.waitForFunction(
    () => {
      const meter = document.querySelector('[role="meter"]');
      return (
        Number(meter?.getAttribute("aria-valuenow")) > 0 &&
        meter?.nextElementSibling?.textContent === "Hearing sound"
      );
    },
    undefined,
    { polling: "raf", timeout: 10_000 },
  );
  assertNoUnexpectedApiRequests();
});

test("says when no sound reaches the microphone", async ({ page }) => {
  await silentMicrophone(page);
  const assertNoUnexpectedApiRequests = await openPlayground(page);
  await startSession(page);
  await acceptSession(page);

  await expect(page.getByRole("status")).toHaveText(
    /no sound is reaching SpeechRelay from your microphone/,
    { timeout: 10_000 },
  );
  await expect(
    page.getByRole("meter", { name: "Microphone level" }),
  ).toHaveAttribute("aria-valuenow", "0");
  assertNoUnexpectedApiRequests();
});

test("keeps the level as text without moving bars under reduced motion", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const assertNoUnexpectedApiRequests = await openPlayground(page);
  await startSession(page);
  await acceptSession(page);

  await expect(page.getByText(/^(Hearing sound|Quiet)$/)).toBeVisible();
  await expect(
    page.getByRole("meter", { name: "Microphone level" }),
  ).toBeHidden();
  assertNoUnexpectedApiRequests();
});
