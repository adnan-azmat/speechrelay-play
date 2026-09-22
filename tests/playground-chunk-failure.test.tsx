import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The session's chunk is fetched when a capture starts (#151); when that
// request fails the page must say so instead of staying on "checking" with
// Start disabled. The hook and module mocks are the smallest set this path
// needs, so the throwing session mock cannot affect the other test files'
// call-order harnesses.

const hooks = vi.hoisted(() => ({
  cursor: 0,
  refs: [] as { current: unknown }[],
  values: [] as unknown[],
}));

vi.mock("react", () => ({
  memo: (component: unknown) => component,
  useEffect: () => undefined,
  useRef: (initialValue: unknown) => {
    const index = hooks.cursor++;
    return (hooks.refs[index] ??= { current: initialValue });
  },
  useState: (initialValue: unknown) => {
    const index = hooks.cursor++;
    if (!(index in hooks.values))
      hooks.values[index] =
        typeof initialValue === "function"
          ? (initialValue as () => unknown)()
          : initialValue;
    return [
      hooks.values[index],
      (nextValue: unknown) => {
        hooks.values[index] =
          typeof nextValue === "function"
            ? (nextValue as (current: unknown) => unknown)(hooks.values[index])
            : nextValue;
      },
    ];
  },
}));

vi.mock("@/lib/config", () => ({
  config: {
    appOrigin: "https://dashboard.example.test",
    workerWsUrl: "wss://worker.example.test",
  },
  isConfigured: () => true,
}));

vi.mock("@/lib/fleet", () => ({
  fetchFleetStatus: async () => "ready",
  reportAttempt: async () => false,
}));

// Rejects the dynamic import in beginCapture, as a failed chunk request does.
vi.mock("@/lib/session", () => {
  throw new Error("chunk unavailable");
});

import Playground from "@/app/playground";

type Element = {
  props?: { children?: unknown; onClick?: () => Promise<void> };
};

function findButton(node: unknown, label: string): Element | undefined {
  if (!node || typeof node !== "object") return undefined;
  const element = node as Element;
  if (element.props?.children === label) return element;
  const children = element.props?.children;
  for (const child of Array.isArray(children) ? children : [children]) {
    const match = findButton(child, label);
    if (match) return match;
  }
  return undefined;
}

beforeEach(() => {
  hooks.cursor = 0;
  hooks.refs = [];
  hooks.values = [];
  // The fast tier stays offline: the account check races the dynamic import.
  vi.stubGlobal("fetch", async () => ({
    ok: true,
    status: 200,
    json: async () => ({ signed_in: false }),
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("a capture chunk that will not load", () => {
  it("shows the error state and its retry instead of staying on checking", async () => {
    const start = findButton(Playground(), "Start microphone");
    expect(start?.props?.onClick).toBeTypeOf("function");
    await start?.props?.onClick?.();

    expect(hooks.values[0]).toBe("error");
    expect(hooks.values[1]).toBe("We could not start a session. Please retry.");
  });
});

it("bounds a pending import and ignores the module when it finally loads", async () => {
  vi.useFakeTimers();
  vi.resetModules();
  let load!: (module: object) => void;
  const Session = vi.fn();
  vi.doMock(
    "@/lib/session",
    () =>
      new Promise((resolve) => {
        load = resolve;
      }),
  );
  const { default: PendingPlayground } = await import("@/app/playground");
  const microphone = vi.fn();
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: microphone } });
  const start = findButton(PendingPlayground(), "Start microphone");
  const pending = start?.props?.onClick?.();
  await vi.advanceTimersByTimeAsync(10_000);
  await pending;
  expect(hooks.values[0]).toBe("error");
  expect(hooks.values[1]).toBe(
    "We could not finish starting the session. Check your connection and try again.",
  );
  expect(vi.getTimerCount()).toBe(0);
  load({ StreamSession: Session });
  await Promise.resolve();
  expect(microphone).not.toHaveBeenCalled();
  expect(Session).not.toHaveBeenCalled();
});
