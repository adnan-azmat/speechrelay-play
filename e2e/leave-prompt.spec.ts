import { expect, test, type Page } from "@playwright/test";
import { openPlayground, seedTranscript } from "./fixtures";
import { TRANSCRIPT_NOT_SAVED } from "../src/lib/messages";

// #187: the prompt itself, not just the listener. Chromium raises a
// beforeunload dialog only after a user gesture, which seedTranscript's
// clicks provide; Playwright reports it as a dialog of type "beforeunload".
function recordLeavePrompts(page: Page) {
  const prompts: string[] = [];
  page.on("dialog", (dialog) => {
    prompts.push(dialog.type());
    void dialog.dismiss();
  });
  return prompts;
}

async function finish(page: Page) {
  await page.getByRole("button", { name: "Finish session" }).click();
  await page.evaluate(() =>
    window.__driveSocket({ type: "session.completed" }),
  );
  await expect(
    page.getByRole("heading", { name: "Session complete" }),
  ).toBeVisible();
}

test("asks before a reload or header link drops an unsaved transcript", async ({
  page,
}) => {
  await openPlayground(page);
  await seedTranscript(page);
  const prompts = recordLeavePrompts(page);

  // A dismissed prompt cancels the reload, so its load never comes.
  await page.reload({ timeout: 2_000 }).catch(() => {});
  await expect.poll(() => prompts).toEqual(["beforeunload"]);
  await expect(page.getByText("alpha transcript words")).toBeVisible();

  await page
    .getByRole("banner")
    .getByRole("link", { name: "SpeechRelay" })
    .click({ noWaitAfter: true });
  await expect.poll(() => prompts).toEqual(["beforeunload", "beforeunload"]);
  await expect(page.getByText("alpha transcript words")).toBeVisible();
});

for (const exportAction of [
  "Download transcript",
  "Clear transcript and start over",
]) {
  test(`leaves without asking after "${exportAction}"`, async ({ page }) => {
    await openPlayground(page);
    await seedTranscript(page);
    await finish(page);
    await page.getByRole("button", { name: exportAction }).click();
    const prompts = recordLeavePrompts(page);

    await page.reload();
    expect(prompts).toEqual([]);
  });
}

// #290: an export covers the text it exported. Words that arrive after a
// download taken while recording bring the prompt back, and so does the
// Finish that turns "so far" into the confirmed transcript. Driven from the
// keyboard throughout.
test("asks again when the transcript changes after an early download", async ({
  page,
}) => {
  await openPlayground(page);
  await seedTranscript(page);
  const prompts = recordLeavePrompts(page);
  const download = async (name: RegExp) => {
    const done = page.waitForEvent("download");
    await page.getByRole("button", { name }).focus();
    await page.keyboard.press("Enter");
    await done;
  };

  await download(/^Download transcript so far$/);
  await expect(page.getByText(TRANSCRIPT_NOT_SAVED)).toHaveCount(0);

  await page.evaluate(() =>
    window.__driveSocket({
      type: "transcript.final",
      speaker: "speaker_1",
      text: "later uncopied words",
    }),
  );
  await expect(page.getByText(TRANSCRIPT_NOT_SAVED)).toBeVisible();
  const header = page.getByRole("banner").getByRole("link", {
    name: "SpeechRelay",
  });
  await header.focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => prompts).toEqual(["beforeunload"]);
  await expect(page.getByText("later uncopied words")).toBeVisible();

  await download(/^Download transcript so far$/);
  await expect(page.getByText(TRANSCRIPT_NOT_SAVED)).toHaveCount(0);
  await page.getByRole("button", { name: "Finish session" }).focus();
  await page.keyboard.press("Enter");
  await page.evaluate(() =>
    window.__driveSocket({ type: "session.completed" }),
  );
  await expect(
    page.getByRole("heading", { name: "Session complete" }),
  ).toBeFocused();
  await expect(page.getByText(TRANSCRIPT_NOT_SAVED)).toBeVisible();

  await download(/^Download transcript$/);
  await expect(page.getByText(TRANSCRIPT_NOT_SAVED)).toHaveCount(0);
  await page.reload();
  expect(prompts).toEqual(["beforeunload"]);
});
