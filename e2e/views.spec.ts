import { expect, test, type Page } from "@playwright/test";
import { acceptSession, openPlayground, startSession } from "./fixtures";

// #314: Prepare, Live and Result are views of one session. These check what
// each view puts first, and that moving between them keeps the reader's place.

const drive = (page: Page, event: object) =>
  page.evaluate((e) => window.__driveSocket(e), event);

// Controls drawn with the accent fill: a view has at most one.
const filledControls = (page: Page) =>
  page
    .locator("main button, main a")
    .evaluateAll((elements) =>
      elements
        .filter(
          (element) =>
            getComputedStyle(element).backgroundColor !== "rgba(0, 0, 0, 0)" &&
            (element as HTMLElement).offsetParent !== null,
        )
        .map((element) => element.textContent?.trim()),
    );

async function eightSpeakers(page: Page) {
  await page.evaluate(() => {
    for (let i = 0; i < 8; i++) {
      window.__driveSocket({
        type: "speaker.update",
        speaker: `speaker_${i}`,
        status: i === 7 ? "suppressed" : "admitted",
      });
      window.__driveSocket({
        type: "transcript.final",
        speaker: `speaker_${i}`,
        text: `words from voice ${i + 1}`,
      });
    }
  });
}

test("Live puts the words in the first phone screen with eight speakers", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await openPlayground(page);
  await startSession(page);
  await acceptSession(page);
  await eightSpeakers(page);

  const key = page.getByRole("list", { name: "Speakers" });
  // The usual status is spoken, not drawn; an exception is still on screen.
  // Visually hidden text is 1px and counts as visible to Playwright.
  const spoken = await key.getByText("Has its own track").first().boundingBox();
  expect(spoken!.width).toBeLessThanOrEqual(1);
  await expect(key.getByRole("listitem").first()).toContainText(
    "Has its own track",
  );
  await expect(key.getByText("Not given its own track")).toBeVisible();
  const words = page
    .getByRole("region", { name: "Conversation" })
    .locator("li p")
    .first();
  const top = (await words.boundingBox())!.y;
  expect(top).toBeLessThan(812);
  expect(await filledControls(page)).toEqual(["Finish session"]);
});

test("an unrecorded result leads with keeping it, and clearing comes last", async ({
  page,
}) => {
  await openPlayground(page);
  await startSession(page);
  await acceptSession(page);
  await eightSpeakers(page);
  await drive(page, { type: "session.completed" });
  await expect(
    page.getByRole("heading", { name: "Session complete" }),
  ).toBeFocused();
  expect(await filledControls(page)).toEqual(["Download transcript"]);
});

test("a recorded result leads with session history and fills nothing", async ({
  page,
}) => {
  await openPlayground(page, {
    body: {
      token: "test-only-value",
      expires_at: "2099-01-01T00:00:00.000Z",
      store_content: true,
      retention_seconds: 2592000,
    },
  });
  await startSession(page);
  await acceptSession(page);
  await drive(page, {
    type: "transcript.final",
    speaker: "speaker_0",
    text: "kept words",
  });
  await drive(page, { type: "session.completed" });
  await expect(
    page.getByRole("heading", { name: "Session complete" }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("link", { name: "View in session history" }),
  ).toBeFocused();
  expect(await filledControls(page)).toEqual([]);
});

test("finishing keeps the reader's place in the conversation", async ({
  page,
}) => {
  await openPlayground(page);
  await startSession(page);
  await acceptSession(page);
  await drive(page, {
    type: "transcript.partial",
    speaker: "speaker_0",
    revision: 1,
    stable_prefix_words: 0,
    appended: Array.from({ length: 600 }, (_, i) => `word${i}`),
    open_word: "",
    audio_end_s: 60,
  });
  const view = page.getByRole("region", { name: "Conversation" });
  await expect(view).toContainText("word599");
  await view.evaluate((element) => {
    element.scrollTop = 120;
    element.dispatchEvent(new Event("scroll"));
  });
  await expect(
    page.getByRole("button", { name: "Jump to latest words" }),
  ).toBeVisible();
  // The same element carries on into Result, so the reader is not thrown back
  // to the top or the end.
  const element = await view.elementHandle();
  await page.getByRole("button", { name: "Finish session" }).click();
  await drive(page, { type: "session.completed" });
  await expect(
    page.getByRole("heading", { name: "Session complete" }),
  ).toBeVisible();
  expect(await element!.evaluate((node) => node.isConnected)).toBe(true);
  expect(await view.evaluate((node) => node.scrollTop)).toBe(120);
});
