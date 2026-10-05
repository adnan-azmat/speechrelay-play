import { expect, test, type Page } from "@playwright/test";
import { SIGNED_IN, SIGNED_OUT, stubApi } from "./fixtures";

const appOrigin = "https://playground.example.test";

// The 404 page has no playground island, which is what asks who is signed in
// on the home page, so its header slot used to stay empty (#332).
async function openMissingPage(page: Page, account: object) {
  const assertNoUnexpectedApiRequests = await stubApi(page, {}, [account]);
  const accountRequests: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/api/playground/account"))
      accountRequests.push(request.url());
  });
  await page.goto("/no-such-page");
  await expect(
    page.getByRole("heading", { name: "That page does not exist" }),
  ).toBeVisible();
  return { accountRequests, assertNoUnexpectedApiRequests };
}

test("the 404 header offers sign-in to a signed-out visitor, as the footer does", async ({
  page,
}) => {
  const { accountRequests, assertNoUnexpectedApiRequests } =
    await openMissingPage(page, SIGNED_OUT);
  const header = page.getByRole("navigation", { name: "Account" });
  await expect(header.getByRole("link", { name: "Sign in" })).toHaveAttribute(
    "href",
    `${appOrigin}/playground`,
  );
  await expect(
    page.getByRole("navigation", { name: "Access" }).getByRole("link"),
  ).toHaveText("Sign in");
  expect(accountRequests).toHaveLength(1);
  assertNoUnexpectedApiRequests();
});

test("the 404 header names a signed-in visitor, as the footer does", async ({
  page,
}) => {
  const { accountRequests, assertNoUnexpectedApiRequests } =
    await openMissingPage(page, SIGNED_IN);
  const header = page.getByRole("navigation", { name: "Account" });
  await expect(header).toContainText("Ada");
  for (const name of ["Recordings", "Dashboard", "Sign out"])
    await expect(header.getByRole("link", { name })).toBeVisible();
  await expect(
    page.getByRole("navigation", { name: "Access" }).getByRole("link"),
  ).toHaveText("Dashboard");
  expect(accountRequests).toHaveLength(1);
  assertNoUnexpectedApiRequests();
});
