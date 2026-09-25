import { join } from "node:path";
import type { NextConfig } from "next";

// The header carries only directives that cannot break a statically
// prerendered Next page. Next injects inline bootstrap scripts into every
// document, and a nonce would force every route to render dynamically, which
// #160 deliberately avoids. The strict script policy, including the app and
// worker origins in connect-src, is enforced per page by a `<meta>` holding
// that page's script hashes, written at the end of
// the build by the `scripts/csp-hashes.mjs` adapter from `csp-policy.mjs` (#228).
const ENFORCED_CSP = [
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
].join("; ");

const SECURITY_HEADERS = [
  // Explicit rather than Vercel's default, which omits includeSubDomains. No
  // `preload`: submission is hard to reverse and is an owner decision (#125).
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains",
  },
  { key: "X-Content-Type-Options", value: "nosniff" },
  // Superseded by frame-ancestors, kept for older browsers.
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    // Capture needs the microphone on this origin and nothing else.
    key: "Permissions-Policy",
    value:
      "camera=(), microphone=(self), geolocation=(), payment=(), usb=(), browsing-topics=()",
  },
  { key: "Content-Security-Policy", value: ENFORCED_CSP },
];

// Prerendered documents change only on deploy. A short browser fresh window
// keeps a normal revisit from re-fetching the document while a deploy is
// visible immediately on hard reload and within the window; background
// revalidation refreshes an expired copy. Hashed /_next/static assets keep
// Next's immutable caching because this rule excludes them (#160).
const DOCUMENT_CACHE = "public, max-age=300, stale-while-revalidate=86400";

const nextConfig: NextConfig = {
  adapterPath: join(process.cwd(), "scripts/csp-hashes.mjs"),
  // The workspace above this checkout holds a stray package-lock.json, which
  // makes Next's output file tracing warn and guess the wrong root (#160).
  outputFileTracingRoot: process.cwd(),
  async headers() {
    return [
      {
        source: "/((?!_next/static).*)",
        headers: [
          ...SECURITY_HEADERS,
          { key: "Cache-Control", value: DOCUMENT_CACHE },
        ],
      },
    ];
  },
};

export default nextConfig;
