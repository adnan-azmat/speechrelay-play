import { describe, expect, it } from "vitest";

// csp-policy.mjs reads the public origins when the module loads, so set them
// before the dynamic import that evaluates it.
process.env.NEXT_PUBLIC_APP_ORIGIN = "https://app.example.test";
process.env.NEXT_PUBLIC_WORKER_WS_URL = "wss://worker.example.test/v1/stream";
const nextConfig = (await import("../next.config")).default;
const { STRICT_CSP } = await import("../csp-policy.mjs");

async function headerRules() {
  return (await nextConfig.headers?.()) ?? [];
}

function valueOf(
  rules: Awaited<ReturnType<typeof headerRules>>,
  key: string,
): string | undefined {
  for (const rule of rules) {
    const header = rule.headers.find(
      (h) => h.key.toLowerCase() === key.toLowerCase(),
    );
    if (header) return header.value;
  }
  return undefined;
}

function directive(csp: string | undefined, name: string): string {
  return (
    csp
      ?.split(";")
      .map((part) => part.trim())
      .find((part) => part.startsWith(name)) ?? ""
  );
}

describe("security response headers (#125)", () => {
  it("sets the response hardening headers", async () => {
    const rules = await headerRules();
    expect(valueOf(rules, "X-Content-Type-Options")).toBe("nosniff");
    expect(valueOf(rules, "Referrer-Policy")).toBe(
      "strict-origin-when-cross-origin",
    );
    expect(valueOf(rules, "X-Frame-Options")).toBe("DENY");
  });

  it("allows the microphone on this origin and nothing else", async () => {
    const policy = valueOf(await headerRules(), "Permissions-Policy");
    expect(policy).toContain("microphone=(self)");
    expect(policy).toContain("camera=()");
  });

  it("sets HSTS with includeSubDomains and without preload", async () => {
    const hsts = valueOf(await headerRules(), "Strict-Transport-Security");
    expect(hsts).toContain("includeSubDomains");
    expect(hsts).not.toContain("preload");
  });

  it("enforces frame-ancestors and no inline script in the enforced CSP", async () => {
    const csp = valueOf(await headerRules(), "Content-Security-Policy");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain("unsafe-inline");
    expect(csp).not.toContain("unsafe-eval");
  });

  it("sends no report-only policy, since the strict one is enforced (#228)", async () => {
    expect(
      valueOf(await headerRules(), "Content-Security-Policy-Report-Only"),
    ).toBeUndefined();
  });

  it("enforces a strict script policy that still allows the capture worklet", () => {
    const script = directive(STRICT_CSP.join("; "), "script-src");
    expect(script).toContain("'self'");
    // The AudioWorklet module is a Blob URL, so blob: has to stay.
    expect(script).toContain("blob:");
    expect(script).not.toContain("unsafe-inline");
    expect(script).not.toContain("unsafe-eval");
  });

  it("allows the app and worker origins in connect-src", () => {
    const connect = directive(STRICT_CSP.join("; "), "connect-src");
    expect(connect).toContain("'self'");
    expect(connect).toContain("https://app.example.test");
    expect(connect).toContain("wss://worker.example.test");
  });
});

describe("static document caching (#160)", () => {
  it("lets the browser reuse the prerendered page with revalidation", async () => {
    const cache = valueOf(await headerRules(), "Cache-Control");
    expect(cache).toContain("max-age=300");
    expect(cache).toContain("stale-while-revalidate");
    expect(cache).not.toContain("no-store");
  });

  it("does not override hashed asset caching", async () => {
    const rules = await headerRules();
    expect(
      rules.every((rule) => rule.source.includes("(?!_next/static)")),
    ).toBe(true);
  });
});
