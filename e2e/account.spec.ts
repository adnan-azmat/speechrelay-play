import { expect, test } from "@playwright/test";
import {
  expectInOrder,
  SIGNED_IN,
  SIGNED_OUT,
  appSocket,
  installFakeSocket,
  openPlayground,
  stubApi,
} from "./fixtures";

const appOrigin = "https://playground.example.test";
const signIn = { name: "Sign in with Google or GitHub" } as const;
const signInToStart = "Sign in with Google or GitHub to start.";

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
  // The gate stays on the page, beside the control it gates (#129); who you
  // are moved to the header (#185), and a signed-out visitor has no identity
  // to show there, only the route.
  const gate = page.getByRole("region", { name: "Sign in" });
  await expect(gate).toContainText("You are not signed in.");
  await expect(gate.getByRole("link", signIn)).toHaveAttribute(
    "href",
    `${appOrigin}/playground`,
  );
  const header = page.getByRole("navigation", { name: "Account" });
  await expect(header.getByRole("link", { name: "Sign in" })).toHaveAttribute(
    "href",
    `${appOrigin}/playground`,
  );
  await expect(header).not.toContainText("Sign out");
  // Nothing promises saved recordings to someone who is not signed in.
  await expect(header).not.toContainText("Recordings");
  await expect(
    page.getByRole("navigation", { name: "Access" }).getByRole("link"),
  ).toHaveAttribute("href", `${appOrigin}/playground`);
  await expect(
    page.getByRole("button", { name: "Start microphone" }),
  ).toHaveCount(0);
  expect(await page.evaluate(() => window.__getUserMediaCalls)).toBe(0);
  expect(tokenRequests).toEqual([]);
  await expectInOrder(
    page.getByText(signInToStart, { exact: true }),
    page.getByText(
      /^This playground handles up to eight speakers per session, four at a time\. Your audio is sent/,
    ),
    gate,
    page.getByRole("figure", {
      name: "Illustrative conversation with synthetic voices",
    }),
    page.getByRole("heading", { name: "How it works" }),
  );
  assertNoUnexpectedApiRequests();
});

test("a signed-in visitor sees their account and starts with one click", async ({
  page,
}) => {
  const assertNoUnexpectedApiRequests = await openPlayground(page);
  // Identity is in the shared header now, in the same place on all four sites.
  const account = page.getByRole("navigation", { name: "Account" });
  await expect(account).toContainText("Ada");
  // The footer agrees with the header about the session (#185).
  await expect(
    page.getByRole("navigation", { name: "Access" }).getByRole("link"),
  ).toHaveText("Dashboard");
  await expect(
    account.getByRole("link", { name: "Dashboard" }),
  ).toHaveAttribute("href", `${appOrigin}/dashboard`);
  // #303: saved recordings are one step away, ahead of the dashboard.
  await expect(
    account.getByRole("link", { name: "Recordings" }),
  ).toHaveAttribute("href", `${appOrigin}/dashboard/sessions`);
  const signOut = new URL(
    (await account
      .getByRole("link", { name: "Sign out" })
      .getAttribute("href"))!,
  );
  expect(signOut.origin + signOut.pathname).toBe(
    `${appOrigin}/api/auth/signout`,
  );
  expect(signOut.searchParams.get("callbackUrl")).toBe("http://127.0.0.1:3100");

  await expectInOrder(
    page.getByText(
      /^This playground handles up to eight speakers per session, four at a time\. Your audio is sent/,
    ),
    page.getByRole("button", { name: "Start microphone" }),
    page.getByRole("figure", {
      name: "Illustrative conversation with synthetic voices",
    }),
  );
  await expect(page.getByText("Session details", { exact: true })).toHaveCount(
    0,
  );
  // A signed-in visitor is not told to sign in (#330).
  await expect(page.getByText(signInToStart, { exact: true })).toHaveCount(0);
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
  await expect(page.getByRole("navigation", { name: "Account" })).toContainText(
    "Ada",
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

test("an unavailable account check keeps Start primary", async ({ page }) => {
  await installFakeSocket(page);
  const assertNoUnexpectedApiRequests = await stubApi(page, {}, [{}]);
  await page.goto("/");

  const gate = page.getByRole("region", { name: "Sign in" });
  await expect(gate).toContainText("could not check whether you are signed in");
  const signInLink = gate.getByRole("link", signIn);
  await expect(signInLink).toBeVisible();
  await expect(signInLink).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(
    page.getByRole("button", { name: "Start microphone" }),
  ).toBeVisible();
  assertNoUnexpectedApiRequests();
});
