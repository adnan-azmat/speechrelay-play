import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { STRICT_CSP } from "../csp-policy.mjs";
import { withPolicy } from "../scripts/csp-hashes.mjs";

// The browser proof is a production page with zero CSP messages (#228); these
// pin what the post-build step writes and when it refuses.
const sha = (text: string) =>
  `'sha256-${createHash("sha256").update(text).digest("base64")}'`;
const page = (head: string, body: string) =>
  `<!DOCTYPE html><html><head>${head}</head><body>${body}</body></html>`;

describe("csp-hashes (#228)", () => {
  it("enforces the strict policy with each inline script's hash", () => {
    const html = withPolicy(
      page(
        '<meta charSet="utf-8"/><script src="/_next/static/a.js" async=""></script>',
        "<script>self.__next_f.push([1])</script><script>boot()</script>",
      ),
      STRICT_CSP,
    );
    const policy = html.match(/content="([^"]*)"/)?.[1] ?? "";
    const scriptSrc = policy
      .split("; ")
      .find((directive) => directive.startsWith("script-src"));

    const base = STRICT_CSP.find((directive) =>
      directive.startsWith("script-src"),
    );
    expect(scriptSrc).toBe(
      `${base} ${sha("self.__next_f.push([1])")} ${sha("boot()")}`,
    );
    expect(scriptSrc).not.toMatch(/unsafe-inline|unsafe-eval/);
    expect(policy.split("; ")).toHaveLength(STRICT_CSP.length);
    // Before every script, so the policy governs all of them.
    expect(html.indexOf("Content-Security-Policy")).toBeLessThan(
      html.indexOf("<script"),
    );
  });

  it("refuses a page it cannot protect or has already rewritten", () => {
    const policed = (html: string) => withPolicy(html, STRICT_CSP);
    expect(() => policed(page("<script>x()</script>", ""))).toThrow();
    expect(() =>
      policed(page('<script>x()</script><meta charSet="utf-8"/>', "")),
    ).toThrow(/before the policy/);
    const once = policed(page('<meta charSet="utf-8"/>', ""));
    expect(() => policed(once)).toThrow(/already/);
  });
});
