import { REQUEST_TIMEOUT_MS, withDeadline } from "./deadline";

export type FleetState = "up" | "down" | "unknown";
export type AttemptReason = "fleet_down" | "at_capacity";

export async function fetchFleetStatus(
  appOrigin: string,
  fetchImpl: typeof fetch = fetch,
  parentSignal?: AbortSignal,
): Promise<FleetState> {
  try {
    return await withDeadline<FleetState>(
      async (signal) => {
        const response = await fetchImpl(`${appOrigin}/api/playground/status`, {
          signal,
          credentials: "omit",
          cache: "no-store",
        });
        if (!response.ok) return "unknown";
        const body = (await response.json()) as { fleet?: unknown };
        if (
          body.fleet === "up" ||
          body.fleet === "down" ||
          body.fleet === "unknown"
        )
          return body.fleet;
        return "unknown";
      },
      REQUEST_TIMEOUT_MS,
      parentSignal,
    );
  } catch {
    // A control-plane failure is not evidence that the fleet is down, so let visitors try.
  }
  return "unknown";
}

export async function reportAttempt(
  appOrigin: string,
  reason: AttemptReason,
  fetchImpl: typeof fetch = fetch,
  parentSignal?: AbortSignal,
): Promise<boolean> {
  try {
    return await withDeadline(
      async (signal) => {
        const response = await fetchImpl(
          `${appOrigin}/api/playground/attempts`,
          {
            signal,
            method: "POST",
            credentials: "include",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ reason }),
          },
        );
        return response.ok;
      },
      REQUEST_TIMEOUT_MS,
      parentSignal,
    );
  } catch {
    return false;
  }
}
