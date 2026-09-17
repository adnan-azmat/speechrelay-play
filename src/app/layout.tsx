import type { Metadata } from "next";
import type { ReactNode } from "react";
import { SiteFooter, SiteHeader } from "@/design/site-chrome";
// Tokens define custom properties, base consumes them, and globals must come last.
import "@/design/tokens.css";
import "@/design/base.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "SpeechRelay playground",
  description: "A registration-gated multi-talker transcription playground.",
};

// The playground is an app surface, so it takes the identity's ink mode; the
// marketing site and the docs stay on paper. Both modes define the same tokens.
export default function RootLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en" data-mode="ink">
      <body>
        <SiteHeader current="play" />
        <main id="main">{children}</main>
        <SiteFooter />
      </body>
    </html>
  );
}
