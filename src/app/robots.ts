import type { MetadataRoute } from "next";

// Owner decision 2026-09-17 (#145): only the landing page may be crawled, so
// people can find the playground while API and auth paths stay out of search
// results. There is no sitemap. "/$" matches the landing page alone; a bare
// "Allow: /" would tie with "Disallow: /" and allow everything. Page assets
// stay fetchable so a crawler can render the landing page.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: ["/$", "/_next/static/"], disallow: "/" },
  };
}
