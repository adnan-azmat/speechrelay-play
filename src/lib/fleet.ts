export type FleetState = "up" | "down" | "unknown";
export type AttemptReason = "fleet_down" | "at_capacity";

export async function fetchFleetStatus(
  appOrigin: string,
  fetchImpl: typeof fetch = fetch,
): Promise<FleetState> {
  try {
    const response = await fetchImpl(`${appOrigin}/api/playground/status`, {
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
  } catch {
    // A control-plane failure is not evidence that the fleet is down, so let visitors try.
  }
  return "unknown";
}

export async function reportAttempt(
  appOrigin: string,
  reason: AttemptReason,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  try {
    const response = await fetchImpl(`${appOrigin}/api/playground/attempts`, {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ reason }),
    });
    return response.ok;
  } catch {
    return false;
  }
}
