import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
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
  LANGUAGE_NOTE,
  SIGN_IN_TO_START,
} from "@/lib/messages";
import { textOf } from "./helpers/html";

const CONSENT_SPEAKERS =
  "This playground handles up to eight speakers per session, four at a time.";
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
    // Owner-approved consent wording (DECISIONS 2026-09-27): only the speaker
    // sentence changed, and the sign-in line moved to a paragraph of its own
    // that a signed-in visitor does not see (#330, DECISIONS 2026-10-05).
    const paragraphs = [...pageHtml.matchAll(/<p\b[^>]*>(.*?)<\/p>/gs)].map(
      (match) => textOf(match[1]!).replace(/\s+/g, " ").trim(),
    );
    expect(paragraphs).toContain(SIGN_IN_TO_START);
    expect(paragraphs).toContain(`${CONSENT_SPEAKERS} ${HOW_IT_WORKS_AUDIO}`);
    const startIndex = text.indexOf("Start microphone");
    // The static site can render an honest "not configured" state in CI and
    // on a fresh checkout. When the action exists, all preflight obligations
    // must precede it; the configured fixture run covers that branch.
    if (startIndex === -1) return;
    expect(text.indexOf("Sign in with Google or GitHub")).toBeLessThan(
      startIndex,
    );
    expect(text.indexOf(CONSENT_SPEAKERS)).toBeGreaterThanOrEqual(0);
    expect(text.indexOf(CONSENT_SPEAKERS)).toBeLessThan(startIndex);
    expect(text.indexOf(HOW_IT_WORKS_AUDIO)).toBeLessThan(startIndex);
  });

  it("states the supported language before the visitor can start (#309)", () => {
    const text = textOf(pageHtml).replace(/\s+/g, " ");
    expect(text).toContain(LANGUAGE_NOTE);
    // The consent paragraph stays word for word; the language note is not in it.
    expect(text).toContain(`${CONSENT_SPEAKERS} ${HOW_IT_WORKS_AUDIO}`);
    expect(text.indexOf(LANGUAGE_NOTE)).toBeLessThan(
      text.indexOf("Sign in with Google or GitHub"),
    );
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
    expect(text).toContain("up to eight speakers per session, four at a time");
    expect(text).toContain(
      "When more than four people talk at the same moment",
    );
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

// The build-time limit may be set from one to eight; every value must read as
// English, and one speaker has no "other people" to talk with (REVIEW-2, #251).
describe.each([
  ["1", "one speaker per session", "talk, then finish"],
  ["2", "up to two speakers per session", "talk with one other person"],
  [
    "4",
    "up to four speakers per session",
    "talk with up to three other people",
  ],
  [
    "8",
    "up to eight speakers per session, four at a time",
    "talk with up to seven other people",
  ],
])("speaker copy for a limit of %s", (limit, capacity, howItWorks) => {
  it("names the capacity and the people in plain English", async () => {
    vi.stubEnv("NEXT_PUBLIC_PLAYGROUND_MAX_SPEAKERS", limit);
    vi.resetModules();
    try {
      const sections = await import("@/app/static-sections");
      const { HOW_IT_WORKS_STEPS } = await import("@/lib/messages");
      const text = [
        textOf(renderToStaticMarkup(<sections.HowItWorks />)),
        textOf(renderToStaticMarkup(<sections.SpeakerLimitNotice />)),
        ...HOW_IT_WORKS_STEPS,
      ]
        .join("\n")
        .replace(/\s+/g, " ");
      expect(text).toContain(`This playground handles ${capacity}.`);
      expect(text).toContain(howItWorks);
      expect(text).not.toMatch(/\b[01] (speakers|people|voices|other)\b|\b0\b/);
      expect(text).not.toMatch(/\bone (speakers|people|voices)\b/);
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });
});

// The one allowed exception to "no analytics" is cookieless page-view
// counting from this origin (owner, 2026-10-04, #313), loaded by the shared
// site-analytics module: page views only, so nothing from a session, the
// transcript or the token can reach it. Any other module that adds a script,
// or any analytics package, is a new third party and fails here.
describe("runtime scripts", () => {
  it("are added only by the same-origin analytics module", () => {
    const sources = readdirSync("src", { recursive: true, encoding: "utf8" })
      .filter((file) => /\.(ts|tsx|mjs|js)$/.test(file))
      .map((file) => ({ file, text: readFileSync(join("src", file), "utf8") }));
    for (const { file, text } of sources) {
      // A package import, not one of this repository's own modules.
      expect(text, file).not.toMatch(/from\s+["'](?!@\/|\.)[^"']*analytic/);
      expect(text, file).not.toMatch(/next\/script/);
      if (file === join("design", "site-analytics.tsx")) continue;
      expect(text, file).not.toMatch(/createElement\(\s*["']script/);
    }
  });
});
