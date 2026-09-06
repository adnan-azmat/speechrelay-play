import { expect, test } from "@playwright/test";
import { openPlayground, seedTranscript } from "./fixtures";

test("copies the completed transcript locally", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"], {
    origin: "http://127.0.0.1:3100",
  });
  const assertNoUnexpectedApiRequests = await openPlayground(page);
  await seedTranscript(page);
  const copy = page.getByRole("button", { name: "Copy transcript" });
  await expect(copy).toBeEnabled();
  await copy.click();
  // If a headless Chromium build refuses clipboard access, this direct read is
  // the assertion that reports it instead of silently dropping copy coverage.
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toContain("alpha transcript words");
  assertNoUnexpectedApiRequests();
});

test("downloads the completed transcript as plain text", async ({ page }) => {
  await page.addInitScript(() => {
    const createObjectURL = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (object) => {
      window.sessionStorage.setItem("playwright-download-type", object.type);
      return createObjectURL(object);
    };
  });
  const assertNoUnexpectedApiRequests = await openPlayground(page);
  await seedTranscript(page);
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download transcript" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/\.txt$/);
  await expect
    .poll(() =>
      page.evaluate(() => sessionStorage.getItem("playwright-download-type")),
    )
    .toBe("text/plain");
  expect(await download.createReadStream()).not.toBeNull();
  const stream = await download.createReadStream();
  let text = "";
  for await (const chunk of stream!) text += chunk.toString();
  expect(text).toContain("alpha transcript words");
  assertNoUnexpectedApiRequests();
});
