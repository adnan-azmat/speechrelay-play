import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { acceptSession, openPlayground, startSession } from "./fixtures";

// #252: while people talk at once, each speaker's words continue in their own
// lane, side by side where the column allows and stacked where it does not.
// The events are a real HEAT4 session (tests/fixtures, from the 2026-09-27
// demo), replayed through the fake socket.
const events = JSON.parse(
  readFileSync(
    join(__dirname, "../tests/fixtures/heat4-demo-transcript.json"),
    "utf8",
  ),
) as object[];

async function replay(page: Page) {
  await startSession(page);
  await acceptSession(page);
  await page.evaluate((events) => {
    for (const event of events) window.__driveSocket(event);
    window.__driveSocket({
      type: "session.completed",
      reason: "end_of_stream",
    });
  }, events);
}

const view = (page: Page) => page.getByRole("region", { name: "Conversation" });
const lanes = (page: Page) =>
  view(page)
    .getByRole("listitem")
    .filter({ hasText: "Speaking at the same time" })
    .first()
    .getByRole("listitem");

test("shows overlapping speakers side by side on a wide screen", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openPlayground(page);
  await replay(page);
  await expect(
    view(page).getByText("Speaking at the same time").first(),
  ).toBeVisible();

  const boxes = await lanes(page).evaluateAll((items) =>
    items.map((item) => item.getBoundingClientRect().top),
  );
  expect(boxes.length).toBeGreaterThan(1);
  expect(boxes[1]).toBe(boxes[0]);
});

test("stacks the lanes on a narrow screen without scrolling sideways", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await openPlayground(page);
  await replay(page);

  const boxes = await lanes(page).evaluateAll((items) =>
    items.map((item) => {
      const box = item.getBoundingClientRect();
      return { top: box.top, bottom: box.bottom };
    }),
  );
  expect(boxes.length).toBeGreaterThan(1);
  for (let index = 1; index < boxes.length; index++)
    expect(boxes[index]!.top).toBeGreaterThanOrEqual(boxes[index - 1]!.bottom);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(375);
});
