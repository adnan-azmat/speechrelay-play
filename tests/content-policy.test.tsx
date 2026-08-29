import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import Page from "@/app/page";
import { metadata } from "@/app/layout";
import { textOf } from "./helpers/html";

const pageHtml = renderToStaticMarkup(<Page />);
const siteCopy = [
  String(metadata.title ?? ""),
  String(metadata.description ?? ""),
  textOf(pageHtml),
].join("\n");

describe("content policy", () => {
  it.each([
    /%/,
    /\buptime\b/i,
    /\bSLA\b/i,
    /\bguarantee\b/i,
    /real[-\s]?time/i,
    /99\.9/,
  ])("does not publish %s", (pattern) => expect(siteCopy).not.toMatch(pattern));
  it("has no bare static seconds or milliseconds figure", () =>
    expect(siteCopy).not.toMatch(
      /\d+(\.\d+)?\s*(s|sec|secs|second|seconds|ms)\b/i,
    ));
  it("has no external URL except the configured dashboard link, script, or image", () => {
    expect(pageHtml).not.toMatch(/<script/i);
    expect(pageHtml).not.toMatch(/<img/i);
    const urls = pageHtml.match(/https?:\/\/[^"'\s<]+/g) ?? [];
    expect(
      urls.every((url) => url === process.env.NEXT_PUBLIC_APP_ORIGIN),
    ).toBe(true);
  });
});

describe("security invariant: token persistence is forbidden", () => {
  // A token must remain memory-only; this protects the dashboard session boundary.
  it("does not use a token-persisting browser API anywhere in src", () => {
    const sourceRoot = resolve(process.cwd(), "src");
    const files = readdirSync(sourceRoot, { recursive: true })
      .map(String)
      .filter((entry) => entry.endsWith(".ts") || entry.endsWith(".tsx"));
    const source = files
      .map((file) => readFileSync(resolve(sourceRoot, file), "utf8"))
      .join("\n");
    expect(source).not.toMatch(/localStorage|sessionStorage|document\.cookie/);
  });
});
