import { expect, test } from "@playwright/test";
import { acceptSession, appSockets, openPlayground } from "./fixtures";

test("has the baseline accessible document structure", async ({ page }) => {
  const assertNoUnexpectedApiRequests = await openPlayground(page);
  await expect(page.locator("h1")).toHaveCount(1);
  await expect(page).toHaveTitle("SpeechRelay playground");
  await expect(page.getByRole("main")).toHaveCount(1);

  const buttons = page.getByRole("button");
  for (let index = 0; index < (await buttons.count()); index += 1)
    await expect(buttons.nth(index)).not.toHaveAccessibleName("");

  // The notice is a <section aria-labelledby=...>, whose region role is
  // IMPLICIT: there is no literal role attribute for an xpath to match.
  const region = page.getByRole("region", { name: "Eight-speaker playground" });
  await expect(region).toContainText(
    "up to eight speakers per session, four at a time",
  );
  await expect(region).toHaveAttribute("aria-labelledby", /.+/);
  const labelId = await region.getAttribute("aria-labelledby");
  await expect(page.locator(`#${labelId}`)).toHaveCount(1);

  const images = page.locator("img");
  for (let index = 0; index < (await images.count()); index += 1)
    await expect(images.nth(index)).toHaveAttribute("alt", /.*/);
  assertNoUnexpectedApiRequests();
});

// #119: a visitor who cannot see the card must still learn what the session is
// doing, why it stopped, and where the keyboard is afterwards.
test("announces phases, focuses a refusal and returns focus to Start", async ({
  page,
}) => {
  const assertNoUnexpectedApiRequests = await openPlayground(page);
  // The transcript's result note is a second status line (#161).
  const status = page.locator("#playground-status");
  const start = page.getByRole("button", { name: "Start microphone" });
  await expect(status).toHaveText(/your browser asks to use your microphone/);

  await start.focus();
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await appSockets(page)).length).toBe(1);
  await acceptSession(page);
  await expect(status).toHaveText(
    "Listening. Talk, and the transcript appears below.",
  );
  // Start leaves once audio flows, so focus moves to the action that keeps
  // the transcript.
  await expect(
    page.getByRole("button", { name: "Finish session" }),
  ).toBeFocused();
  await page.evaluate(() =>
    window.__driveSocket({
      type: "transcript.partial",
      speaker: "speaker_0",
      revision: 1,
      stable_prefix_words: 0,
      appended: ["spoken"],
      open_word: "",
    }),
  );
  await expect(page.getByText("spoken")).toBeVisible();
  await expect(status).not.toContainText("spoken");

  await page.evaluate(() =>
    window.__driveSocket({ type: "error", code: "overload" }),
  );
  await expect(
    page.getByRole("heading", { name: "All sessions are busy" }),
  ).toBeFocused();
  await expect(status).toHaveText("");

  // Preserve the earned transcript before offering the destructive reset:
  // the keep actions come first, then the words, then clearing (#302).
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("button", { name: "Download transcript", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("button", { name: "Copy transcript", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("region", { name: "Conversation" }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("button", { name: "Clear transcript and start over" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(start).toBeFocused();
  assertNoUnexpectedApiRequests();
});
