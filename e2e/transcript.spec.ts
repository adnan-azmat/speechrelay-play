import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { acceptSession, openPlayground, startSession } from "./fixtures";

// #165: the live transcript reads as a conversation, keeps its controls still
// while text streams, and lets a reader scroll back without being pulled away.

async function speak(page: Page, turns: number) {
  await page.evaluate((turns) => {
    const counts = [0, 0];
    for (let turn = 0; turn < turns; turn += 1) {
      const slot = turn % 2;
      const words =
        `turn ${turn} has a sentence long enough to wrap onto more than one line`.split(
          " ",
        );
      window.__driveSocket({
        type: "transcript.partial",
        speaker: `speaker_${slot}`,
        revision: counts[slot]! + 1,
        stable_prefix_words: counts[slot]! * words.length,
        appended: words,
        open_word: "",
        // Seconds apart: alternating turns, not people talking at once (#252).
        audio_end_s: turn * 3,
      });
      counts[slot]! += 1;
    }
  }, turns);
}

const view = (page: Page) => page.getByRole("region", { name: "Conversation" });

test("follows new words, stays put when scrolled up, and jumps back", async ({
  page,
}) => {
  const assertNoUnexpectedApiRequests = await openPlayground(page);
  await startSession(page);
  await acceptSession(page);
  await speak(page, 30);
  await expect(page.getByText("turn 29 has")).toBeVisible();
  const copy = page.getByRole("button", { name: "Copy transcript" });
  const before = await copy.boundingBox();

  // Turns alternate speakers in the order they arrived.
  await expect(view(page).getByRole("listitem").nth(1)).toContainText(
    /Speaker 2\s*turn 1 has/,
  );

  const atEnd = () =>
    view(page).evaluate(
      (element) =>
        element.scrollHeight - element.scrollTop - element.clientHeight < 24,
    );
  await expect.poll(atEnd).toBe(true);

  await page.evaluate(() => {
    window.__driveSocket({
      type: "transcript.partial",
      speaker: "speaker_0",
      revision: 16,
      stable_prefix_words: 14 * 15,
      appended: ["more"],
      open_word: "",
    });
  });
  await expect.poll(atEnd).toBe(true);
  expect(await copy.boundingBox()).toEqual(before);

  await view(page).evaluate((element) => {
    element.scrollTop = 0;
  });
  const jump = page.getByRole("button", { name: "Jump to latest words" });
  await expect(jump).toBeVisible();
  await page.evaluate(() => {
    window.__driveSocket({
      type: "transcript.partial",
      speaker: "speaker_1",
      revision: 16,
      stable_prefix_words: 14 * 15,
      appended: ["later"],
      open_word: "",
    });
  });
  await expect(view(page).getByText(/later$/)).toHaveCount(1);
  expect(await view(page).evaluate((element) => element.scrollTop)).toBe(0);

  await jump.click();
  await expect.poll(atEnd).toBe(true);
  await expect(jump).toHaveCount(0);
  assertNoUnexpectedApiRequests();
});

test("keeps transcript lines to a readable measure at 1440px", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const assertNoUnexpectedApiRequests = await openPlayground(page);
  await startSession(page);
  await acceptSession(page);
  await speak(page, 1);
  const charactersPerLine = await view(page)
    .locator("li p")
    .first()
    .evaluate((element) => {
      const style = getComputedStyle(element);
      const context = document.createElement("canvas").getContext("2d")!;
      context.font = `${style.fontSize} ${style.fontFamily}`;
      const sample = "the quick brown fox jumps over a lazy dog ";
      const average = context.measureText(sample).width / sample.length;
      return element.clientWidth / average;
    });
  expect(charactersPerLine).toBeLessThanOrEqual(90);
  assertNoUnexpectedApiRequests();
});

test("marks unsettled words with a legend and moves nothing under reduced motion", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const assertNoUnexpectedApiRequests = await openPlayground(page);
  await startSession(page);
  await acceptSession(page);
  const legend = page.getByText("are still being transcribed and may change.");
  // #321: the served HEAT4 engine sends no open word, so words alone do not
  // bring the legend; the first open word does, and it stays after that.
  await page.evaluate(() =>
    window.__driveSocket({
      type: "transcript.partial",
      speaker: "speaker_0",
      revision: 1,
      stable_prefix_words: 0,
      appended: ["settled"],
      open_word: "",
    }),
  );
  await expect(view(page).getByText("settled")).toBeVisible();
  await expect(legend).toHaveCount(0);
  await page.evaluate(() =>
    window.__driveSocket({
      type: "transcript.partial",
      speaker: "speaker_0",
      revision: 2,
      stable_prefix_words: 1,
      appended: [],
      open_word: "unsett",
    }),
  );
  await expect(legend).toBeVisible();
  const turn = view(page).getByRole("listitem").first();
  await expect(turn).toContainText(
    "unsett (last word still being transcribed)",
  );
  expect(
    await turn.evaluate((element) => getComputedStyle(element).animationName),
  ).toBe("none");
  // The explanation is for screen readers; sighted readers have the legend.
  const hidden = await turn
    .getByText("(last word still being transcribed)")
    .boundingBox();
  expect(hidden?.width).toBeLessThanOrEqual(1);
  await page.evaluate(() =>
    window.__driveSocket({
      type: "transcript.partial",
      speaker: "speaker_0",
      revision: 3,
      stable_prefix_words: 1,
      appended: ["unsettled"],
      open_word: "",
    }),
  );
  await expect(turn).toContainText("settled unsettled");
  await expect(legend).toBeVisible();
  assertNoUnexpectedApiRequests();
});

// #295: a speaker who comes back after someone else spoke shows their
// unfinished word after that reply, and the committed word stays there, on
// screen and in the download.
test("places a returning speaker's unfinished word where it was spoken", async ({
  page,
}) => {
  const assertNoUnexpectedApiRequests = await openPlayground(page);
  await startSession(page);
  await acceptSession(page);
  const partial = (
    speaker: string,
    revision: number,
    stable: number,
    appended: string[],
    open: string,
    at: number,
  ) =>
    page.evaluate((event) => window.__driveSocket(event), {
      type: "transcript.partial",
      speaker,
      revision,
      stable_prefix_words: stable,
      appended,
      open_word: open,
      audio_end_s: at,
    });
  const turns = view(page).locator(":scope > ol > li");
  const download = async () => {
    const event = page.waitForEvent("download");
    await page.getByRole("button", { name: /^Download transcript/ }).click();
    const file = await (await event).path();
    return readFileSync(file, "utf8");
  };

  await partial("speaker_0", 1, 0, ["Earlier", "answer."], "", 1);
  await partial("speaker_1", 1, 0, ["Later", "reply."], "", 5);
  await partial("speaker_0", 2, 2, [], "Return", 9);
  await expect(turns).toHaveCount(3);
  await expect(turns.nth(0)).not.toContainText("Return");
  await expect(turns.nth(2)).toContainText(/Speaker 1\s*Return/);
  expect(await download()).toMatch(
    /Earlier answer\.\n\nSpeaker 2\nLater reply\.\n\nSpeaker 1\nReturn \(/,
  );

  await partial("speaker_0", 3, 2, ["Returning"], "again", 10);
  await expect(turns).toHaveCount(3);
  await expect(turns.nth(2)).toContainText(/Speaker 1\s*Returning\s*again/);
  expect(await download()).toMatch(
    /Later reply\.\n\nSpeaker 1\nReturning again \(/,
  );
  assertNoUnexpectedApiRequests();
});

// #296: past the visible word limit, a reader who scrolled back keeps the
// words they are reading, at the same place, while new words arrive; Jump to
// latest returns to the newest words and leaves focus in the conversation.
for (const shape of ["one long turn", "alternating turns"] as const) {
  test(`keeps the paused reading window past the word limit: ${shape}`, async ({
    page,
  }) => {
    const assertNoUnexpectedApiRequests = await openPlayground(page);
    await startSession(page);
    await acceptSession(page);
    // 1500 words, then 30 more: enough to push the first turns out of a
    // window that followed the tail.
    const send = (from: number, count: number) =>
      page.evaluate(
        ({ from, count, alternate }) => {
          const turn = alternate ? 10 : count;
          for (let at = from; at < from + count; at += turn) {
            const index = alternate ? at / turn : 0;
            const speaker = `speaker_${index % 2}`;
            const said = alternate ? Math.floor(at / turn / 2) * turn : at;
            window.__driveSocket({
              type: "transcript.partial",
              speaker,
              revision: Math.floor(at / turn) + 1,
              stable_prefix_words: said,
              appended: Array.from({ length: turn }, (_, i) => `w${at + i}`),
              open_word: "",
              audio_end_s: at,
            });
          }
        },
        { from, count, alternate: shape === "alternating turns" },
      );
    await send(0, 1500);
    await expect(view(page)).toContainText("w1499");

    // Where the anchor word sits relative to the top of the conversation, or
    // undefined when it is not in the DOM.
    const top = (anchor: string) =>
      view(page).evaluate((element, anchor) => {
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const at = ` ${node.textContent} `.indexOf(` ${anchor} `);
          if (at < 0) continue;
          const range = document.createRange();
          range.setStart(node, at);
          range.setEnd(node, at + anchor.length);
          return Math.round(
            range.getBoundingClientRect().top -
              element.getBoundingClientRect().top,
          );
        }
        return undefined;
      }, anchor);
    const jump = page.getByRole("button", { name: "Jump to latest words" });
    let total = 1500;
    for (const anchor of ["w0", "w700"]) {
      if (await jump.isVisible()) await jump.click();
      const offset = await top(anchor);
      await view(page).evaluate(
        (element, offset) => (element.scrollTop += offset - 40),
        offset!,
      );
      await expect(jump).toBeVisible();
      const before = await top(anchor);
      expect(before).toBeDefined();
      await send(total, 30);
      total += 30;
      await expect(view(page)).not.toContainText(`w${total - 1}`);
      expect(await top(anchor)).toBe(before);
      // The DOM stays bounded while paused.
      const shown = (await view(page).innerText())
        .split(/\s+/)
        .filter((word) => /^w\d+$/.test(word));
      expect(shown.length).toBeLessThanOrEqual(1500);
    }

    // Keyboard: scrolling with the keys keeps the window, and Jump to latest
    // leaves focus on the conversation at the newest words.
    const before = await top("w700");
    await view(page).focus();
    await page.keyboard.press("PageDown");
    await expect.poll(() => top("w700")).toBeLessThan(before!);
    await expect(view(page)).not.toContainText("w1559");
    await jump.focus();
    await page.keyboard.press("Enter");
    await expect(view(page)).toContainText("w1559");
    await expect(view(page)).toBeFocused();
    await expect(jump).toBeHidden();

    const event = page.waitForEvent("download");
    await page.getByRole("button", { name: /^Download transcript/ }).click();
    const text = readFileSync(await (await event).path(), "utf8");
    for (const word of ["w0", "w700", "w1559"])
      expect(text.split(/\s+/)).toContain(word);
    assertNoUnexpectedApiRequests();
  });
}

// #298: a long compound word, an unbroken token and a URL wrap inside the
// conversation at 375px, in an ordinary turn, an overlap lane and an
// unfinished word, without changing the exported text.
test("wraps long words and URLs inside the conversation at 375px", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 900 });
  const assertNoUnexpectedApiRequests = await openPlayground(page);
  await startSession(page);
  await acceptSession(page);
  const long = [
    "Donaudampfschifffahrtsgesellschaftskapitän",
    "https://example.invalid/a/very-long-continuous-transcript-token-without-natural-line-breaks-1234567890",
  ];
  await page.evaluate((long) => {
    const said = (
      speaker: string,
      revision: number,
      stable: number,
      appended: string[],
      open: string,
      at: number,
    ) =>
      window.__driveSocket({
        type: "transcript.partial",
        speaker,
        revision,
        stable_prefix_words: stable,
        appended,
        open_word: open,
        audio_end_s: at,
      });
    // An ordinary turn, then a stretch of overlap, then an unfinished word.
    said("speaker_0", 1, 0, long, "", 0);
    said("speaker_1", 1, 0, [long[0]!], "", 10);
    said("speaker_0", 2, 2, [long[1]!], "", 10.5);
    said("speaker_1", 2, 1, ["x".repeat(80)], "", 11);
    said("speaker_0", 3, 3, [], long[0]!, 20);
  }, long);
  await expect(view(page).getByText("Speaking at the same time")).toBeVisible();
  const size = await view(page).evaluate((element) => ({
    client: element.clientWidth,
    scroll: element.scrollWidth,
    page: document.documentElement.scrollWidth,
  }));
  expect(size.scroll).toBeLessThanOrEqual(size.client);
  expect(size.page).toBeLessThanOrEqual(375);

  const event = page.waitForEvent("download");
  await page.getByRole("button", { name: /^Download transcript/ }).click();
  const text = readFileSync(await (await event).path(), "utf8");
  expect(text).toContain(`${long[0]} ${long[1]}`);
  expect(text).toContain("x".repeat(80));
  assertNoUnexpectedApiRequests();
});
