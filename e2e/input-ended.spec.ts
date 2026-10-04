import { expect, test, type Page } from "@playwright/test";
import { openPlayground, seedTranscript, startSession } from "./fixtures";
import {
  INPUT_ENDED_BEFORE_START,
  INPUT_ENDED_DETAIL,
  INPUT_ENDED_TITLE,
} from "../src/lib/messages";

// #306: an unplugged or revoked microphone ends its track. `stop()` fires no
// `ended` event, so the test stops the real fake-device track and dispatches
// the event the browser sends when a source goes away. No hardware unplug is
// claimed.
async function trackContexts(page: Page) {
  await page.addInitScript(() => {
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
}

const endInput = (page: Page) =>
  page.evaluate(() => {
    const track = window.__playwrightTracks[0]!;
    track.stop();
    track.dispatchEvent(new Event("ended"));
  });

const capture = (page: Page) =>
  page.evaluate(() => ({
    tracks: window.__playwrightTracks.map((track) => track.readyState),
    contexts: (
      window as unknown as { __contexts: AudioContext[] }
    ).__contexts.map((context) => context.state),
    ended: window.__playwrightSockets[0]!.sent.some((frame) =>
      frame.value?.includes('"stream.end"'),
    ),
    closed: window.__playwrightSockets[0]!.closed,
  }));

test("finishes a running session when the microphone stops", async ({
  page,
}) => {
  await trackContexts(page);
  const assertNoUnexpectedApiRequests = await openPlayground(page);
  await seedTranscript(page);

  await endInput(page);
  await expect
    .poll(() => capture(page))
    .toEqual({
      tracks: ["ended"],
      contexts: ["closed"],
      ended: true,
      closed: false,
    });
  await page.evaluate(() =>
    window.__driveSocket({
      type: "session.completed",
      reason: "end_of_stream",
    }),
  );

  await expect(
    page.getByRole("heading", { name: INPUT_ENDED_TITLE }),
  ).toBeFocused();
  await expect(page.getByText(INPUT_ENDED_DETAIL)).toBeVisible();
  await expect(page.getByText("alpha transcript words")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Session complete" }),
  ).toHaveCount(0);
  assertNoUnexpectedApiRequests();
});

test("ends a session that has not started and waits for a fresh press", async ({
  page,
}) => {
  await trackContexts(page);
  const assertNoUnexpectedApiRequests = await openPlayground(page);
  await startSession(page);

  await endInput(page);
  await expect(
    page.getByRole("heading", { name: INPUT_ENDED_TITLE }),
  ).toBeFocused();
  await expect(page.getByText(INPUT_ENDED_BEFORE_START.detail)).toBeVisible();
  expect(await capture(page)).toEqual({
    tracks: ["ended"],
    contexts: ["closed"],
    ended: false,
    closed: true,
  });

  await page.getByRole("button", { name: "Try again" }).press("Enter");
  await expect(
    page.getByRole("button", { name: "Start microphone" }),
  ).toBeFocused();
  expect(await page.evaluate(() => window.__getUserMediaCalls)).toBe(1);
  expect(await page.evaluate(() => window.__playwrightSockets.length)).toBe(1);
  assertNoUnexpectedApiRequests();
});
