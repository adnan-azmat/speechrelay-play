export type Account =
  | { status: "checking" }
  | { status: "signed in"; name: string | null; provider: string | null }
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
): Promise<Account> {
  try {
    const response = await fetchImpl(`${appOrigin}/api/playground/account`, {
      credentials: "include",
      cache: "no-store",
    });
    if (!response.ok) return { status: "unknown" };
    const body = (await response.json()) as {
      signed_in?: unknown;
      name?: unknown;
      provider?: unknown;
    };
    if (body.signed_in === false) return { status: "signed out" };
    if (body.signed_in !== true) return { status: "unknown" };
    return {
      status: "signed in",
      name: typeof body.name === "string" && body.name ? body.name : null,
      provider: typeof body.provider === "string" ? body.provider : null,
    };
  } catch {
    // Not knowing is not the same as signed out: the token request still decides.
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
