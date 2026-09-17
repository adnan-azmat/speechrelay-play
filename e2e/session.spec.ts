import { expect, test } from "@playwright/test";
import {
  acceptSession,
  appSocket,
  openPlayground,
  startSession,
} from "./fixtures";

test("keeps the final transcript visible after session completion", async ({
  page,
}) => {
  const assertNoUnexpectedApiRequests = await openPlayground(page);
  await startSession(page);

  await expect
    .poll(async () => (await appSocket(page))?.sent)
    .toContainEqual(
      expect.objectContaining({
        binary: false,
        value: expect.stringContaining('"type":"session.create"'),
      }),
    );
  const create = (await appSocket(page))?.sent.find(
    (frame) => frame.value && JSON.parse(frame.value).type === "session.create",
  )?.value;
  expect(JSON.parse(create ?? "{} ")).toMatchObject({
    type: "session.create",
    mode: "mt_asr",
    expected_num_speakers: 2,
  });

  await acceptSession(page);
  await page.evaluate(() => {
    window.__driveSocket({
      type: "transcript.partial",
      speaker: "speaker_0",
      revision: 1,
      stable_prefix_words: 0,
      appended: ["first"],
      open_word: "word",
      audio_end_s: 0.32,
    });
    window.__driveSocket({
      type: "transcript.final",
      speaker: "speaker_0",
      text: "first speaker words",
    });
    window.__driveSocket({
      type: "transcript.final",
      speaker: "speaker_1",
      text: "second speaker words",
    });
  });
  // #161: each lane is a region named by its speaker's heading.
  for (const [speaker, words] of [
    ["Speaker 1", "first speaker words"],
    ["Speaker 2", "second speaker words"],
  ]) {
    const lane = page.getByRole("region", { name: speaker });
    await expect(
      lane.getByRole("heading", { level: 3, name: speaker }),
    ).toBeVisible();
    await expect(lane).toContainText(words);
  }

  await page.evaluate(() =>
    window.__driveSocket({ type: "session.completed" }),
  );
  await expect(page.getByText("first speaker words")).toBeVisible();
  await expect(page.getByText("second speaker words")).toBeVisible();
  assertNoUnexpectedApiRequests();
});
