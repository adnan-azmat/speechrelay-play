import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PLAYGROUND_MAX_SPEAKERS } from "@/lib/session";
import { terminalMessage } from "@/lib/messages";

const root = join(process.cwd(), "contracts", "v1");
const bytes = readFileSync(join(root, "speechrelay-contracts.json"));
const fixture = JSON.parse(bytes.toString()) as {
  supplier_revision: string;
  examples: {
    session_events: Array<Record<string, unknown>>;
    public_error_codes: string[];
    quota_outcomes: Array<Record<string, unknown>>;
    playground_entitlement_policy: Record<string, unknown>;
  };
};
const metadata = JSON.parse(
  readFileSync(join(root, "metadata.json"), "utf8"),
) as Record<string, unknown>;
const policy = fixture.examples.playground_entitlement_policy;

function assertPlaygroundEntitlementPolicy(value: Record<string, unknown>) {
  expect(value).toEqual({
    allowed_modes: ["mt_asr"],
    audio_seconds_per_grant: 300,
    grants_per_day: 5,
    issued_scopes: [
      "asr",
      "mode_mt",
      "speakers_2",
      "store_content",
      "surface_playground",
    ],
    lifetime_audio_seconds: 3600,
    max_expected_speakers: 2,
    scope: "asr",
    store_content: true,
    token_ttl_seconds: 600,
    unlimited_account_quota: null,
  });
}

function assertHandledEvents(events: Array<Record<string, unknown>>) {
  // arrayContaining reads like a whole-list check but is not one.
  expect(events.map((event) => event.type).sort()).toEqual([
    "error",
    "quota.warning",
    "session.completed",
    "session.state",
    "transcript.partial",
  ]);
  expect(events.find((event) => event.type === "error")?.code).toBe("overload");
}

describe("pinned supplier contract", () => {
  it("verifies its local canonical bytes without another checkout or network", () => {
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(
      metadata.fixture_sha256,
    );
    expect(fixture.supplier_revision).toBe(metadata.supplier_git_revision);
  });

  it("covers the events, worker error enums, and quota behavior this client handles", () => {
    const events = fixture.examples.session_events;
    assertHandledEvents(events);
    expect(PLAYGROUND_MAX_SPEAKERS).toBe(2);
    expect(fixture.examples.public_error_codes).toEqual(
      expect.arrayContaining(["overload", "not_ready", "conflict"]),
    );
    expect(
      fixture.examples.quota_outcomes.map((outcome) => outcome.outcome),
    ).toEqual(["unlimited", "within_grace", "exhausted"]);
    expect(terminalMessage("overload", false)).toContain("busy");
    expect(terminalMessage("not_ready", false)).toContain("starting");
    assertPlaygroundEntitlementPolicy(policy);
    expect(policy.issued_scopes).toEqual([
      policy.scope,
      "mode_mt",
      `speakers_${policy.max_expected_speakers}`,
      "store_content",
      "surface_playground",
    ]);
    const differentSpeakerPolicy = {
      ...policy,
      max_expected_speakers: 4,
    };
    expect([
      policy.scope,
      "mode_mt",
      `speakers_${differentSpeakerPolicy.max_expected_speakers}`,
      "store_content",
      "surface_playground",
    ]).not.toEqual(policy.issued_scopes);
    const withoutIssuedScopes = structuredClone(policy);
    delete withoutIssuedScopes.issued_scopes;
    expect(() =>
      assertPlaygroundEntitlementPolicy(withoutIssuedScopes),
    ).toThrow();
  });

  it("rejects event enums and entitlement drift in memory", () => {
    const invalidError = fixture.examples.session_events.map((event) =>
      event.type === "error" ? { ...event, code: "incompatible" } : event,
    );
    expect(() => assertHandledEvents(invalidError)).toThrow();
    expect(() =>
      assertPlaygroundEntitlementPolicy({
        ...policy,
        allowed_modes: ["asr"],
      }),
    ).toThrow();
  });
});
