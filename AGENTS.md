# AGENTS.md — speechrelay-play

The working agreement for every agent (Claude Code, Codex CLI, opencode) in this
repository. `CLAUDE.md` only points here; do not put rules there.

## Role

Live playground for SpeechRelay: browser mic capture over a WebSocket into a live per-speaker transcript, on its own origin `play.speechrelay.online`, registration-gated. Never holds a real API key — only a short-lived, playground-scoped, credit-capped token.

## What this is

The **live playground** for SpeechRelay (issue
[#33](https://github.com/adnan-azmat/speechrelay/issues/33), SR-042): browser
mic capture → WebSocket → live per-speaker transcript. It exists because a
screenshot cannot show multi-talker transcription. It is the demo that sells the
product.

It is a separate Next.js app on its **own origin**, `play.speechrelay.online`,
deployed by Vercel (project `speechrelay-play`), which auto-deploys on push to
`main`. It is **registration-gated**: the HEAT4 worker serves one session per
16-core worker VM (DECISIONS 2026-09-27), and the owner starts and stops the
fleet by hand, so it is usually at capacity 0. Do not write copy, docs or
comments that imply the service is always available.

## Tracking — one queue only

All work status lives in the central issue queue,
<https://github.com/adnan-azmat/speechrelay/issues>, which belongs to the core
repository. This repository's issues carry the `repo:speechrelay-play` label:
`gh issue list -R adnan-azmat/speechrelay --label repo:speechrelay-play`.

This sibling repository has **no issue tracker of its own**. Do not create
issues, issue forms, backlogs or trackers here; file and amend everything
centrally.

## Toolchain

- Node `24.3.0` (pinned by `.nvmrc`), package manager `pnpm@10.15.0`
  (pinned by `packageManager` in `package.json`), exact versions declared in
  `.speechrelay/manifest.json`.
- Next.js 16 App Router, React 19.1.1, TypeScript 5.9 (strict), Vitest 4.1,
  Playwright 1.61.1, ESLint 9, Prettier 3.6. **Every dependency pinned
  exactly** — no `^`, no `~`. Versions match the other SpeechRelay front ends
  deliberately.
- The fast tier is deterministic and offline: no network, no real servers, no
  skips. A missing prerequisite is a failure, not a skip.

## Checks

| command             | proves                                                                                             |
| ------------------- | -------------------------------------------------------------------------------------------------- |
| `pnpm format:check` | Prettier formatting, Markdown included (gate only, never rewrite)                                  |
| `pnpm lint`         | ESLint over `src`, `tests`, config                                                                 |
| `pnpm typecheck`    | `tsc --noEmit`                                                                                     |
| `pnpm test`         | Vitest fast tier                                                                                   |
| `pnpm build`        | production build                                                                                   |
| `pnpm test:e2e`     | Playwright browser journeys in Chromium (a separate CI job)                                        |
| `pnpm doctor`       | read-only readiness report (`scripts/session-doctor.mjs`)                                          |
| `pnpm text-hygiene` | changed-file gate for a missing final newline; never rewrites                                      |
| `pnpm check-bundle` | first-load JavaScript per prerendered route against the committed budget; needs `pnpm build` first |

`pnpm test:e2e` verifies UI and state-machine behaviour against a scripted fake
WebSocket (`e2e/fixtures.ts`), not live worker connectivity: no real worker,
token or inference is contacted, and `contracts/v1/` pins fixtures without
proving a live connection either.

```bash
export PATH="$HOME/.local/bin:$PATH"
pnpm install --frozen-lockfile
pnpm format:check && pnpm lint && pnpm typecheck && pnpm test && pnpm build
```

CI runs exactly that on every push to `main` and every pull request, plus text hygiene on changed files and the
Chromium e2e job; Firefox and WebKit run only on manual dispatch and releases.
It must be green on every push. The Dependency audit runs weekly and when
`package.json` or the lockfile changes.

The local build goes through Next's **WASM SWC fallback** (this login node's
glibc is older than 2.29). That is environmental. **Never quote a local build as
proof of the CI path.**

- The doctor reports anything it cannot verify as **unknown or stale, never
  success**. Run it at session start.
- `node scripts/check-text-hygiene.mjs` excludes vendored, generated and binary
  paths (`--print-excludes` lists them).
- `.speechrelay/manifest.json` is the strict manifest (role, default branch
  `main`, exact toolchain, check commands, central queue URL, env-var names
  only). The doctor validates it against the repository; drift fails the doctor.
- Check evidence is recorded per SHA in `.speechrelay/state/evidence/<sha>.json`
  (schema 1: `sha`, `checks`), gitignored from inside `.speechrelay/state/`. The
  doctor reports only evidence that matches the checked-out SHA; anything else
  is stale. The opt-in producer is `node scripts/session-doctor.mjs
--write-evidence`; it refuses a dirty tree and writes per-checkout local
  evidence only. The core repository uses a different layout on purpose; the
  mapping is in `docs/DELEGATION.md` in the workspace repository.

## Testing

`vitest`, `environment: "node"`. Keep the transcript-merge logic in a **pure
module** (`src/lib/transcript.ts`) with no DOM and no React so it can be tested
directly — that logic is the part with real failure modes, and it is worth more
coverage than the markup.

The fast tier must stay fast and deterministic: no sleeps, no network, no real
`getUserMedia`. `e2e/README.md` records what each browser gate was proved
against and what the suite does not cover.

## The security model — the reason this repository is separate

**A real API key must never reach this page.** The dashboard
(`speechrelay-control`, served at `app.speechrelay.online`) holds the Auth.js
session in a **host-only** cookie. A `.speechrelay.online`-scoped cookie is
**forbidden** — it would be sent to every subdomain, `docs` and `status`
included.

When a signed-in user opens the playground, `app` mints a **short-lived,
playground-scoped, credit-capped** token, and this app holds only that. An XSS
here therefore yields a token that expires in minutes and cannot be replayed
against the full API surface — not the dashboard session, and not a durable API
key.

Rules that follow, and that a review will check:

- **Never persist the token.** Not `localStorage`, not `sessionStorage`, not a
  cookie, not a URL, not a query parameter. It lives in memory for the life of
  the tab and nowhere else.
- **Never log the token**, and never include it in an error message, an
  analytics payload, or a thrown `Error` string.
- The token is fetched from `app` at session start and used for exactly one
  WebSocket connection.
- No third-party scripts, fonts, analytics or beacons. Zero external network
  calls beyond `app` and the worker. The one exception is cookieless page-view
  counting from Vercel Web Analytics on this origin (owner, 2026-10-04, #313):
  the vendored `src/design/site-analytics.tsx` loads
  `/_vercel/insights/script.js`, sends page views only, and drops query strings
  and fragments. Never add a custom event, an analytics package, or anything
  that puts session data in a URL; `tests/content-policy.test.tsx` fails if
  another module adds a script.

## The content rule — this repository's version

Owner decision: **no unmeasured number is ever published.** Every SpeechRelay
front-end repository enforces that with an executable test, and
`tests/content-policy.test.tsx` is this one's. Do not weaken it to make copy
pass — fix the copy.

This repository has a twist the others do not. Issue #33 requires the playground
to **convey the delay honestly rather than hiding it**: partials trail the
speaker by roughly a couple of seconds, inherent to streaming diarization plus
the `att_context [70, 13]` lookahead, and a demo that hides that is dishonest.

The resolution, and it is not negotiable:

- **Static copy carries no hardcoded seconds figure.** The frequently quoted
  "~2.4 s" is an SLO _reference_ from a documented Xeon operating point, not a
  measurement of this playground. The nearest real measurement is 2.06 s p99
  partial lag — one MT session, one 4-core worker, 120 s of two-speaker audio,
  `sr-mt-01` centralindia (`docs/AZURE_VALIDATION.md` §15 in `dicon_serve`) —
  and that measured neither a browser client nor this page's network path.
- **The delay is shown as a LIVE figure the page measures itself**, from the
  session actually running, derived from `audio_end_s` on `transcript.partial`
  against the client's own audio clock. Label it as what it is: observed in this
  session, in this browser.
- Static copy may describe the delay **qualitatively** ("words settle a moment
  behind the speaker"), never numerically.

## The protocol — get this right, it is easy to get subtly wrong

The worker's contract is `docs/API.md` in `dicon_serve`. The parts this app
depends on:

- Connect to `/v1/stream`, subprotocol `dicon.v1`. First message is
  `session.create`. Wait for `session.accepted`, then `stream.start`.
- Audio is **binary little-endian signed 16-bit mono PCM at 16 kHz**. Browsers
  do not give you that natively — resample from the `AudioContext` rate.
- `transcript.partial` is an **append-only delta, not the transcript so far**.
  Hold `stable_prefix_words` committed words, append `appended`, and replace
  `open_word` with the new one (`""` means none).
- **If your committed word count does not equal `stable_prefix_words`, you
  missed a partial** under backpressure. Render a gap and wait for
  `transcript.final`, which always carries that speaker's complete text and is
  never dropped. Do not try to reconstruct it yourself.
- Final text never revises. There is exactly one terminal event.
- A `401` on the upgrade is an auth failure. So is a `403` from an older build.
- `drain.notice` means the worker is draining: the page warns at once. The
  worker then sends `session.completed` with `reason: "cancelled"` and closes
  **1001 `server draining`** (#247). Any `reason` other than `end_of_stream` is
  an early end, never "Session complete". Say so distinctly from a network drop
  (1006), and keep "fleet" out of visitor copy.

N3 can emit **eight speaker slot labels**, including in a two-speaker session,
and the HEAT4 worker sends words it cannot attribute under `unknown`. Keep all
eight and `unknown` in rendering and exports; `unknown` is shown as "Unknown
speaker", never as another numbered speaker. The playground requests eight
speakers by default (`NEXT_PUBLIC_PLAYGROUND_MAX_SPEAKERS`, 1–8); its
configured limit does not change public capacity claims. At eight, the consent
sentence before Start is owner-approved wording (DECISIONS 2026-09-27).

`contracts/v1/` is a pinned copy of the core repository's contract fixture,
checked by `tests/contracts.test.ts` with no sibling checkout. Update it only by
copying the supplier's files and checking with `cmp`; never regenerate or
reformat it here (`.prettierignore` excludes it on purpose).

**Shared front-end files are vendored from `speechrelay-www`; never edit them
here.** `src/design/`, `scripts/session-doctor.mjs`,
`scripts/check-text-hygiene.mjs`, `scripts/vendor-pin.mjs` and
`scripts/csp-hashes.mjs` (the build adapter that enforces the strict script CSP
from `csp-policy.mjs` per page, #228) are copies pinned to a supplier commit in `src/design/manifest.json` and `scripts/vendored.json`.
Change them in `speechrelay-www`, commit there, then update the copies here. The
offline test only proves the copies match their own pins; comparing with the
supplier needs its checkout:

```bash
node scripts/vendor-pin.mjs check --supplier ../speechrelay-www
node scripts/vendor-pin.mjs update --supplier ../speechrelay-www
```

**Read `src/design/DESIGN_PRINCIPLES.md` before any front-end work here.** It is
the standard every UI or UX change is reviewed against — the hard invariants,
typography, colour, spacing, motion, interface writing and the accessibility
floor — and it is required, not background reading. Like the rest of
`src/design/`, it is changed in `speechrelay-www` and re-pinned here.

## Repo layout

| path                 | what lives there                                                        |
| -------------------- | ----------------------------------------------------------------------- |
| `src/app/`           | the page and `playground.tsx`, the client component that runs sessions  |
| `src/lib/`           | audio conversion, the session, transcript merging, messages, config     |
| `src/design/`        | the shared design system, vendored byte-for-byte across five front ends |
| `contracts/v1/`      | the pinned cross-repository contract fixture                            |
| `tests/`             | Vitest fast tier                                                        |
| `e2e/`               | Playwright browser journeys against a fake WebSocket                    |
| `.github/workflows/` | CI                                                                      |

## How to work here

- **Measure, don't assume.** Never invent completed work in a doc. If something
  was not measured, say so. Never invent a benchmark, a cost, or an issue
  number.
- Smallest complete change that meets the stated criteria. No drive-by
  refactors.
- **Commit at meaningful boundaries.** A finished ticket, a reviewed lane, a
  defect fixed with its regression test — anything coherent enough to describe
  in one line and worth finding again in the history. Run the verification first
  and quote its real numbers in the message. Never commit broken or
  half-finished work, and never batch unrelated changes into one commit.
- **Never `git add -A`** — a live Cloudflare token sits in an untracked `.env`
  elsewhere in this tree. Stage explicit paths.
- Never change a lockfile to add the doctor or hygiene scripts; they are
  dependency-free Node builtins. No cloud mutations, nothing that costs money.

**Session start and end.** Sessions run from the workspace folder and follow
its session cycle: `../AGENTS.md` from a standard checkout, or
<https://github.com/adnan-azmat/speechrelay-workspace/blob/main/AGENTS.md>.
An agent given a single task in this repository without that cycle runs
`pnpm doctor` first, and at the end updates the issue and, when the issue needs
one, the check receipt.

## Delegating to other CLI models

The orchestrator investigates, decides, reviews, verifies and commits; delegated
lanes type in isolated worktrees and never commit. Routing, launch commands and
lane rules for all six repositories live in one file in the workspace repository:
`../docs/DELEGATION.md` from a standard checkout, or
<https://github.com/adnan-azmat/speechrelay-workspace/blob/main/docs/DELEGATION.md>. If
you cannot read it, do not guess model names or flags, and do not launch lanes;
the rules in this file still apply.

## Claude Code

Claude Code also reads `.claude/agents/` (`reviewer`, `security-reviewer`; both
read-only) and `.claude/settings.json` (tool allow and deny lists).

## Writing: plain English, and comments that earn their place

- **Write plain, standard English.** In instructions, comments, commit messages,
  issue updates and customer-facing copy. No ornamental or cryptic phrasing, no
  padding. A reader who was not in the conversation should understand it.
- **Delete comments that restate what the code plainly does.** Keep and require
  comments that explain **why** a non-obvious choice was made — a constraint, a
  measurement, a bug that a naive change would reintroduce. Those are the most
  valuable text in this project and several actively prevent regressions.
- Prefer reuse and small modules over repetition. Do not add a second way to do
  something that already has one.
- **Test what matters** (owner, 2026-09-15). Add tests for real behaviour and
  real failure modes, not for every line. Keep them neither verbose nor too
  narrow, and do not restate what another test or a framework guarantee already
  covers. Code and tests are concise, correct, clean and easy to read, with no
  bloat.

## Traps

**"Try again" returns to idle; it does not start a session.**
It calls `reset()`; a new capture needs a second click on "Start microphone" (#88). Read what a button does before asserting a journey.

**A fake `WebSocket` in Playwright can capture Next's dev-server HMR socket.**
#90's first suite failed 11/11 on this, found only by running the suite; check which socket a fake intercepted.

**`expect.poll(() => async () => x)` hands the assertion a function.**
It reports `Received: [Function anonymous]`; poll the awaited value.

**An implicit ARIA role has no `role` attribute.**
A `<section aria-labelledby>` is a region, but an xpath for `@role='region'` finds nothing; use Playwright's role engine.

**Chromium's fake capture device beeps in short bursts.**
A backing-off `expect.poll` on the level meter kept sampling between beeps and failed (#164); wait with `page.waitForFunction(..., { polling: "raf" })` and check the bars and their words in the same frame.

**The playground unit tests mock React hooks by call order.**
`tests/playground-*.test.tsx` read state as `hooks.values[0]` (phase) and `[1]` (message), and the lifecycle test runs `hooks.effects[0]`; add new `useState`, `useRef` and `useEffect` calls after the existing ones. The three mocks also stub `memo` as the identity function, so a memoised component still runs during the tests' manual render walk.

**The capture worklet coalesces quanta, so its block must stay shorter than the level meter's tick.**
The meter samples the loudest peak every 100 ms and resets it; an 80 ms block keeps it seeing sound each tick, while a block near the worker's 320 ms frame made it drop to quiet between blocks (#148). Finish asks the worklet to flush and ends the stream only from the acknowledgement, so audio never arrives after `stream.end`; where the unit-test worklet port has no `postMessage`, `stop()` ends the stream directly.

**A transcript turn's words are cached against the turn object.**
`visibleConversation` shares a turn's `words` array between renders, and `Turn` is memoised on it, so the active turn must keep getting a new object (as `withWords` does) or its new words would not render (#142). A lane of overlapping speech (#252) joins its speaker's turns in the stretch and is cached on the last of them, so the same rule keeps a growing lane rendering.

**A CSS module rejects a selector with no local class.**
`[data-speaker="0"] { … }` failed `next build` ("not pure") while typecheck, lint and vitest passed (#165); scope it, as in `.results [data-speaker="0"]`. Only `pnpm build` (and the e2e server it starts) catches this.

**The page-style guard reads the CSS as text, so an issue number in a CSS comment is a hex colour.**
`tests/page-style.test.ts` joins `globals.css` and `page.module.css` and rejects `/#[0-9a-f]{3,8}/i`, so a comment like `(#188)` fails it: `188` is three hex digits. Write the number as a word in CSS comments, or leave it out.

**Visually hidden text is visible if its rule goes missing, and no role query notices.**
Rewriting `page.module.css` by range once deleted `.srOnly` and put "(last word still being transcribed)" on screen (#165); `e2e/transcript.spec.ts` now checks its bounding box. Look at a screenshot after CSS rewrites.

**Playwright is pinned to `@playwright/test@1.61.1`.**
Its chromium revision 1228 is cached on the host; bumping it needs a browser download.

**The lifecycle harness does not render function components.**
`tests/playground-lifecycle.test.tsx` walks the element tree `Playground()` returns, so a button drawn inside `<State>` ("Try again") is not found by its label; call the `State` element's `action` prop (`cardAction` there) instead (#306).

**Chromium's real worklet always acknowledges a flush, and `track.stop()` fires no `ended` event.**
To test a flush that is never acknowledged, drop `{ flush: true }` in `MessagePort.prototype.postMessage` (`e2e/finishing.spec.ts`, #284); to simulate a lost input, stop the fake-device track and dispatch `ended` yourself (`e2e/input-ended.spec.ts`, #306).

**Prepare, Live and Result are views, not separate trees (#314).**
`data-session-view` on the island's root drives the server shell's CSS. The transcript section must keep its position in the tree from Live to Result, so keep it in the same slot with the same element type and switch only what is inside it; a parent or key that changes between views remounts the conversation and loses the reader's scroll position. `e2e/views.spec.ts` fails if it does.

**An issue number in a stylesheet comment trips the token test.**
`tests/page-style.test.ts` forbids hex colours with `/#[0-9a-f]{3,8}/`, so a comment such as `(#231)` fails it. Write "issue 231" in CSS.

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
