import { expect, test } from "@playwright/test";
import {
  acceptSession,
  appSocket,
  openPlayground,
  startSession,
} from "./fixtures";

// Only the in-document journey is a browser gate. A cross-document navigation
// destroys the very context that would observe the old page's socket, so
// `closed` reads back `undefined` no matter what the app did -- and React
// unmount effects are not guaranteed to run on page unload anyway, so the
// browser, not the app, is what closes that socket. Component unmount is
// covered where it is actually observable, by
// `tests/playground-lifecycle.test.tsx` ("disposes the session and isolates
// handlers during unmount").
test("cleans up the socket and microphone tracks after stopping without a final transcript", async ({
  page,
}) => {
  const assertNoUnexpectedApiRequests = await openPlayground(page);
  await startSession(page);
  await acceptSession(page);

  await page
    .getByRole("button", {
      name: "Stop without final transcript",
    })
    .click();

  await expect
    .poll(async () => ({
      closed: (await appSocket(page))?.closed,
      tracksEnded: await page.evaluate(() =>
        window.__playwrightTracks.every(
          (track) => track.readyState === "ended",
        ),
      ),
    }))
    .toEqual({ closed: true, tracksEnded: true });
  assertNoUnexpectedApiRequests();
});

// The unmount teardown must run only on unmount. Listing a per-render function
// as the effect's dependency would run it on every re-render, ending a live
// session at the first meter tick or clock update (#319).
test("keeps the socket and microphone open while a session re-renders", async ({
  page,
}) => {
  await openPlayground(page);
  await startSession(page);
  await acceptSession(page);
  await page.evaluate(() =>
    window.__driveSocket({
      type: "transcript.final",
      speaker: "speaker_0",
      text: "still listening",
    }),
  );
  await expect(page.getByText("00:02", { exact: true })).toBeVisible();

  expect(await appSocket(page)).toMatchObject({ closed: false });
  const tracks = await page.evaluate(() =>
    window.__playwrightTracks.map((track) => track.readyState),
  );
  expect(tracks.length).toBeGreaterThan(0);
  expect(tracks.every((state) => state === "live")).toBe(true);
  await expect(page.getByText("still listening")).toBeVisible();
});
