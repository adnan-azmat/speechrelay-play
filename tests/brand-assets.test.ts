import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Next serves icons and share cards from src/app by file name, so each site
// needs its own copy of files that must be identical on all five. The copies
// are what a browser fetches and src/design holds the vendored original;
// this is what stops the two from drifting (#152).

const brand = (name: string) => readFileSync(join("src/design", name));
const app = (name: string) => readFileSync(join("src/app", name));

describe("brand assets (#152)", () => {
  it.each(["icon.svg", "apple-icon.png", "favicon.ico"])(
    "serves %s exactly as the design system draws it",
    (name) => {
      expect(app(name)).toEqual(brand(name));
    },
  );

  it("serves the share card under both of Next's names", () => {
    // og:image comes from opengraph-image and twitter:image from twitter-image;
    // a card under only the first name gives a bare link on some services.
    for (const name of ["opengraph-image.png", "twitter-image.png"]) {
      expect(app(name), name).toEqual(brand("opengraph-image.png"));
    }
  });

  it("keeps the icon self-contained, with both modes in the file", () => {
    // The SVG namespace is a URL but not a request; anything else that could
    // be fetched is what this rules out.
    const svg = brand("icon.svg")
      .toString()
      .replace('xmlns="http://www.w3.org/2000/svg"', "");
    expect(svg).not.toMatch(/https?:|href|<image|url\(/i);
    // A tab strip has no page behind it to take a mode from.
    expect(svg).toContain("prefers-color-scheme: dark");
  });
});
