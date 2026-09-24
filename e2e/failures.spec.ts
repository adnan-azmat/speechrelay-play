import { expect, test } from "@playwright/test";
import {
  appSockets,
  failMicrophone,
  openPlayground,
  stubApi,
} from "./fixtures";

// #164: each getUserMedia failure names its own fix instead of one sentence
// about permissions.
for (const [name, heading, fix] of [
  [
    "NotAllowedError",
    "Microphone permission was not given",
    /Allow microphone access/,
  ],
  ["NotFoundError", "No microphone found", /Connect or turn on a microphone/],
  ["NotReadableError", "The microphone could not be started", /another app/],
] as const) {
  test(`reports ${name} with its own fix`, async ({ page }) => {
    await failMicrophone(page, name);
    const assertNoUnexpectedApiRequests = await stubApi(page);
    await page.goto("/");
    await page.getByRole("button", { name: "Start microphone" }).click();
    await expect(page.getByRole("heading", { name: heading })).toBeFocused();
    await expect(page.getByText(fix)).toBeVisible();
    assertNoUnexpectedApiRequests();
  });
}

test("does not turn a spent allowance into a sign-in or retry loop", async ({
  page,
}) => {
  const assertNoUnexpectedApiRequests = await openPlayground(page, {
    status: 403,
    body: { error: { code: "playground_lifetime_exhausted" } },
  });
  await page.getByRole("button", { name: "Start microphone" }).click();
  await expect(
    page.getByRole("heading", {
      name: "You have used all of your free playground time",
    }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: /sign in/i })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /retry/i })).toHaveCount(0);
  assertNoUnexpectedApiRequests();
});

test("offers sign-in for an unauthorized token request", async ({ page }) => {
  const assertNoUnexpectedApiRequests = await openPlayground(page, {
    status: 401,
    body: { error: { code: "unauthorized" } },
  });
  await page.getByRole("button", { name: "Start microphone" }).click();
  await expect(
    page.getByRole("link", { name: "Sign in with Google or GitHub" }),
  ).toHaveAttribute("href", "https://playground.example.test/playground");
  assertNoUnexpectedApiRequests();
});

test("renders the daily session limit for a throttled token request", async ({
  page,
}) => {
  const assertNoUnexpectedApiRequests = await openPlayground(page, {
    status: 429,
    body: { error: { code: "rate_limited" } },
  });
  await page.getByRole("button", { name: "Start microphone" }).click();
  await expect(
    page.getByRole("heading", {
      name: "You have used today's playground sessions",
    }),
  ).toBeVisible();
  assertNoUnexpectedApiRequests();
});

// #154: every press refused at capacity spends a token, so the playground stops
// offering to try again instead of letting a visitor spend one per press.
test("stops offering to try again after repeated at-capacity refusals", async ({
  page,
}) => {
  const assertNoUnexpectedApiRequests = await openPlayground(page);
  let tokenRequests = 0;
  page.on("request", (request) => {
    if (request.url().endsWith("/api/playground/token")) tokenRequests += 1;
  });
  for (let press = 0; press < 3; press += 1) {
    await page.getByRole("button", { name: "Start microphone" }).click();
    await expect
      .poll(async () => (await appSockets(page)).length)
      .toBe(press + 1);
    await page.evaluate(
      (index) =>
        window.__driveSocketAt(index, { type: "error", code: "overload" }),
      press,
    );
    await expect(
      page.getByRole("heading", { name: "All sessions are busy" }),
    ).toBeVisible();
    if (press < 2)
      await page.getByRole("button", { name: "Try again" }).click();
  }

  await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Start microphone" }),
  ).toHaveCount(0);
  await expect(page.getByText(/Trying again has stopped/)).toBeVisible();
  expect(tokenRequests).toBe(3);
  assertNoUnexpectedApiRequests();
});

// #241: the worker's own refusal before acceptance. `forbidden` is not
// retryable, so the panel says to reload instead of offering Try again.
test("reports a refused start without a close code or Try again", async ({
  page,
}) => {
  const assertNoUnexpectedApiRequests = await openPlayground(page);
  await page.getByRole("button", { name: "Start microphone" }).click();
  await expect.poll(async () => (await appSockets(page)).length).toBe(1);
  await page.evaluate(() =>
    window.__driveSocketAt(0, {
      type: "error",
      code: "forbidden",
      retryable: false,
    }),
  );
  await expect(
    page.getByRole("heading", { name: "The session could not start" }),
  ).toBeFocused();
  await expect(page.getByText(/nothing was recorded/)).toBeVisible();
  await expect(page.getByText(/Code 0|final transcript/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(0);
  assertNoUnexpectedApiRequests();
});
