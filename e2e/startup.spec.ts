import { expect, test } from "@playwright/test";
import {
  acceptSession,
  appSockets,
  openPlayground,
  startSession,
} from "./fixtures";

const timeoutMessage =
  "We could not finish starting the session. Check your connection and try again.";

async function expectStopped(page: import("@playwright/test").Page) {
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.__playwrightTracks.every(
          (track) => track.readyState === "ended",
        ),
      ),
    )
    .toBe(true);
  expect(
    (await appSockets(page)).every(
      (socket) => socket.closed && socket.onmessage === null,
    ),
  ).toBe(true);
}

for (const endpoint of ["account", "status", "token"]) {
  test(`recovers from a stalled ${endpoint} request`, async ({ page }) => {
    await openPlayground(page);
    await expect(page.locator('[aria-label="Account"]')).toContainText("Ada");
    await page.clock.install();
    let calls = 0;
    await page.route(`**/api/playground/${endpoint}`, () => {
      calls += 1;
    });
    await page.getByRole("button", { name: "Start microphone" }).click();
    await expect.poll(() => calls).toBe(1);
    await expect(
      page.getByRole("button", { name: "Cancel start" }),
    ).toBeVisible();
    await page.clock.fastForward(10_000);
    if (endpoint === "status") {
      await expect.poll(() => appSockets(page)).toHaveLength(1);
      await acceptSession(page);
      await expect(
        page.getByRole("button", { name: "Finish session" }),
      ).toBeVisible();
    } else {
      await expect(
        page.getByText(
          endpoint === "account"
            ? "We could not check whether you are signed in. Try again."
            : timeoutMessage,
        ),
      ).toBeVisible();
      await expect(
        page.getByRole("heading", { name: "Unable to continue" }),
      ).toBeFocused();
      await expectStopped(page);
      if (endpoint === "account")
        expect(await page.evaluate(() => window.__getUserMediaCalls)).toBe(0);
      await page.getByRole("button", { name: "Try again" }).click();
      await expect(
        page.getByRole("button", { name: "Start microphone" }),
      ).toBeEnabled();
      expect(await appSockets(page)).toHaveLength(0);
    }
  });
}

test("cancels a pending permission prompt and stops its late stream", async ({
  page,
}) => {
  await openPlayground(page);
  await page.evaluate(() => {
    const original = navigator.mediaDevices.getUserMedia.bind(
      navigator.mediaDevices,
    );
    let release!: () => void;
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    Object.assign(window, { __releasePermission: release });
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      await waiting;
      return original(constraints);
    };
  });
  await page.getByRole("button", { name: "Start microphone" }).click();
  await expect(
    page.getByText(
      "Waiting for you to allow microphone access in your browser.",
    ),
  ).toBeVisible();
  await page.getByRole("button", { name: "Cancel start" }).click();
  await expect(
    page.getByRole("button", { name: "Start microphone" }),
  ).toBeFocused();
  await page.evaluate(() =>
    (
      window as unknown as { __releasePermission: () => void }
    ).__releasePermission(),
  );
  await expect
    .poll(() => page.evaluate(() => window.__playwrightTracks.length))
    .toBeGreaterThan(0);
  await expectStopped(page);
  expect(await appSockets(page)).toHaveLength(0);
  await startSession(page);
  await acceptSession(page);
  await expect(
    page.getByRole("button", { name: "Finish session" }),
  ).toBeVisible();
});

test("times out an open silent socket and starts again only after a fresh gesture", async ({
  page,
}) => {
  await openPlayground(page);
  await page.clock.install();
  await startSession(page);
  await page.clock.fastForward(15_000);
  await expect(page.getByText(timeoutMessage)).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Unable to continue" }),
  ).toBeFocused();
  await expectStopped(page);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(
    page.getByRole("button", { name: "Start microphone" }),
  ).toBeFocused();
  expect(await appSockets(page)).toHaveLength(1);
  await page.getByRole("button", { name: "Start microphone" }).click();
  await expect.poll(() => appSockets(page)).toHaveLength(2);
  await page.evaluate(() =>
    window.__driveSocketAt(1, { type: "session.accepted" }),
  );
  await expect(
    page.getByRole("button", { name: "Finish session" }),
  ).toBeVisible();
});

test("cancels checking before any microphone request and recovers", async ({
  page,
}) => {
  await openPlayground(page);
  await expect(page.locator('[aria-label="Account"]')).toContainText("Ada");
  const stall = () => {};
  await page.route("**/api/playground/account", stall);
  await page.getByRole("button", { name: "Start microphone" }).click();
  await expect(
    page.getByText(
      "Checking that you are signed in and that the playground is available.",
    ),
  ).toBeVisible();
  await page.getByRole("button", { name: "Cancel start" }).click();
  await expect(
    page.getByRole("button", { name: "Start microphone" }),
  ).toBeFocused();
  expect(await page.evaluate(() => window.__getUserMediaCalls)).toBe(0);
  expect(await appSockets(page)).toHaveLength(0);
  await page.unroute("**/api/playground/account", stall);
  await startSession(page);
  await acceptSession(page);
  await expect(
    page.getByRole("button", { name: "Finish session" }),
  ).toBeVisible();
});
