import type { Account } from "@/lib/account";

/**
 * One account answer, shared by the page and the site header.
 *
 * The header shows who you are (#185) and the playground gates the microphone
 * on the same fact (#129), and they live on opposite sides of the layout
 * boundary. The obvious fix — let each fetch it — issues two no-store requests
 * on every load and makes the page and the header two separate opinions about
 * one session. So the playground, which must ask anyway, publishes what it
 * learned and the header reads it.
 *
 * Deliberately a module-level store rather than context: it keeps the
 * playground's own hook sequence untouched, which its unit tests depend on.
 */
const UNKNOWN: Account = { status: "checking" };

let current: Account = UNKNOWN;
const listeners = new Set<() => void>();

export function publishAccount(account: Account): void {
  current = account;
  for (const listener of listeners) listener();
}

export function subscribeToAccount(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function accountSnapshot(): Account {
  return current;
}

/** The server has no session to read, so it renders the same "not yet known"
    state the client starts from, and the two agree on first paint. */
export function accountServerSnapshot(): Account {
  return UNKNOWN;
}

/** Test seam: each test starts from a page that has asked nothing yet. */
export function resetAccountStore(): void {
  current = UNKNOWN;
  listeners.clear();
}
