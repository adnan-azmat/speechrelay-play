import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchFleetStatus, reportAttempt } from "@/lib/fleet";

const appOrigin = "https://app.example.test";

describe("fetchFleetStatus", () => {
  it("returns valid fleet states", async () => {
    expect(
      await fetchFleetStatus(
        appOrigin,
        vi.fn().mockResolvedValue(new Response('{"fleet":"up"}')),
      ),
    ).toBe("up");
    expect(
      await fetchFleetStatus(
        appOrigin,
        vi.fn().mockResolvedValue(new Response('{"fleet":"down"}')),
      ),
    ).toBe("down");
  });

  it("returns unknown for a non-success response", async () => {
    await expect(
      fetchFleetStatus(
        appOrigin,
        vi.fn().mockResolvedValue(new Response(null, { status: 500 })),
      ),
    ).resolves.toBe("unknown");
  });

  it("returns unknown when fetching or decoding the response fails", async () => {
    await expect(
      fetchFleetStatus(
        appOrigin,
        vi.fn().mockRejectedValue(new Error("offline")),
      ),
    ).resolves.toBe("unknown");
    await expect(
      fetchFleetStatus(
        appOrigin,
        vi.fn().mockResolvedValue(new Response("not json")),
      ),
    ).resolves.toBe("unknown");
  });

  it("returns unknown for an invalid fleet state", async () => {
    await expect(
      fetchFleetStatus(
        appOrigin,
        vi.fn().mockResolvedValue(new Response('{"fleet":"sideways"}')),
      ),
    ).resolves.toBe("unknown");
  });

  it("requests the status endpoint without credentials", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response('{"fleet":"up"}'));
    await fetchFleetStatus(appOrigin, fetchImpl);
    expect(fetchImpl).toHaveBeenCalledWith(
      `${appOrigin}/api/playground/status`,
      {
        signal: expect.any(AbortSignal),
        credentials: "omit",
        cache: "no-store",
      },
    );
  });

  it("never renders a failed readiness probe as a deliberate shutdown", async () => {
    // A failed status request cannot establish the worker readiness state.
    await expect(
      fetchFleetStatus(
        appOrigin,
        vi.fn().mockResolvedValue(new Response(null, { status: 500 })),
      ),
    ).resolves.toBe("unknown");
    await expect(
      fetchFleetStatus(
        appOrigin,
        vi.fn().mockRejectedValue(new Error("offline")),
      ),
    ).resolves.toBe("unknown");
    await expect(
      fetchFleetStatus(
        appOrigin,
        vi.fn().mockResolvedValue(new Response('{"fleet":"down"}')),
      ),
    ).resolves.toBe("down");
  });
});

describe("reportAttempt", () => {
  afterEach(() => vi.useRealTimers());

  it.each(["timeout", "cleanup"])(
    "does not confirm a hanging report after %s",
    async (ending) => {
      vi.useFakeTimers();
      const parent = new AbortController();
      let finish!: (response: Response) => void;
      const fetchImpl = vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            finish = resolve;
          }),
      );
      const result = reportAttempt(
        appOrigin,
        "fleet_down",
        fetchImpl,
        parent.signal,
      );
      if (ending === "timeout") await vi.advanceTimersByTimeAsync(10_000);
      else parent.abort();
      await expect(result).resolves.toBe(false);
      const options = fetchImpl.mock.calls[0] as unknown as [
        string,
        RequestInit,
      ];
      expect(options[1].signal?.aborted).toBe(true);
      finish(new Response(null, { status: 200 }));
      await expect(result).resolves.toBe(false);
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it("reports successful and unsuccessful responses", async () => {
    await expect(
      reportAttempt(
        appOrigin,
        "fleet_down",
        vi.fn().mockResolvedValue(new Response(null, { status: 200 })),
      ),
    ).resolves.toBe(true);
    await expect(
      reportAttempt(
        appOrigin,
        "fleet_down",
        vi.fn().mockResolvedValue(new Response(null, { status: 500 })),
      ),
    ).resolves.toBe(false);
  });

  it("does not reject when the attempt log fails", async () => {
    await expect(
      reportAttempt(
        appOrigin,
        "fleet_down",
        vi.fn().mockRejectedValue(new Error("offline")),
      ),
    ).resolves.toBe(false);
  });

  it("sends the exact attempt body with first-party credentials", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 200 }));
    await reportAttempt(appOrigin, "fleet_down", fetchImpl);
    expect(fetchImpl).toHaveBeenCalledWith(
      `${appOrigin}/api/playground/attempts`,
      {
        method: "POST",
        signal: expect.any(AbortSignal),
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: '{"reason":"fleet_down"}',
      },
    );
  });
});
