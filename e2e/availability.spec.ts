import { expect, test } from "@playwright/test";
import {
  installFakeSocket,
  openPlayground,
  startSession,
  stubApi,
} from "./fixtures";
import {
  CONNECTION_FAILED,
  FLEET_DOWN_COUNTED,
  FLEET_DOWN_DETAIL,
  FLEET_DOWN_TITLE,
} from "../src/lib/messages";

for (const report of ["success", "failure", "timeout"] as const) {
  test(`probe down keeps recovery usable with report ${report}`, async ({
    page,
  }) => {
    await installFakeSocket(page);
    const assertNoUnexpectedApiRequests = await stubApi(page);
    await page.clock.install();
    await page.route("**/api/playground/status", (route) =>
      route.fulfill({ json: { fleet: "down" } }),
    );
    let reports = 0;
    await page.route("**/api/playground/attempts", async (route) => {
      reports += 1;
      if (report !== "timeout")
        await route.fulfill({ status: report === "success" ? 200 : 500 });
    });
    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: FLEET_DOWN_TITLE }),
    ).toBeVisible();
    await expect(page.getByText(FLEET_DOWN_DETAIL)).toBeVisible();
    await expect.poll(() => reports).toBe(1);
    if (report === "timeout") await page.clock.fastForward(10_000);
    if (report === "success")
      await expect(page.getByText(FLEET_DOWN_COUNTED)).toBeVisible();
    else await expect(page.getByText(FLEET_DOWN_COUNTED)).toHaveCount(0);
    const retry = page.getByRole("button", { name: "Try again" });
    await expect(retry).toBeEnabled();
    await retry.focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => reports).toBe(2);
    await expect(
      page.getByRole("heading", { name: FLEET_DOWN_TITLE }),
    ).toBeFocused();
    assertNoUnexpectedApiRequests();
  });
}

test("unknown status allows a session attempt and distinguishes a failed handshake", async ({
  page,
}) => {
  const assertNoUnexpectedApiRequests = await openPlayground(page);
  await page.route("**/api/playground/status", (route) =>
    route.fulfill({ status: 500 }),
  );
  await startSession(page);
  await page.evaluate(() => window.__closeSocketAt(0, 1006));
  await expect(
    page.getByRole("heading", { name: CONNECTION_FAILED.title }),
  ).toBeFocused();
  await expect(page.getByText(CONNECTION_FAILED.detail)).toBeVisible();
  await expect(
    page.getByRole("heading", { name: FLEET_DOWN_TITLE }),
  ).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Try again" })).toBeEnabled();
  assertNoUnexpectedApiRequests();
});
