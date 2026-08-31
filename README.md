# SpeechRelay playground

A registration-gated browser playground for multi-talker transcription. It captures microphone audio, sends it to the worker WebSocket, and displays per-speaker transcript updates.

## Run

Set these public browser variables in your shell, then run `pnpm dev`:

- `NEXT_PUBLIC_APP_ORIGIN`: dashboard origin that mints the short-lived playground token.
- `NEXT_PUBLIC_WORKER_WS_URL`: worker `/v1/stream` WebSocket address; eventually `wss://api.speechrelay.online/v1/stream`. Leave unset until the Cloudflare tunnel exists.

Both values are intentionally unset by default. The page shows a configuration state until both are supplied.

## Not verified

No deployment exists. No connection to a worker, microphone capture, or dashboard token request has been exercised. The dashboard token endpoint does not exist yet. Passing the credential through the WebSocket subprotocol is an unverified browser-API workaround; the worker does not currently accept a credential there and requires a worker-side change.
