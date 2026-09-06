# CLAUDE.md — working agreement for agents in `speechrelay-play`

## Agent entry points (Phase 1 foundation)

`AGENTS.md` is the stable entry point for agents in this repo: role,
toolchain, checks, and the working model (orchestrator vs lanes, routing,
session start/end). Read it first; this file keeps the repo-specific working
agreement and references rather than duplicates it.

Strict facts are declared in `.speechrelay/manifest.json` and verified by the
read-only doctor `scripts/session-doctor.mjs` — anything it cannot verify is
reported as unknown or stale, never success. `scripts/check-text-hygiene.mjs`
gates changed files for a missing final newline and never reformats anything.
Check evidence per SHA lives in `.speechrelay/state/evidence/`; session
handoff lives in `.speechrelay/state/`. Both are gitignored from within
`.speechrelay/state/` itself.

## What this is

The **live playground** for SpeechRelay (issue
[#33](https://github.com/adnan-azmat/speechrelay/issues/33), SR-042): browser
mic capture → WebSocket → live per-speaker transcript. It exists because a
screenshot cannot show multi-talker transcription. It is the demo that sells the
product.

It is a separate Next.js app on its **own origin**, `play.speechrelay.online`.
It is **registration-gated**: capacity is one session per 4-core worker, so a
concurrent playground user is roughly half a VM.

**Nothing is deployed anywhere yet.** No DNS record for `play` exists, and the
worker fleet is not running. Do not write copy, docs or comments that imply this
is live.

## The security model — the reason this repo is separate

**A real API key must never reach this page.** The dashboard (`speechrelay-control`,
served at `app.speechrelay.online`) holds the Auth.js session in a **host-only**
cookie. A `.speechrelay.online`-scoped cookie is **forbidden** — it would be sent
to every subdomain, `docs` and `status` included.

When a signed-in user opens the playground, `app` mints a **short-lived,
playground-scoped, credit-capped** token, and this app holds only that. An XSS
here therefore yields a token that expires in minutes and cannot be replayed
against the full API surface — not the dashboard session, and not a durable API
key.

Rules that follow, and that a review will check:

- **Never persist the token.** Not `localStorage`, not `sessionStorage`, not a
  cookie, not a URL, not a query parameter. It lives in memory for the life of
  the tab and nowhere else.
- **Never log the token**, and never include it in an error message, a analytics
  payload, or a thrown `Error` string.
- The token is fetched from `app` at session start and used for exactly one
  WebSocket connection.
- No third-party scripts, fonts, analytics or beacons. Zero external network
  calls beyond `app` and the worker.

## The content rule — this repo's version

Owner decision: **no unmeasured number is ever published.** Every SpeechRelay
front-end repo enforces that with an executable test, and `tests/content-policy.test.tsx`
is this one's. Do not weaken it to make copy pass — fix the copy.

This repo has a twist the others do not. Issue #33 requires the playground to
**convey the delay honestly rather than hiding it**: partials trail the speaker
by roughly a couple of seconds, inherent to streaming diarization plus the
`att_context [70, 13]` lookahead, and a demo that hides that is dishonest.

The resolution, and it is not negotiable:

- **Static copy carries no hardcoded seconds figure.** The frequently quoted
  "~2.4 s" is an SLO _reference_ from a documented Xeon operating point, not a
  measurement of this playground. The nearest real measurement is 2.06 s p99
  partial lag — one MT session, one 4-core worker, 120 s of two-speaker audio,
  `sr-mt-01` centralindia (`docs/AZURE_VALIDATION.md` §15 in `dicon_serve`) — and
  that measured neither a browser client nor this page's network path.
- **The delay is shown as a LIVE figure the page measures itself**, from the
  session actually running, derived from `audio_end_s` on `transcript.partial`
  against the client's own audio clock. Label it as what it is: observed in this
  session, in this browser.
- Static copy may describe the delay **qualitatively** ("words settle a moment
  behind the speaker"), never numerically.

## Stack

TypeScript + pnpm + Next.js (App Router), ESLint + Prettier, Vitest, `.nvmrc`,
strict TS, **every dependency pinned exactly** — no `^`, no `~`. Versions match
the other SpeechRelay front-ends deliberately.

```bash
export PATH="$HOME/.local/bin:$PATH"
pnpm install --frozen-lockfile
pnpm format:check && pnpm lint && pnpm typecheck && pnpm test && pnpm build
```

CI runs exactly that on every push. It must be green on every commit.

The local build goes through Next's **WASM SWC fallback** (this login node's
glibc is older than 2.29). That is environmental. **Never quote a local build as
proof of the CI path.**

## Testing

`vitest`, `environment: "node"`. Keep the transcript-merge logic in a **pure
module** with no DOM and no React so it can be tested directly — that logic is
the part with real failure modes, and it is worth more coverage than the markup.

The tier must stay fast and deterministic: no sleeps, no network, no real
`getUserMedia`.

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
- `drain.notice` then close code **1001 `server draining`** means the fleet is
  rolling — say so, distinctly from a network drop (1006).

Sortformer has exactly **4 speaker slots**. Never render, imply or offer a fifth.

## Repo rules

- Issues are **disabled** here. The one ticket queue is
  <https://github.com/adnan-azmat/speechrelay/issues>.
- **Commit at meaningful boundaries.** A finished ticket, a reviewed lane, a
  defect fixed with its regression test — anything coherent enough to describe in
  one line and worth finding again in the history. Run the verification first and
  quote its real numbers in the message. Never commit broken or half-finished
  work, and never batch unrelated changes into one commit.
- **Delegated lanes never commit.** A lane hands back a working tree; the
  orchestrator reviews it, re-runs the verification itself, and commits. Only one
  agent commits at a time.
- Never `git add -A` — a live Cloudflare token sits in an untracked `.env`
  elsewhere in this tree.
- Smallest complete change that meets the stated criteria. No drive-by refactors.
- Never invent completed work in a doc. If something was not measured, say so.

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
