"use client";

import { useSyncExternalStore } from "react";
import { AccountSignIn, AccountSignedIn } from "@/design/site-chrome";
import { signInUrl, signOutUrl } from "@/lib/account";
import {
  accountServerSnapshot,
  accountSnapshot,
  subscribeToAccount,
} from "@/lib/account-store";
import { config } from "@/lib/config";

/**
 * Who you are, in the site header, the same place every other SpeechRelay site
 * puts it (#185). It used to sit in the middle of the playground page, between
 * two blocks of explanation, where it competed with the page's own content and
 * told a signed-in visitor nothing about where their account lives.
 *
 * It reads the answer the playground already fetched rather than asking again:
 * one request, one opinion about the session.
 */
export function HeaderAccount() {
  const account = useSyncExternalStore(
    subscribeToAccount,
    accountSnapshot,
    accountServerSnapshot,
  );
  const appOrigin = config.appOrigin;
  if (!appOrigin) return null;

  if (account.status === "signed in") {
    return (
      <AccountSignedIn
        name={account.name}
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
