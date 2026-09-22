import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import RouteError from "@/app/error";
import NotFound from "@/app/not-found";

// The route-level not-found and error pages (#167). Both render inside the
// root layout, so they carry only the page's own content; these tests pin the
// copy and the way back.
describe("branded route states (#167)", () => {
  it("replaces the framework's stock not-found body", () => {
    const html = renderToStaticMarkup(<NotFound />);
    expect(html).toContain("That page does not exist");
    expect(html).toContain('href="/"');
    expect(html).not.toContain("This page could not be found");
  });

  it("explains a failure and offers a retry plus a way back", () => {
    const html = renderToStaticMarkup(
      <RouteError error={new globalThis.Error("boom")} retry={() => {}} />,
    );
    expect(html).toContain("This page could not be shown");
    expect(html).toContain(">Try again</button>");
    expect(html).toContain('href="/"');
  });
});
