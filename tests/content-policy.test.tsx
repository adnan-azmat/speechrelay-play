import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import Page from "@/app/page";
import { SpeakerLimitNotice } from "@/app/static-sections";
import { metadata } from "@/app/layout";
import {
  AT_CAPACITY_DETAIL,
  AT_CAPACITY_TITLE,
  FLEET_DOWN_COUNTED,
  FLEET_DOWN_DETAIL,
  FLEET_DOWN_TITLE,
  HOW_IT_WORKS_AUDIO,
} from "@/lib/messages";
import { textOf } from "./helpers/html";

const pageHtml = renderToStaticMarkup(<Page />);
const speakerLimitHtml = renderToStaticMarkup(<SpeakerLimitNotice />);
const siteCopy = [
  String(metadata.title ?? ""),
  String(metadata.description ?? ""),
  textOf(pageHtml),
  FLEET_DOWN_TITLE,
  FLEET_DOWN_DETAIL,
  FLEET_DOWN_COUNTED,
  AT_CAPACITY_TITLE,
  AT_CAPACITY_DETAIL,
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

describe("before any button press", () => {
  // #129: a visitor must learn that sign-in is needed before the page can ask
  // for the microphone, so the server-rendered page itself must say it.
  it("states the sign-in requirement and its providers", () => {
    const text = textOf(pageHtml);
    expect(text).toContain("Sign in with Google or GitHub");
    // #49: the other speaker never signed anything; this line and the
    // privacy policy are where they are covered.
    expect(text).toContain("Tell anyone else you record.");
    const startIndex = text.indexOf("Start microphone");
    // The static site can render an honest "not configured" state in CI and
    // on a fresh checkout. When the action exists, all preflight obligations
    // must precede it; the configured fixture run covers that branch.
    if (startIndex === -1) return;
    expect(text.indexOf("Sign in with Google or GitHub")).toBeLessThan(
      startIndex,
    );
    expect(text.indexOf("speakers per session")).toBeLessThan(startIndex);
    expect(text.indexOf(HOW_IT_WORKS_AUDIO)).toBeLessThan(startIndex);
  });

  it("puts the recorded working surface ahead of the longer explanation", () => {
    const text = textOf(pageHtml).replace(/\s+/g, " ");
    expect(text).toContain("Where shall we meet?");
    expect(text.indexOf("Where shall we meet?")).toBeLessThan(
      text.indexOf("How it works"),
    );
    expect(pageHtml).not.toMatch(/<ol\b/);
  });
});

describe("fleet state copy", () => {
  // Owner decision 2026-09-17 (#139): the fleet is started by hand and can stay
  // full for a day, so at-capacity copy sets no timeframe and promises no wait.
  it("uses the owner-approved fleet-down and capacity detail", () => {
    expect(AT_CAPACITY_DETAIL).toBe(
      "All sessions are busy right now, so this session was not started. Capacity is limited; please try again later.",
    );
    expect(siteCopy).not.toMatch(
      /few minutes|shortly|\bsoon\b|\bwait\b|queue/i,
    );
    expect(FLEET_DOWN_DETAIL).toBe(
      "We could not reach the service. You can try again later.",
    );
    expect(FLEET_DOWN_DETAIL).not.toMatch(/upgrad|more capacity|soon|coming/i);
  });
});

describe("playground speaker limit", () => {
  it("states the eight-speaker limit, four at once, and how extra voices are handled", () => {
    const text = textOf(speakerLimitHtml).replace(/\s+/g, " ");
    expect(text).toContain("Eight-speaker playground");
    expect(text).toContain("up to 8 speakers per session");
    expect(text).toContain("When more than 4 people talk at the same moment");
    expect(text).toContain("extra voices are not given their own track");
  });

  it("promises no paid upgrade and offers no purchase control", () => {
    expect(speakerLimitHtml).not.toContain("paid upgrade");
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
