import { describe, expect, it, vi } from "vitest";
import {
  accountLabel,
  fetchAccount,
  signInUrl,
  signOutUrl,
} from "@/lib/account";

const appOrigin = "https://app.example.test";
const answer = (body: string, status = 200) =>
  vi.fn().mockResolvedValue(new Response(body, { status }));

describe("fetchAccount", () => {
  it("sends the dashboard cookie and never caches the answer", async () => {
    const fetchImpl = answer('{"signed_in":false}');
    expect(await fetchAccount(appOrigin, fetchImpl)).toEqual({
      status: "signed out",
    });
    expect(fetchImpl).toHaveBeenCalledWith(
      `${appOrigin}/api/playground/account`,
      { credentials: "include", cache: "no-store" },
    );
  });

  it("reads a signed-in name and provider", async () => {
    expect(
      await fetchAccount(
        appOrigin,
        answer('{"signed_in":true,"name":"Ada","provider":"github"}'),
      ),
    ).toEqual({ status: "signed in", name: "Ada", provider: "github" });
  });

  // Treating a failed check as signed out would hide Start from a signed-in
  // visitor whenever the dashboard hiccups.
  it("reports unknown, not signed out, when the check fails", async () => {
    for (const fetchImpl of [
      answer("", 500),
      answer("not json"),
      answer("{}"),
      vi.fn().mockRejectedValue(new Error("offline")),
    ])
      expect(await fetchAccount(appOrigin, fetchImpl)).toEqual({
        status: "unknown",
      });
  });
});

describe("account links and label", () => {
  it("names the provider and display name only", () => {
    expect(accountLabel({ name: "Ada", provider: "github" })).toBe(
      "Signed in with GitHub as Ada.",
    );
    expect(accountLabel({ name: null, provider: "google" })).toBe(
      "Signed in with Google.",
    );
    expect(accountLabel({ name: null, provider: null })).toBe("Signed in.");
  });

  it("signs in through the dashboard's return route and signs out back here", () => {
    expect(signInUrl(appOrigin)).toBe(`${appOrigin}/playground`);
    const signOut = new URL(signOutUrl(appOrigin, "https://play.example.test"));
    expect(signOut.origin + signOut.pathname).toBe(
      `${appOrigin}/api/auth/signout`,
    );
    expect(signOut.searchParams.get("callbackUrl")).toBe(
      "https://play.example.test",
    );
  });
});
