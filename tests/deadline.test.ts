import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { REQUEST_TIMEOUT_MS, withDeadline } from "@/lib/deadline";
import { fetchAccount } from "@/lib/account";
import { fetchFleetStatus } from "@/lib/fleet";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const pending = () => new Promise<never>(() => {});

describe("request deadlines", () => {
  it("rejects an ignored abort on timeout and removes timers and parent listeners", async () => {
    const parent = new AbortController();
    const remove = vi.spyOn(parent.signal, "removeEventListener");
    let signal: AbortSignal | undefined;
    const result = withDeadline(
      (next) => {
        signal = next;
        return pending();
      },
      10,
      parent.signal,
    );
    const assertion = expect(result).rejects.toMatchObject({
      name: "TimeoutError",
    });
    await vi.advanceTimersByTimeAsync(10);
    await assertion;
    expect(signal?.aborted).toBe(true);
    expect(remove).toHaveBeenCalledWith("abort", expect.any(Function));
    expect(vi.getTimerCount()).toBe(0);
  });

  it("distinguishes cancellation and never starts an already cancelled operation", async () => {
    const parent = new AbortController();
    const result = withDeadline(pending, 10, parent.signal);
    const assertion = expect(result).rejects.toMatchObject({
      name: "AbortError",
    });
    parent.abort();
    await assertion;
    const operation = vi.fn(pending);
    await expect(
      withDeadline(operation, 10, parent.signal),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(operation).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("cleans up successful and failed operations", async () => {
    let signal: AbortSignal | undefined;
    await expect(
      withDeadline(async (next) => {
        signal = next;
        return 42;
      }, 10),
    ).resolves.toBe(42);
    expect(signal?.aborted).toBe(true);
    await expect(
      withDeadline(async () => {
        throw new Error("failure");
      }, 10),
    ).rejects.toThrow("failure");
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(["request", "body"])(
    "keeps account and fleet unknown when the %s hangs",
    async (stage) => {
      const fetchImpl = vi.fn(
        stage === "request"
          ? pending
          : async () => ({ ok: true, json: pending }),
      ) as unknown as typeof fetch;
      const account = fetchAccount("https://app.example.test", fetchImpl);
      const fleet = fetchFleetStatus("https://app.example.test", fetchImpl);
      await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);
      await expect(account).resolves.toEqual({ status: "unknown" });
      await expect(fleet).resolves.toBe("unknown");
      expect(vi.getTimerCount()).toBe(0);
    },
  );
});
