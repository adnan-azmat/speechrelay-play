"use client";

import { useEffect, useSyncExternalStore } from "react";
import {
  AccountSignIn,
  AccountSignedIn,
  SiteFooter,
} from "@/design/site-chrome";
import { fetchAccount, signInUrl, signOutUrl } from "@/lib/account";
import {
  accountServerSnapshot,
  accountSnapshot,
  publishAccount,
  subscribeToAccount,
} from "@/lib/account-store";
import { config } from "@/lib/config";
import { SIGN_IN_TO_START } from "@/lib/messages";

/**
 * Who you are, in the site header, the same place every other SpeechRelay site
 * puts it (#185). It used to sit in the middle of the playground page, between
 * two blocks of explanation, where it competed with the page's own content and
 * told a signed-in visitor nothing about where their account lives.
 *
 * It reads the answer the playground already fetched rather than asking again:
 * one request, one opinion about the session.
 */
function useAccount() {
  return useSyncExternalStore(
    subscribeToAccount,
    accountSnapshot,
    accountServerSnapshot,
  );
}

export function HeaderAccount() {
  const account = useAccount();
  const appOrigin = config.appOrigin;
  if (!appOrigin) return null;

  if (account.status === "signed in") {
    return (
      <AccountSignedIn
        name={account.name}
        // Saved recordings are what a returning visitor comes back for, so
        // they are one step from any state of the page, not inside the
        // dashboard's overview (#303).
        links={[
          { href: `${appOrigin}/dashboard/sessions`, label: "Recordings" },
        ]}
        dashboardHref={`${appOrigin}/dashboard`}
        signOutHref={signOutUrl(appOrigin, window.location.origin)}
      />
    );
  }
  // "unknown" means the check failed, not that nobody is signed in, so the
  // route is offered without any claim about the current state. While the
  // answer is still "checking" the header stays empty rather than guessing:
  // telling someone who is signed in to sign in is worse than a brief gap.
  if (account.status === "signed out" || account.status === "unknown") {
    return <AccountSignIn href={signInUrl(appOrigin)} />;
  }
  return null;
}

/**
 * The footer's access route, from the same answer as the header (#185), so a
 * signed-in visitor is not offered "Dashboard" at the top of the page and
 * "Sign in" at the bottom. Until the answer arrives it offers the sign-in
 * route, which is a link rather than a claim about the session.
 */
export function AccountFooter({
  legalLinks,
}: {
  legalLinks: readonly { href: string; label: string }[];
}) {
  const account = useAccount();
  const appOrigin = config.appOrigin;
  const access = !appOrigin
    ? undefined
    : account.status === "signed in"
      ? { href: `${appOrigin}/dashboard`, label: "Dashboard" }
      : { href: signInUrl(appOrigin), label: "Sign in" };
  return <SiteFooter current="play" legalLinks={legalLinks} access={access} />;
}

/**
 * The sign-in requirement before Start, on its own line beside the consent
 * paragraph and only while nobody is known to be signed in (owner, #330). The
 * server has no session, so the server render keeps it and a signed-out
 * visitor reads it before any button (#129); a signed-in visitor loses it as
 * soon as the playground's account answer arrives.
 */
export function SignInToStart({ className }: { className?: string }) {
  const account = useAccount();
  if (account.status === "signed in") return null;
  return <p className={className}>{SIGN_IN_TO_START}</p>;
}

/**
 * The account read for a page without the playground island, such as the 404
 * (#332). On the home page the island asks and publishes the answer; anywhere
 * else nothing would, and the header's slot would wait on "checking" forever
 * while the footer offered "Sign in". Render it only where the island is
 * absent, so each page still makes one request.
 */
export function AccountCheck() {
  useEffect(() => {
    const appOrigin = config.appOrigin;
    if (!appOrigin) return;
    const controller = new AbortController();
    void fetchAccount(appOrigin, fetch, controller.signal).then((account) => {
      if (!controller.signal.aborted) publishAccount(account);
    });
    return () => controller.abort();
  }, []);
  return null;
}
