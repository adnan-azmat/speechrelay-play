import { expect, test } from "@playwright/test";
import {
  expectInOrder,
  acceptSession,
  appSocket,
  openPlayground,
  startSession,
} from "./fixtures";
import { NO_SPEECH_TITLE, PHASE_STATUS } from "../src/lib/messages";

test("keeps the final transcript visible after session completion", async ({
  page,
}) => {
  const assertNoUnexpectedApiRequests = await openPlayground(page);
  const preflight = page.getByText(
    /^This playground handles up to eight speakers per session, four at a time\. Your audio is sent/,
  );
  await expect(preflight).toBeVisible();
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
    expected_num_speakers: 8,
  });

  await acceptSession(page);
  await expect(preflight).not.toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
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
  // #161 and #165: each turn is headed by its speaker, in the order spoken.
  const conversation = page.getByRole("region", { name: "Conversation" });
  await expect(conversation.getByRole("heading", { level: 3 })).toHaveText([
    "●Speaker 1",
    "■Speaker 2",
  ]);
  await expect(conversation.getByRole("listitem")).toHaveText([
    /Speaker 1\s*first speaker words/,
    /Speaker 2\s*second speaker words/,
  ]);
  await expect(page.getByText("first speaker words")).toBeVisible();
  await expect(page.getByText("second speaker words")).toBeVisible();
  await expectInOrder(
    page.getByRole("button", { name: "Finish session" }),
    page.getByText("Session details", { exact: true }),
    page.getByRole("heading", { name: "Transcript", exact: true }),
    conversation,
  );
  await expect(
    page.getByRole("figure", {
      name: "Illustrative conversation with synthetic voices",
    }),
  ).toBeHidden();
  await expect(page.getByRole("heading", { name: "How it works" })).toHaveCount(
    0,
  );
  await page.getByRole("button", { name: "Finish session" }).click();
  await expectInOrder(
    page.getByRole("button", { name: "Finish session" }),
    page.locator("#playground-status"),
    page.getByText("Session details", { exact: true }),
    conversation,
  );
  await expect(
    page.getByRole("figure", {
      name: "Illustrative conversation with synthetic voices",
    }),
  ).toBeHidden();
  assertNoUnexpectedApiRequests();
});

// #174: the status line said "Connecting to SpeechRelay" while the page was
// still checking sign-in and availability. Holding the availability check
// open makes the order observable in a real browser.
test("says what it is checking before it says it is connecting", async ({
  page,
}) => {
  const assertNoUnexpectedApiRequests = await openPlayground(page);
  await page.route("**/api/playground/status", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 500));
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: '{"fleet":"up"}',
    });
  });
  const status = page.locator("#playground-status");
  const start = page.getByRole("button", { name: "Start microphone" });

  await start.click();
  await expect(status).toHaveText(PHASE_STATUS.checking);
  await expect(start).toBeDisabled();
  await expect(
    page.getByRole("figure", {
      name: "Illustrative conversation with synthetic voices",
    }),
  ).toBeHidden();
  await expectInOrder(
    page.getByRole("button", { name: "Cancel start" }),
    status,
    page.getByText("Session details", { exact: true }),
  );

  await expect(status).toHaveText(PHASE_STATUS.connecting);
  assertNoUnexpectedApiRequests();
});

// #176: a session that completes without a word is not a failure, and must
// not claim a final transcript arrived.
test("names a completed session that transcribed no speech", async ({
  page,
}) => {
  const assertNoUnexpectedApiRequests = await openPlayground(page);
  await startSession(page);
  await acceptSession(page);
  await page.evaluate(() =>
    window.__driveSocket({
      type: "speaker.update",
      speaker: "speaker_0",
      status: "admitted",
    }),
  );
  await page.evaluate(() =>
    window.__driveSocket({ type: "session.completed" }),
  );

  await expect(
    page.getByRole("heading", { name: NO_SPEECH_TITLE }),
  ).toBeVisible();
  await expect(
    page.getByText(/check that your microphone is not muted/),
  ).toBeVisible();
  await expect(page.getByText("Final transcript received.")).toHaveCount(0);
  await expectInOrder(
    page.getByRole("heading", { name: NO_SPEECH_TITLE }),
    page.getByRole("button", { name: "Try again" }),
    page.getByText("How the playground works", { exact: true }),
  );
  await expect(
    page.getByRole("figure", {
      name: "Illustrative conversation with synthetic voices",
    }),
  ).toHaveCount(0);
  // Try again returns to Prepare, where the example belongs.
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(
    page.getByRole("figure", {
      name: "Illustrative conversation with synthetic voices",
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Copy transcript", exact: true }),
  ).toHaveCount(0);
  assertNoUnexpectedApiRequests();
});

// #176: an unexpected close leads with what to do next; the raw code is a
// footnote for a bug report, not the message.
test("gives an unexpected close plain words and a footnote code", async ({
  page,
}) => {
  const assertNoUnexpectedApiRequests = await openPlayground(page);
  await startSession(page);
  await page.evaluate(() => window.__closeSocketAt(0, 1011));

  await expect(
    page.getByRole("heading", { name: "Unable to continue" }),
  ).toBeVisible();
  await expect(
    page.getByText(/Start another session to try again/),
  ).toBeVisible();
  await expect(page.getByText(/\(Code 1011\.\)/)).toBeVisible();
  assertNoUnexpectedApiRequests();
});
