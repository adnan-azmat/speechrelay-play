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

## What this suite does not cover, and why

Component unmount is **not** a browser gate here. A cross-document navigation
destroys the very context that would observe the old page's socket, so `closed`
reads back `undefined` regardless of what the application did, and React unmount
effects are not guaranteed to run on page unload — the browser, not the
application, closes that socket. Unmount is covered where it is actually
observable, by `tests/playground-lifecycle.test.tsx` ("disposes the session and
isolates handlers during unmount").

Nothing here exercises a real worker, a real token, or real inference. The
WebSocket is a fake installed before the app loads, and every `/api/` route is
intercepted; an uninstrumented API call is recorded and asserted against at the
end of each test. Real OAuth and live inference remain a separate,
owner-authorized smoke — no provider credential enters CI.
