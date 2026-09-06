import { expect, test } from "@playwright/test";
import {
  acceptSession,
  appSocket,
  openPlayground,
  startSession,
} from "./fixtures";

// The app holds ten seconds of audio before dropping any
// (AUDIO_MAX_PENDING_SAMPLES = 16_000 * 10), and the fake media device
// produces audio in real time, so this test needs more than ten seconds.
test.setTimeout(120_000);

test("holds audio back under sustained backpressure and says so at the end", async ({
  page,
}) => {
  const assertNoUnexpectedApiRequests = await openPlayground(page);
  await startSession(page);
  await acceptSession(page);
  await page.evaluate(() => window.__setBufferedAmount(0, 200_000));
  await page.waitForTimeout(1_000);

  const initialFrames = (await appSocket(page))?.sent.filter(
    (frame) => frame.binary,
  ).length;
  expect(initialFrames).toBeDefined();
  const holdUntil = Date.now() + 12_000;

  await expect
    .poll(
      async () => {
        await page.evaluate(() => window.__setBufferedAmount(0, 200_000));
        const frames = (await appSocket(page))?.sent.filter(
          (frame) => frame.binary,
        ).length;
        return Date.now() >= holdUntil ? frames : undefined;
      },
      { timeout: 15_000 },
    )
    .toBe(initialFrames);

  await page.evaluate(() =>
    window.__driveSocket({ type: "session.completed" }),
  );
  await expect
    .poll(
      async () =>
        page
          .getByRole("heading", { name: "Session complete" })
          .locator("..")
          .innerText(),
      { timeout: 60_000 },
    )
    .toMatch(
      /Some audio was dropped because the connection could not keep up \(([0-9]+(?:\.[0-9]+)?) s\)\./,
    );
  const message = await page
    .getByRole("heading", { name: "Session complete" })
    .locator("..")
    .innerText();
  expect(
    Number(
      message.match(
        /connection could not keep up \(([0-9]+(?:\.[0-9]+)?) s\)/,
      )?.[1],
    ),
  ).toBeGreaterThan(0);
  assertNoUnexpectedApiRequests();
});
