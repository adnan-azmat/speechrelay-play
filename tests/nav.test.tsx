import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import RootLayout from "@/app/layout";
import Page from "@/app/page";
import { SITES } from "@/design/sites";

const html = renderToStaticMarkup(
  <RootLayout>
    <p>Playground</p>
  </RootLayout>,
);
const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map(
  (match) => match[1] ?? "",
);

describe("site navigation", () => {
  it("renders exactly the live site links", () => {
    const liveHrefs = SITES.filter((site) => site.live).map(
      (site) => site.href,
    );
    const renderedSiteHrefs = hrefs.filter((href) =>
      SITES.some((site) => site.href === href),
    );

    expect(renderedSiteHrefs).toEqual([
      "https://speechrelay.online",
      ...liveHrefs,
    ]);
    for (const site of SITES.filter((site) => !site.live))
      expect(hrefs, `unexpected link to ${site.href}`).not.toContain(site.href);
  });

  it("marks the playground and provides a working skip target", () => {
    const playground = SITES.find((site) => site.id === "play");
    if (!playground)
      throw new Error("the playground is not registered as a site");
    expect(html).toContain(`href="${playground.href}" aria-current="page"`);
    expect(html).toContain('href="#main"');
    expect(html).toContain('<main id="main">');
  });

  // #119: the playground once nested its own <main> inside the layout's, so
  // the skip link landed on a wrapper and landmark lists showed two.
  it("renders one main landmark around the playground", () => {
    const page = renderToStaticMarkup(
      <RootLayout>
        <Page />
      </RootLayout>,
    );
    expect(page.match(/<main\b/g)).toHaveLength(1);
    expect(page).toMatch(/<main id="main">[\s\S]*role="status"/);
  });
});
