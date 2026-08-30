import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import Page from "@/app/page";
import { SpeakerLimitNotice } from "@/app/playground";
import { metadata } from "@/app/layout";
import { textOf } from "./helpers/html";

const pageHtml = renderToStaticMarkup(<Page />);
const speakerLimitHtml = renderToStaticMarkup(<SpeakerLimitNotice />);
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
  it("has no external URL except configured first-party links, scripts, or images", () => {
    expect(pageHtml).not.toMatch(/<script/i);
    expect(pageHtml).not.toMatch(/<img/i);
    const urls = pageHtml.match(/https?:\/\/[^"'\s<]+/g) ?? [];
    const allowedUrls = [
      process.env.NEXT_PUBLIC_APP_ORIGIN,
      process.env.NEXT_PUBLIC_API_WAITLIST_URL,
    ];
    expect(urls.every((url) => allowedUrls.includes(url))).toBe(true);
  });
});

describe("playground speaker limit", () => {
  it("states the two-speaker limit and how extra voices are handled", () => {
    expect(speakerLimitHtml).toContain("up to 2 speakers per session");
    expect(speakerLimitHtml).toContain(
      "extra voices are not given their own track",
    );
  });

  it("marks four-speaker sessions as a forthcoming paid upgrade without a purchase control", () => {
    expect(speakerLimitHtml).toContain(
      "Four-speaker sessions are coming as a paid upgrade.",
    );
    expect(speakerLimitHtml).not.toMatch(/\$\s*\d|€\s*\d|£\s*\d|price/i);
    expect(speakerLimitHtml).not.toMatch(/<(button|form)\b|checkout|purchase/i);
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
