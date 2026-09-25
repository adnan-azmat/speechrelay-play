// The strict policy the prerendered playground enforces through the `<meta>`
// that `scripts/csp-hashes.mjs` writes after the build, with each page's inline
// script hashes appended to `script-src` (#228). `frame-ancestors` cannot live
// in a meta policy, so it stays in the response header in `next.config.ts`.

// The playground is the one front end that talks to another origin: it fetches
// a short-lived token from the app and opens a WebSocket to the worker. Both
// origins come from the public environment at build time, so a site with no
// worker configured still gets a valid, narrower policy.
function originOf(value) {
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
].filter(Boolean);

export const STRICT_CSP = [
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
];
