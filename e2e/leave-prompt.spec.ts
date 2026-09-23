import { expect, test, type Page } from "@playwright/test";
import { openPlayground, seedTranscript } from "./fixtures";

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
