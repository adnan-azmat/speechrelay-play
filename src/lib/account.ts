import { REQUEST_TIMEOUT_MS, withDeadline } from "./deadline";
import { EXHAUSTED_TITLE } from "./messages";

/** A signed-in account with no free time left: Start would only be refused. */
export function allowanceSpent(account: Account): boolean {
  return (
    account.status === "signed in" &&
    account.remainingSeconds !== null &&
    account.remainingSeconds <= 0
  );
}

export type Account =
  | { status: "checking" }
  | {
      status: "signed in";
      name: string | null;
      provider: string | null;
      /** Free allowance left, in seconds. null when there is no figure to
          show: an unlimited account, or a control plane that could not read
          the ledger. It never means zero (#197). */
      remainingSeconds: number | null;
    }
  | { status: "signed out" }
  | { status: "unknown" };

const PROVIDER_NAMES: Record<string, string> = {
  github: "GitHub",
  google: "Google",
};

/**
 * Asks the dashboard whether this browser is signed in. The route only reads,
 * so calling it on load and again before the microphone costs the visitor
 * nothing (#129).
 */
export async function fetchAccount(
  appOrigin: string,
  fetchImpl: typeof fetch = fetch,
  parentSignal?: AbortSignal,
): Promise<Account> {
  try {
    return await withDeadline<Account>(
      async (signal) => {
        const response = await fetchImpl(
          `${appOrigin}/api/playground/account`,
          {
            signal,
            credentials: "include",
            cache: "no-store",
          },
        );
        if (!response.ok) return { status: "unknown" };
        const body = (await response.json()) as {
          signed_in?: unknown;
          name?: unknown;
          provider?: unknown;
          remaining_seconds?: unknown;
        };
        if (body.signed_in === false) return { status: "signed out" };
        if (body.signed_in !== true) return { status: "unknown" };
        return {
          status: "signed in",
          name: typeof body.name === "string" && body.name ? body.name : null,
          provider: typeof body.provider === "string" ? body.provider : null,
          remainingSeconds:
            typeof body.remaining_seconds === "number" &&
            Number.isFinite(body.remaining_seconds)
              ? Math.max(0, body.remaining_seconds)
              : null,
        };
      },
      REQUEST_TIMEOUT_MS,
      parentSignal,
    );
  } catch {
    // A failed account check is not evidence that the visitor signed out.
    return { status: "unknown" };
  }
}

export function accountLabel(account: {
  name: string | null;
  provider: string | null;
}): string {
  const provider = account.provider && PROVIDER_NAMES[account.provider];
  const via = provider ? ` with ${provider}` : "";
  return account.name
    ? `Signed in${via} as ${account.name}.`
    : `Signed in${via}.`;
}

/** The dashboard route that signs a visitor in and sends them back here. */
export function signInUrl(appOrigin: string): string {
  return `${appOrigin}/playground`;
}

export function signOutUrl(appOrigin: string, returnTo: string): string {
  return `${appOrigin}/api/auth/signout?${new URLSearchParams({ callbackUrl: returnTo })}`;
}

/**
 * The allowance in words a person uses, rounded DOWN to the minute so the page
 * never promises more time than the gate will grant. Under a minute it says so
 * rather than rounding to "0 minutes", which reads as nothing left. At zero
 * nothing is left, and the token route will refuse a Start (#226).
 */
export function remainingLabel(seconds: number): string {
  if (seconds <= 0) return EXHAUSTED_TITLE;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 1) return "Less than a minute of free playground time left";
  return `About ${minutes} ${minutes === 1 ? "minute" : "minutes"} of free playground time left`;
}
