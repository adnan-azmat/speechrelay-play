import { expect, test } from "@playwright/test";
import {
  SIGNED_IN,
  SIGNED_OUT,
  appSocket,
  installFakeSocket,
  openPlayground,
  stubApi,
} from "./fixtures";

const appOrigin = "https://playground.example.test";
const signIn = { name: "Sign in with Google or GitHub" } as const;

test("a signed-out visitor is told to sign in and never asked for the microphone", async ({
  page,
}) => {
  await installFakeSocket(page);
  const assertNoUnexpectedApiRequests = await stubApi(page, {}, [SIGNED_OUT]);
  const tokenRequests: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/api/playground/token"))
      tokenRequests.push(request.url());
  });
  await page.goto("/");

  await expect(
    page.getByRole("heading", { name: "How it works" }),
  ).toBeVisible();
  const account = page.getByRole("region", { name: "Account" });
  await expect(account).toContainText("You are not signed in.");
  await expect(account.getByRole("link", signIn)).toHaveAttribute(
    "href",
    `${appOrigin}/playground`,
  );
  await expect(
    page.getByRole("button", { name: "Start microphone" }),
  ).toHaveCount(0);
  expect(await page.evaluate(() => window.__getUserMediaCalls)).toBe(0);
  expect(tokenRequests).toEqual([]);
  assertNoUnexpectedApiRequests();
});

test("a signed-in visitor sees their account and starts with one click", async ({
  page,
}) => {
  const assertNoUnexpectedApiRequests = await openPlayground(page);
  const account = page.getByRole("region", { name: "Account" });
  await expect(account).toContainText("Signed in with GitHub as Ada.");
  await expect(
    account.getByRole("link", { name: "Your dashboard" }),
  ).toHaveAttribute("href", `${appOrigin}/dashboard`);
  const signOut = new URL(
    (await account
      .getByRole("link", { name: "Sign out" })
      .getAttribute("href"))!,
  );
  expect(signOut.origin + signOut.pathname).toBe(
    `${appOrigin}/api/auth/signout`,
  );
  expect(signOut.searchParams.get("callbackUrl")).toBe("http://127.0.0.1:3100");

  await page.getByRole("button", { name: "Start microphone" }).click();
  await expect.poll(() => appSocket(page)).toBeTruthy();
  expect(await page.evaluate(() => window.__getUserMediaCalls)).toBe(1);
  assertNoUnexpectedApiRequests();
});

test("a visitor who signed out after the page loaded is stopped before the microphone", async ({
  page,
}) => {
  await installFakeSocket(page);
  const assertNoUnexpectedApiRequests = await stubApi(page, {}, [
    SIGNED_IN,
    SIGNED_OUT,
  ]);
  await page.goto("/");
  await expect(page.getByRole("region", { name: "Account" })).toContainText(
    "Signed in",
  );

  await page.getByRole("button", { name: "Start microphone" }).click();
  await expect(
    page.getByRole("heading", { name: "Sign in to try the playground" }),
  ).toBeVisible();
  await expect(page.getByRole("link", signIn)).toHaveAttribute(
    "href",
    `${appOrigin}/playground`,
  );
  expect(await page.evaluate(() => window.__getUserMediaCalls)).toBe(0);
  assertNoUnexpectedApiRequests();
});
