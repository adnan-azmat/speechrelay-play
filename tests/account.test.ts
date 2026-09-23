import { describe, expect, it, vi } from "vitest";
import {
  accountLabel,
  fetchAccount,
  remainingLabel,
  signInUrl,
  signOutUrl,
} from "@/lib/account";
import { EXHAUSTED_TITLE } from "@/lib/messages";

const appOrigin = "https://app.example.test";
const answer = (body: string, status = 200) =>
  vi.fn().mockResolvedValue(new Response(body, { status }));

describe("the free allowance (#197)", () => {
  const read = async (body: string) =>
    await fetchAccount(appOrigin, answer(body));

  it("reads the figure the control plane reports", async () => {
    expect(
      await read(
        '{"signed_in":true,"name":"Ada","provider":"github","remaining_seconds":930}',
      ),
    ).toMatchObject({ remainingSeconds: 930 });
  });

  it("treats anything that is not a number as no figure to show", async () => {
    // An unlimited account, or a ledger the control plane could not read. The
    // page must then say nothing rather than claim the allowance is spent.
    for (const body of [
      '{"signed_in":true,"remaining_seconds":null}',
      '{"signed_in":true,"remaining_seconds":"lots"}',
      '{"signed_in":true}',
    ]) {
      expect(await read(body)).toMatchObject({ remainingSeconds: null });
    }
  });

  it("rounds down to the minute, so it never promises time the gate refuses", () => {
    // 119 seconds is one minute and 59 seconds: saying "about 2 minutes" would
    // offer more than issuance will clamp to.
    expect(remainingLabel(119)).toBe(
      "About 1 minute of free playground time left",
    );
    expect(remainingLabel(930)).toBe(
      "About 15 minutes of free playground time left",
    );
    // Under a minute says so: "0 minutes" reads as nothing left, and there is
    // still a session's worth of seconds here.
    expect(remainingLabel(60)).toBe(
      "About 1 minute of free playground time left",
    );
    expect(remainingLabel(59)).toBe(
      "Less than a minute of free playground time left",
    );
    expect(remainingLabel(1)).toBe(
      "Less than a minute of free playground time left",
    );
    // At zero the token route refuses, so the label must not promise time.
    expect(remainingLabel(0)).toBe(EXHAUSTED_TITLE);
  });
});

describe("fetchAccount", () => {
  it("sends the dashboard cookie and never caches the answer", async () => {
    const fetchImpl = answer('{"signed_in":false}');
    expect(await fetchAccount(appOrigin, fetchImpl)).toEqual({
      status: "signed out",
    });
    expect(fetchImpl).toHaveBeenCalledWith(
      `${appOrigin}/api/playground/account`,
      {
        credentials: "include",
        cache: "no-store",
        signal: expect.any(AbortSignal),
      },
    );
  });

  it("reads a signed-in name and provider", async () => {
    expect(
      await fetchAccount(
        appOrigin,
        answer('{"signed_in":true,"name":"Ada","provider":"github"}'),
      ),
    ).toEqual({
      status: "signed in",
      name: "Ada",
      provider: "github",
      // Absent from this response, and absent is not zero: a control plane
      // that cannot read the allowance must not make the page say none is
      // left (#197).
      remainingSeconds: null,
    });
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
