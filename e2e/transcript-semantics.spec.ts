import { expect, test } from "@playwright/test";
import { acceptSession, appSockets, openPlayground } from "./fixtures";

// #161: the transcript is the product's entire output, and for a reader who
// cannot see it the speaker lanes, the word still being transcribed and the
// notes about missing text all have to survive being read linearly. The
// structure is asserted here rather than described, because it is the thing a
// screen reader actually consumes — and because #119 forbids the one shortcut
// that would make the text announce itself.

async function twoSpeakerTranscript(page: import("@playwright/test").Page) {
  await openPlayground(page);
  await page.getByRole("button", { name: "Start microphone" }).click();
  await expect.poll(async () => (await appSockets(page)).length).toBe(1);
  await acceptSession(page);
  await page.evaluate(() =>
    window.__driveSocket({
      type: "transcript.partial",
      speaker: "speaker_0",
      revision: 1,
      stable_prefix_words: 0,
      appended: ["so", "if", "we", "ship", "on", "friday"],
      open_word: "the",
    }),
  );
  await page.evaluate(() =>
    window.__driveSocket({
      type: "transcript.partial",
      speaker: "speaker_1",
      revision: 1,
      // Committed count ahead of what arrived: a partial was missed, so the
      // turn is marked rather than silently short.
      stable_prefix_words: 3,
      appended: ["same", "day"],
      open_word: "",
    }),
  );
  await expect(page.getByRole("heading", { name: "Speaker 2" })).toBeVisible();
}

test("names every speaker as a heading, so navigation can move between them", async ({
  page,
}) => {
  await twoSpeakerTranscript(page);
  const conversation = page.getByRole("region", { name: "Conversation" });
  const turns = conversation.getByRole("heading", { level: 3 });
  // Level 3 under the Transcript region's level 2, under the page's one h1.
  await expect(turns).toHaveCount(2);
  // The accessible NAME, not the text: each heading also carries a coloured
  // shape so the speaker is never identified by colour alone, and that glyph
  // is decoration. If it ever loses aria-hidden a reader hears "black circle
  // Speaker 1", which is why both halves are asserted.
  await expect(turns.nth(0)).toHaveAccessibleName("Speaker 1");
  await expect(turns.nth(1)).toHaveAccessibleName("Speaker 2");
  await expect(
    conversation.locator("h3 > span[aria-hidden='true']"),
  ).toHaveCount(2);
  await expect(
    page.getByRole("region", { name: "Transcript" }).getByRole("heading", {
      level: 2,
      name: "Transcript",
    }),
  ).toBeVisible();
});

test("says which word is still being transcribed, and which text is not speech", async ({
  page,
}) => {
  await twoSpeakerTranscript(page);
  const conversation = page.getByRole("region", { name: "Conversation" });
  // The open word is italic and underlined on screen; read linearly it must
  // still say so, because presentation alone conveys nothing (WCAG 1.3.1).
  await expect(conversation).toContainText(
    "friday the (last word still being transcribed)",
  );
  // A missed partial is commentary about the transcript, not something a
  // speaker said, and it is prefixed so the two can never be confused.
  await expect(conversation).toContainText("Note from SpeechRelay:");
});

test("keeps transcript words out of every live region", async ({ page }) => {
  await twoSpeakerTranscript(page);
  // #119's explicit prohibition: a live region here would announce speech one
  // word at a time as partials arrive. The status lines that do exist — the
  // session phase and the copy/download result — must sit outside the
  // conversation, and this is what fails if one is ever moved inside it.
  const live = page.locator(
    "[aria-live], [role=status], [role=alert], [aria-atomic]",
  );
  const count = await live.count();
  expect(count).toBeGreaterThan(0);
  for (let index = 0; index < count; index += 1) {
    await expect(live.nth(index)).not.toContainText("so if we ship");
  }
  await expect(
    page.getByRole("region", { name: "Conversation" }).locator("[aria-live]"),
  ).toHaveCount(0);
});
