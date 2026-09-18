import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const pageStyles = ["src/app/globals.css", "src/app/page.module.css"]
  .map((file) => readFileSync(resolve(process.cwd(), file), "utf8"))
  .join("\n");

describe("playground page styles", () => {
  it("keeps colours and control geometry in the shared token system", () => {
    expect(pageStyles).not.toMatch(/#[0-9a-f]{3,8}/i);
    expect(pageStyles).not.toMatch(/border-radius:\s*(?:\d|#)/i);
    expect(pageStyles).not.toContain("main a");
    expect(pageStyles).not.toContain("radius-pill");
  });
});
