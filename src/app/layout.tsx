import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { SiteHeader } from "@/design/site-chrome";
import { AccountFooter, HeaderAccount } from "./header-account";
import { SiteAnalytics } from "@/design/site-analytics";
import { LEGAL_LINKS, SITES } from "@/design/sites";
import { socialMetadata } from "@/design/social";
// Tokens define custom properties, base consumes them, and globals must come last.
import "@/design/tokens.css";
import "@/design/base.css";
import "./globals.css";

// The one place this app's own origin is written down is the shared site list.
const ORIGIN = SITES.find((site) => site.id === "play")!.href;
const TITLE = "SpeechRelay playground";
const DESCRIPTION =
  "A registration-gated multi-talker transcription playground.";

export const metadata: Metadata = {
  metadataBase: new URL(ORIGIN),
  title: TITLE,
  description: DESCRIPTION,
  // The playground link is the one most likely to be shared, so it carries a
  // card rather than arriving as a blank rectangle (#152).
  ...socialMetadata({
    origin: ORIGIN,
    path: "/",
    title: TITLE,
    description: DESCRIPTION,
  }),
};

// The browser's own chrome and the platform's form and scrollbar colours:
// ink mode, whatever the system setting is. The value is --color-bg for ink in
// src/design/tokens.css, and tests/viewport.test.ts fails if the two drift.
export const viewport: Viewport = {
  themeColor: "#1a1a18",
  colorScheme: "dark",
};

// The playground is an app surface, so it takes the identity's ink mode; the
// marketing site and the docs stay on paper. Both modes define the same tokens.
export default function RootLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en" data-mode="ink">
      <body>
        <SiteHeader current="play" account={<HeaderAccount />} />
        <main id="main">{children}</main>
        <AccountFooter legalLinks={LEGAL_LINKS} />
        <SiteAnalytics />
      </body>
    </html>
  );
}
