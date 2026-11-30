# Task 1b probe: capture what Telnyx sends us

Context: `edge/` is a Telnyx Edge Compute function (`edge/src/index.ts`, router; `edge/src/counter.ts`, Stateful Actor;
KV bound as `env.KV`). Our `console.log` lines are not visible in `telnyx-edge logs`, so we cannot see what Telnyx sends
to `/spike/dv` and `/mcp`. Add a small capture so we can read the last requests over HTTP.

Change only `edge/src/index.ts` (and a new `edge/src/capture.ts` if you want it separate). Keep every existing route and
behaviour unchanged.

1. A capture helper `capture(env, kind: "dv" | "mcp", req: Request, body: unknown): Promise<void>` that writes one JSON
   record to KV key `dbg-<kind>-<epoch ms>-<4 random chars>` with `expirationTtl: 3600`. The record holds: `ts` (ISO),
   `kind`, `path`, `method`, all request headers except `authorization` and `cookie` (for those store only
   `"<redacted len=N>"`), and the parsed body (or the raw text, cut to 8000 chars, when it is not JSON).
   Also keep a small index: KV key `dbg-index` holding a JSON array of the last 30 record keys, newest first.
   Capture must never break the request: wrap it in try/catch and ignore failures.
2. Call `capture` for every `POST /spike/dv` and every `POST /mcp` request (single and batch bodies). Do not await it
   before building the response if the runtime gives `ctx.waitUntil`; check the `fetch(req, env, ctx)` signature in
   `@telnyx/edge-runtime` typings under `edge/node_modules/@telnyx/edge-runtime` first. If there is no `waitUntil`,
   await it (this is a debug probe; latency is acceptable).
3. `GET /spike/debug?n=10&kind=dv|mcp` returns `{ records: [...] }`: the newest n records from `dbg-index` (default 10,
   max 30), optionally filtered by kind. Require header `x-debug-token` equal to `env.DEBUG_TOKEN` if that binding
   exists; if `DEBUG_TOKEN` is not configured, allow the request (records only ever hold demo data).
4. Change the `/spike/dv` response to also return the variables `probe_turn_ts` (ISO time of this request) and
   `probe_channel` (the request's `data.payload.telnyx_conversation_channel`, or `"unknown"`), as strings, inside
   `dynamic_variables`, keeping the existing `spike_var` and `is_registered`.
5. Run `npx tsc --noEmit` in `edge/` and fix any type error. Do not run `telnyx-edge ship`; I ship it.

Keep it short and plain. No new dependencies.

## Follow-up: capture our responses too
Extend `capture` in `edge/src/capture.ts` with an optional fifth argument `response?: { status: number; body: string }`.
Store it in the record as `response: { status, body }` where `body` is parsed JSON when possible, else the text cut to
8000 chars. In `edge/src/index.ts`, for `POST /spike/dv` and `POST /mcp`: build the Response first, then read
`res.clone().text()` and call `capture` once with both the request body and the response, then return the response.
Also record `duration_ms` (time from request arrival to response ready, before the capture writes). Keep everything else
unchanged and run `npx tsc --noEmit` in `edge/`.
