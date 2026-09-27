# Browser-gate falsification

Both mutations were performed on `src/app/playground.tsx` and the suite run,
2026-09-06, with `pnpm typecheck` clean each time so the mutation really
compiled. A run that fails to compile proves nothing.

- **Removing audio transmission** fails `audio.spec.ts` — `sends 320 ms PCM
audio only after session acceptance` — because it waits for a binary 10,240
  byte PCM frame on the application's socket. Measured: 1 failed, 9 passed.
- **Removing final transcript rendering** fails `session.spec.ts` — `keeps the
final transcript visible after session completion` — and `results.spec.ts` —
  `downloads the completed transcript as plain text`. Measured: 3 failed,
  7 passed.
- **Removing the bounded pending-audio drop** in `sendAudio` fails
  `backpressure.spec.ts` — `holds audio back under sustained backpressure and
says so at the end` — because completion must report a positive dropped
  duration. Measured 2026-09-07: 1 failed, 12 passed.
- **Removing `dispose()` from `reset`** in `src/app/playground.tsx` fails
  `reconnect.spec.ts` — `starts a clean second session and ignores the old
socket` — because the old socket must read `closed` with its handlers detached.
  Measured 2026-09-07: 1 failed, 12 passed.
- **Removing the account check before the microphone** in `beginCapture` fails
  `account.spec.ts` — `a visitor who signed out after the page loaded is
stopped before the microphone` — because the sign-in state never appears.
  Measured 2026-09-17: 1 failed, 2 passed. The account route itself is stubbed
  here; its real behaviour is tested in `speechrelay-control`.

- **Removing the bound on `finishing`** in `stop` fails
  `finishing.spec.ts` — `ends the session when the final transcript never
arrives` — because the page stays on "Finishing the session" once the clock is
  fast-forwarded past the bound. The same mutation fails
  `tests/playground-terminal-state.test.tsx`; measured 2026-09-18: 1 failed,
  4 passed there.
- **Never marking a transcript as exported** fails
  `tests/playground-lifecycle.test.tsx` — `goes away once the transcript has
been copied` — because the leave guard stays registered after a copy. Measured
  2026-09-18: 1 failed, 2 passed. `leave-prompt.spec.ts` observes the
  browser's own prompt in headless Chromium: after a user gesture, Playwright
  reports it as a `beforeunload` dialog. Measured 2026-09-23: forcing the guard
  off fails the reload/header-link test (1 failed, 2 passed); ignoring the
  export fails the download test (1 failed, 2 passed).

Both mutations were typechecked clean before running, so each one really
compiled. Note what the second gate does and does not prove: because `reset()`
disposes the old session, the old socket's handlers are already detached by the
time a late message is driven at it, so removing **only** the generation guard
while leaving disposal in place would not fail this test. Disposal and the
generation counter are two layers over the same hazard, and this gate holds the
outer one. The generation counter itself is covered by
`tests/playground-lifecycle.test.tsx`.

## What this suite does not cover, and why

Component unmount is **not** a browser gate here. A cross-document navigation
destroys the very context that would observe the old page's socket, so `closed`
reads back `undefined` regardless of what the application did, and React unmount
effects are not guaranteed to run on page unload — the browser, not the
application, closes that socket. Unmount is covered where it is actually
observable, by `tests/playground-lifecycle.test.tsx` ("disposes the session and
isolates handlers during unmount").

- **Leaving the turn-to-turn margin on lanes** (no `.lanes .turn + .turn`
  reset) fails `overlap.spec.ts` — `shows overlapping speakers side by side on
a wide screen` — because the second lane sits 8 px below the first. Found, not
  staged: measured 2026-09-27 while writing the spec, 1 failed, 1 passed. The
  replayed events are a real HEAT4 session (#252).

Nothing here exercises a real worker, a real token, or real inference. The
WebSocket is a fake installed before the app loads, and every `/api/` route is
intercepted; an uninstrumented API call is recorded and asserted against at the
end of each test. Real OAuth and live inference remain a separate,
owner-authorized smoke — no provider credential enters CI.
