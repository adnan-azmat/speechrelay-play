import {
  EXPORT_SO_FAR,
  EXPORT_UNCONFIRMED,
  STOPPED_TITLE,
  TRANSCRIPT_NOTE_PREFIX,
  TRANSCRIPT_NOT_SAVED,
} from "../src/lib/messages";
import { expect, test } from "@playwright/test";
import { expectInOrder, openPlayground, seedTranscript } from "./fixtures";

// #146: a session that ends after producing text, however it ends, leaves that
// text with Copy and Download, and nothing labelled "Try again" throws it away.
for (const [ending, heading] of [
  ["close 1006", "Unable to continue"],
  ["drain then close 1001", "Unable to continue"],
  ["overload", "All sessions are busy"],
  ["completed", "Session complete"],
] as const) {
  test(`keeps earned text recoverable after ${ending}`, async ({ page }) => {
    const assertNoUnexpectedApiRequests = await openPlayground(page);
    await seedTranscript(page);
    await page.evaluate((ending) => {
      if (ending === "overload")
        window.__driveSocket({ type: "error", code: "overload" });
      if (ending === "completed")
        window.__driveSocket({ type: "session.completed" });
      if (ending.startsWith("drain"))
        window.__driveSocket({ type: "drain.notice" });
      if (ending.includes("close"))
        window.__closeSocketAt(0, ending.endsWith("1001") ? 1001 : 1006);
    }, ending);

    await expect(page.getByRole("heading", { name: heading })).toBeVisible();
    await expect(page.getByText("Slanted, underlined words")).toHaveCount(0);
    await expect(page.getByText("alpha transcript words")).toBeVisible();
    for (const name of ["Copy transcript", "Download transcript"])
      await expect(page.getByRole("button", { name })).toBeVisible();
    // #302: how to keep the words comes before the words, and clearing them
    // comes last. #301: the example conversation is not part of a result,
    // and the help is folded away below it.
    await expectInOrder(
      page.getByRole("heading", { name: heading }),
      page.getByText(TRANSCRIPT_NOT_SAVED),
      page.getByRole("button", { name: "Download transcript", exact: true }),
      page.getByRole("region", { name: "Conversation" }),
      page.getByRole("button", { name: "Clear transcript and start over" }),
      page.getByText("How the playground works", { exact: true }),
    );
    await expect(
      page.getByRole("figure", {
        name: "Illustrative conversation with synthetic voices",
      }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("heading", { name: "How it works" }),
    ).toBeHidden();
    // #189: however the session ends, the next step is the dashboard.
    await expect(
      page.getByRole("link", { name: "Open dashboard" }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(
      0,
    );
    expect(
      await page.evaluate(() => localStorage.length + sessionStorage.length),
    ).toBe(0);

    await page
      .getByRole("button", { name: "Clear transcript and start over" })
      .click();
    await expect(page.getByText("alpha transcript words")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Start microphone" }),
    ).toBeVisible();
    assertNoUnexpectedApiRequests();
  });
}

// #189: the hand-off at the moment it matters goes to the account dashboard,
// and nothing claims a saved session history while storage is off (#107).
test("hands a finished session to the dashboard", async ({ page }) => {
  const assertNoUnexpectedApiRequests = await openPlayground(page);
  await seedTranscript(page);
  await page.evaluate(() =>
    window.__driveSocket({ type: "session.completed" }),
  );
  await expect(
    page.getByRole("heading", { name: "Session complete" }),
  ).toBeVisible();

  const handoff = page.getByRole("link", { name: "Open dashboard" });
  await expect(handoff).toBeVisible();
  await expect(handoff).toHaveAttribute(
    "href",
    "https://playground.example.test/dashboard",
  );
  await expect(page.getByText("View sessions")).toHaveCount(0);
  assertNoUnexpectedApiRequests();
});

// #189 after the storage release: a recorded session links to the history
// page, and the link carries no session id.
test("offers session history after a recorded session", async ({ page }) => {
  const assertNoUnexpectedApiRequests = await openPlayground(page, {
    body: {
      token: "test-only-value",
      expires_at: "2099-01-01T00:00:00.000Z",
      store_content: true,
      retention_seconds: 2592000,
    },
  });
  await seedTranscript(page);
  await page.evaluate(() =>
    window.__driveSocket({ type: "session.completed" }),
  );
  const history = page.getByRole("link", { name: "View in session history" });
  await expect(history).toHaveAttribute(
    "href",
    "https://playground.example.test/dashboard/sessions",
  );
  await expect(
    page.getByRole("link", { name: "Open dashboard" }),
  ).toBeVisible();
  const shots = process.env.SHOT_DIR;
  if (shots) {
    for (const width of [375, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await history.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${shots}/history-${width}.png` });
    }
  }
  await history.focus();
  await expect(history).toBeFocused();
  assertNoUnexpectedApiRequests();
});

test("copies the completed transcript locally", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"], {
    origin: "http://127.0.0.1:3100",
  });
  const assertNoUnexpectedApiRequests = await openPlayground(page);
  await seedTranscript(page);
  const copy = page.getByRole("button", { name: "Copy transcript" });
  await expect(copy).toBeEnabled();
  await copy.click();
  // If a headless Chromium build refuses clipboard access, this direct read is
  // the assertion that reports it instead of silently dropping copy coverage.
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toContain("alpha transcript words");
  assertNoUnexpectedApiRequests();
});

test("downloads the completed transcript as plain text", async ({ page }) => {
  await page.addInitScript(() => {
    const createObjectURL = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (object) => {
      window.sessionStorage.setItem("playwright-download-type", object.type);
      return createObjectURL(object);
    };
  });
  const assertNoUnexpectedApiRequests = await openPlayground(page);
  await seedTranscript(page);
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download transcript" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/\.txt$/);
  await expect
    .poll(() =>
      page.evaluate(() => sessionStorage.getItem("playwright-download-type")),
    )
    .toBe("text/plain");
  expect(await download.createReadStream()).not.toBeNull();
  const stream = await download.createReadStream();
  let text = "";
  for await (const chunk of stream!) text += chunk.toString();
  expect(text).toContain("alpha transcript words");
  assertNoUnexpectedApiRequests();
});

// #297: the file and the clipboard carry the same completeness answer as the
// screen, ahead of the speech, so a reader who never saw the page knows
// whether it is all of it.
for (const [ending, heading, note] of [
  ["still running", null, EXPORT_SO_FAR],
  ["completed", "Session complete", null],
  ["stopped", STOPPED_TITLE, EXPORT_UNCONFIRMED],
  ["close 1006", "Unable to continue", EXPORT_UNCONFIRMED],
  ["finish timeout", "The final transcript did not arrive", EXPORT_UNCONFIRMED],
] as const) {
  test(`exports say whether the transcript is complete: ${ending}`, async ({
    page,
    context,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"], {
      origin: "http://127.0.0.1:3100",
    });
    await page.clock.install();
    const assertNoUnexpectedApiRequests = await openPlayground(page);
    await seedTranscript(page);
    if (ending === "completed")
      await page.evaluate(() =>
        window.__driveSocket({ type: "session.completed" }),
      );
    if (ending === "stopped")
      await page
        .getByRole("button", { name: "Stop without final transcript" })
        .click();
    if (ending === "close 1006")
      await page.evaluate(() => window.__closeSocketAt(0, 1006));
    if (ending === "finish timeout") {
      await page.getByRole("button", { name: "Finish session" }).click();
      await page.clock.fastForward(35_000);
    }
    if (heading)
      await expect(page.getByRole("heading", { name: heading })).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Session complete" }),
    ).toHaveCount(ending === "completed" ? 1 : 0);

    const expected = [
      note ? `${TRANSCRIPT_NOTE_PREFIX} ${note}` : "",
      "Speaker 1\nalpha transcript words",
    ]
      .filter(Boolean)
      .join("\n\n");
    await page.getByRole("button", { name: /^Copy transcript/ }).click();
    await expect
      .poll(() => page.evaluate(() => navigator.clipboard.readText()))
      .toBe(expected);
    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: /^Download transcript/ }).click();
    const stream = await (await downloadPromise).createReadStream();
    let text = "";
    for await (const chunk of stream!) text += chunk.toString();
    expect(text).toBe(expected);
    assertNoUnexpectedApiRequests();
  });
}

// #161: a copy that fails is announced, not only printed.
test("announces that copy is unavailable", async ({ page }) => {
  await page.addInitScript(() => {
    navigator.clipboard.writeText = async () => {
      throw new DOMException("denied", "NotAllowedError");
    };
  });
  const assertNoUnexpectedApiRequests = await openPlayground(page);
  await seedTranscript(page);
  await page.getByRole("button", { name: "Copy transcript" }).click();
  await expect(
    page.getByRole("region", { name: "Transcript" }).getByRole("status"),
  ).toHaveText("Copy is not available in this browser.");
  assertNoUnexpectedApiRequests();
});

// #251: HEAT4 sends words it cannot attribute under `unknown`. They are shown
// as their own turn, not as a numbered speaker, and the download keeps them.
test("shows unattributed words and downloads them", async ({ page }) => {
  const assertNoUnexpectedApiRequests = await openPlayground(page);
  await seedTranscript(page);
  await page.evaluate(() =>
    window.__driveSocket({
      type: "transcript.final",
      speaker: "unknown",
      text: "overlapping words",
    }),
  );
  const turn = page.locator('[data-speaker="unknown"]');
  await expect(turn.getByRole("heading")).toHaveText(/Unknown speaker/);
  await expect(turn).toContainText("overlapping words");
  await expect(
    page.getByRole("list", { name: "Speakers" }).getByText("Unknown speaker"),
  ).toHaveCount(0);
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download transcript" }).click();
  const stream = await (await downloadPromise).createReadStream();
  let text = "";
  for await (const chunk of stream!) text += chunk.toString();
  expect(text).toContain("Unknown speaker\noverlapping words");
  assertNoUnexpectedApiRequests();
});
