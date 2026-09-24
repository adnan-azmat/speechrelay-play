import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import RootLayout from "@/app/layout";
import Page from "@/app/page";
import { DESTINATIONS, LEGAL_LINKS, SITES } from "@/design/sites";

// The site nav resolves the route while prerendering; this test has no router,
// so it names the playground's own route, "/", where its link is the current
// page rather than only the current site (#135).
vi.mock("next/navigation", () => ({ usePathname: () => "/" }));

const html = renderToStaticMarkup(
  <RootLayout>
    <p>Playground</p>
  </RootLayout>,
);
const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map(
  (match) => match[1] ?? "",
);

describe("site navigation", () => {
  it("renders the product destinations in the header and the footer, and no dead link", () => {
    const destinations = DESTINATIONS.map((destination) => destination.href);
    // The header's destinations, then the footer's: since #185 the footer
    // lists them too, so a reader who reaches the bottom of the page has a way
    // on other than the back button.
    expect(hrefs.filter((href) => destinations.includes(href))).toEqual([
      ...destinations,
      ...destinations,
    ]);
    // Home is the lock-up's link, in the header and the footer, and not a
    // separate "Product" destination (owner, 2026-09-24).
    expect(
      hrefs.filter((href) => href === "https://www.speechrelay.online"),
    ).toHaveLength(2);
    for (const site of SITES.filter((site) => !site.live))
      expect(hrefs, `unexpected link to ${site.href}`).not.toContain(site.href);
    // The dashboard is access now, carried by the account slot, not a
    // destination (#179); a signed-out visitor still gets /signin.
    const app = SITES.find((site) => site.id === "app");
    expect(hrefs).not.toContain(app?.href);
  });

  it("links the legal pages on the canonical marketing host (#177)", () => {
    for (const link of LEGAL_LINKS) expect(hrefs).toContain(link.href);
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
