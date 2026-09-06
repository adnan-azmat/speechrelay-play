import { expect, test } from "@playwright/test";
import {
  acceptSession,
  appSocket,
  openPlayground,
  startSession,
} from "./fixtures";

test("sends 320 ms PCM audio only after session acceptance", async ({
  page,
}) => {
  const assertNoUnexpectedApiRequests = await openPlayground(page);
  await startSession(page);
  await expect
    .poll(async () =>
      (await appSocket(page))?.sent.some((frame) => frame.binary),
    )
    .toBe(false);

  await acceptSession(page);
  await expect
    .poll(async () =>
      (await appSocket(page))?.sent.filter((frame) => frame.binary),
    )
    .toContainEqual({ binary: true, byteLength: 10240 });
  assertNoUnexpectedApiRequests();
});
