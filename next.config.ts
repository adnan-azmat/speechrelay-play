import type { NextConfig } from "next";

// The enforced policy carries only directives that cannot break a statically
// prerendered Next page. Next injects an inline bootstrap script into every
// document, and a nonce would force every route to render dynamically, which
// #160 deliberately avoids. The strict script policy therefore ships in
// `Content-Security-Policy-Report-Only` (below) so it is observable without
// breaking capture or the transcript; move it into the enforced header once a
// nonce or hash pipeline exists (#125).
const ENFORCED_CSP = [
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
].join("; ");

// The playground is the one front end that talks to another origin: it fetches
// a short-lived token from the app and opens a WebSocket to the worker. Both
// origins come from the public environment at build time, so a site with no
// worker configured still gets a valid, narrower policy.
function originOf(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    return new URL(value).origin;
  } catch {
    return undefined;
  }
}

const connectSources = [
  "'self'",
  originOf(process.env.NEXT_PUBLIC_APP_ORIGIN),
  originOf(process.env.NEXT_PUBLIC_WORKER_WS_URL),
].filter((source): source is string => Boolean(source));

const REPORT_ONLY_CSP = [
  "default-src 'self'",
  // `blob:` is the AudioWorklet module built from a Blob URL in playground.tsx.
  "script-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  `connect-src ${connectSources.join(" ")}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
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
  { key: "Content-Security-Policy-Report-Only", value: REPORT_ONLY_CSP },
];

// Prerendered documents change only on deploy. A short browser fresh window
// keeps a normal revisit from re-fetching the document while a deploy is
// visible immediately on hard reload and within the window; background
// revalidation refreshes an expired copy. Hashed /_next/static assets keep
// Next's immutable caching because this rule excludes them (#160).
const DOCUMENT_CACHE = "public, max-age=300, stale-while-revalidate=86400";

const nextConfig: NextConfig = {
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
