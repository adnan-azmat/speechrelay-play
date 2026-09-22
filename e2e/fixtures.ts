import { expect, type Locator, type Page } from "@playwright/test";

type TokenResponse = { status?: number; body?: object };
export const SIGNED_IN = { signed_in: true, name: "Ada", provider: "github" };
export const SIGNED_OUT = { signed_in: false };
const workerOrigin = "wss://worker.example.test";

declare global {
  interface Window {
    __playwrightSockets: Array<{
      url: string;
      closed: boolean;
      sent: Array<{ binary: boolean; byteLength?: number; value?: string }>;
      onmessage: unknown;
    }>;
    __driveSocket: (event: object) => void;
    __driveSocketAt: (index: number, event: object) => void;
    __setBufferedAmount: (index: number, value: number) => void;
    __closeSocketAt: (index: number, code: number) => void;
    __playwrightTracks: MediaStreamTrack[];
    __getUserMediaCalls: number;
    __leaveGuardRegistered: boolean;
  }
}

/**
 * Records whether a `beforeunload` listener is registered. The browser's leave
 * prompt itself cannot be observed in a headless run, so the guard's presence
 * is what the test can check (#187).
 */
export async function trackLeaveGuard(page: Page) {
  await page.addInitScript(() => {
    window.__leaveGuardRegistered = false;
    const add = window.addEventListener.bind(window);
    const remove = window.removeEventListener.bind(window);
    window.addEventListener = ((type: string, ...rest: unknown[]) => {
      if (type === "beforeunload") window.__leaveGuardRegistered = true;
      return (add as (...args: unknown[]) => void)(type, ...rest);
    }) as typeof window.addEventListener;
    window.removeEventListener = ((type: string, ...rest: unknown[]) => {
      if (type === "beforeunload") window.__leaveGuardRegistered = false;
      return (remove as (...args: unknown[]) => void)(type, ...rest);
    }) as typeof window.removeEventListener;
  });
}

export async function installFakeSocket(page: Page) {
  await page.addInitScript(() => {
    const NativeWebSocket = window.WebSocket;
    const workerOrigin = "wss://worker.example.test";
    class FakeWebSocket {
      static readonly CONNECTING = 0;
      static readonly OPEN = 1;
      static readonly CLOSING = 2;
      static readonly CLOSED = 3;
      binaryType = "blob";
      bufferedAmount = 0;
      readyState = FakeWebSocket.CONNECTING;
      onopen: (() => void) | null = null;
      onclose: ((event: CloseEvent) => void) | null = null;
      onerror: (() => void) | null = null;
      onmessage: ((event: MessageEvent<string>) => void) | null = null;
      readonly url: string;
      readonly sent: Array<{
        binary: boolean;
        byteLength?: number;
        value?: string;
      }> = [];
      closed = false;

      constructor(url: string | URL, protocols?: string | string[]) {
        const socketUrl = String(url);
        if (!socketUrl.startsWith(workerOrigin))
          return protocols === undefined
            ? (new NativeWebSocket(url) as unknown as FakeWebSocket)
            : (new NativeWebSocket(url, protocols) as unknown as FakeWebSocket);
        this.url = socketUrl;
        window.__playwrightSockets.push(this);
        queueMicrotask(() => {
          this.readyState = FakeWebSocket.OPEN;
          this.onopen?.();
        });
      }

      send(value: string | ArrayBuffer) {
        if (typeof value === "string") this.sent.push({ binary: false, value });
        else this.sent.push({ binary: true, byteLength: value.byteLength });
      }

      close() {
        this.closed = true;
        this.readyState = FakeWebSocket.CLOSED;
        this.onclose?.(new CloseEvent("close"));
      }
    }

    window.__playwrightSockets = [];
    window.__playwrightTracks = [];
    window.__getUserMediaCalls = 0;
    window.__driveSocket = (event) => {
      const socket = window.__playwrightSockets.find((candidate) =>
        candidate.url.startsWith(workerOrigin),
      ) as FakeWebSocket | undefined;
      socket?.onmessage?.(
        new MessageEvent("message", { data: JSON.stringify(event) }),
      );
    };
    window.__driveSocketAt = (index, event) => {
      const socket = window.__playwrightSockets[index] as
        | FakeWebSocket
        | undefined;
      socket?.onmessage?.(
        new MessageEvent("message", { data: JSON.stringify(event) }),
      );
    };
    window.__setBufferedAmount = (index, value) => {
      const socket = window.__playwrightSockets[index] as
        | FakeWebSocket
        | undefined;
      if (socket) socket.bufferedAmount = value;
    };
    window.__closeSocketAt = (index, code) => {
      const socket = window.__playwrightSockets[index] as
        | FakeWebSocket
        | undefined;
      if (!socket) return;
      socket.readyState = FakeWebSocket.CLOSED;
      socket.closed = true;
      socket.onclose?.(new CloseEvent("close", { code }));
    };
    window.WebSocket = FakeWebSocket as unknown as typeof WebSocket;

    const getUserMedia = navigator.mediaDevices.getUserMedia.bind(
      navigator.mediaDevices,
    );
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      window.__getUserMediaCalls += 1;
      const stream = await getUserMedia(constraints);
      window.__playwrightTracks.push(...stream.getTracks());
      return stream;
    };
  });
}

export async function failMicrophone(page: Page, name = "NotAllowedError") {
  await page.addInitScript((errorName) => {
    navigator.mediaDevices.getUserMedia = async () => {
      throw new DOMException("Microphone failed", errorName);
    };
  }, name);
}

/** A granted microphone that delivers digital silence, as a muted input does. */
export async function silentMicrophone(page: Page) {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const context = new AudioContext();
      const gain = context.createGain();
      gain.gain.value = 0;
      const destination = context.createMediaStreamDestination();
      const oscillator = context.createOscillator();
      oscillator.connect(gain).connect(destination);
      oscillator.start();
      return destination.stream;
    };
  });
}

/**
 * `accounts` are the successive answers of the account check; the last one
 * repeats, so a single entry answers every call.
 */
export async function stubApi(
  page: Page,
  token: TokenResponse = {},
  accounts: object[] = [SIGNED_IN],
) {
  const unexpectedApiRequests: string[] = [];
  await page.route("**/api/**", (route) => {
    unexpectedApiRequests.push(route.request().url());
    return route.abort();
  });
  await page.route("**/api/playground/status", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: '{"fleet":"up"}',
    }),
  );
  let accountCalls = 0;
  await page.route("**/api/playground/account", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(
        accounts[Math.min(accountCalls++, accounts.length - 1)],
      ),
    }),
  );
  await page.route("**/api/playground/attempts", (route) =>
    route.fulfill({ status: 200 }),
  );
  await page.route("**/api/playground/token", (route) =>
    route.fulfill({
      status: token.status ?? 201,
      contentType: "application/json",
      body: JSON.stringify(
        token.body ?? {
          token: "test-only-value",
          expires_at: "2099-01-01T00:00:00.000Z",
        },
      ),
    }),
  );
  return () => expect(unexpectedApiRequests).toEqual([]);
}

export async function openPlayground(page: Page, token?: TokenResponse) {
  await installFakeSocket(page);
  const assertNoUnexpectedApiRequests = await stubApi(page, token);
  await page.context().grantPermissions(["microphone"], {
    origin: "http://127.0.0.1:3100",
  });
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: "Start microphone" }),
  ).toBeVisible();
  return assertNoUnexpectedApiRequests;
}

export async function appSocket(page: Page) {
  return page.evaluate(
    (origin) =>
      window.__playwrightSockets.find((socket) =>
        socket.url.startsWith(origin),
      ),
    workerOrigin,
  );
}

export async function appSockets(page: Page) {
  return page.evaluate(() => window.__playwrightSockets);
}

export async function startSession(page: Page) {
  await page.getByRole("button", { name: "Start microphone" }).click();
  await expect.poll(() => appSocket(page)).toBeTruthy();
}

export async function acceptSession(page: Page) {
  await page.evaluate(() => window.__driveSocket({ type: "session.accepted" }));
}

export async function seedTranscript(page: Page) {
  await startSession(page);
  await acceptSession(page);
  await page.evaluate(() =>
    window.__driveSocket({
      type: "transcript.final",
      speaker: "speaker_0",
      text: "alpha transcript words",
    }),
  );
  await expect(page.getByText("alpha transcript words")).toBeVisible();
}

/** Check both reading order and vertical layout, without scrolling the page. */
export async function expectInOrder(...items: Locator[]) {
  for (const item of items) await expect(item).toBeVisible();
  for (let index = 1; index < items.length; index++) {
    const before = items[index - 1]!;
    const after = items[index]!;
    const next = await after.elementHandle();
    expect(
      await before.evaluate(
        (element, next) =>
          !!(
            element.compareDocumentPosition(next!) &
            Node.DOCUMENT_POSITION_FOLLOWING
          ),
        next,
      ),
    ).toBe(true);
    const firstBox = (await before.boundingBox())!;
    const nextBox = (await after.boundingBox())!;
    expect(firstBox.y + firstBox.height).toBeLessThanOrEqual(nextBox.y + 1);
  }
}
