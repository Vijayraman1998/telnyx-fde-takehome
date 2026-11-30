You are working in the `edge/` folder of this repo: a Telnyx Edge Compute umbrella project (telnyx.toml, TypeScript,
`@telnyx/edge-runtime`, bundled with esbuild by `telnyx-edge ship`). This is a throwaway platform spike: small, readable
code, no frameworks. Do not touch files outside `edge/`. Do not run `telnyx-edge ship`; I will.

Make these changes:

1. `telnyx.toml`: add a KV binding named `KV` for namespace id `8e5c7c7b-154f-463c-afc0-fa914da7e7ca`, using the
   `[storage.kv.KV]` block with an `id` field. Keep the existing `[[actors]]` block and `[edge_compute]` section.

2. `src/counter.ts`: keep `increment` and `value`; add `async ping(): Promise<string>` returning `"pong"`.

3. `src/index.ts`: replace the fetch handler with a small router (plain `URL` + `switch`, no libraries):
   - `GET /health` -> `200` JSON `{ "ok": true }`.
   - `GET /spike/actor` -> calls `env.COUNTER.idFromName("demo").ping()` and returns `{ "actor": <result> }`.
   - `GET /spike/kv` -> `env.KV.put("spike-test", <ISO timestamp>, { expirationTtl: 120 })`, then `env.KV.get("spike-test")`,
     returns `{ "wrote": ..., "read": ... }`. If the KvNamespace API differs, follow the types in `@telnyx/edge-runtime`.
   - `POST /spike/dv` -> reads the JSON body, logs it, and returns
     `{ "dynamic_variables": { "spike_var": "hello from edge", "is_registered": "true" } }`.
   - `POST /mcp` -> a minimal MCP server over Streamable HTTP in stateless JSON mode (no SSE, no sessions), hand-written
     JSON-RPC 2.0 (do not add the MCP SDK for this spike). Handle:
     - `initialize` -> `protocolVersion` echoed from the request (default `"2025-06-18"`), `capabilities: { tools: {} }`,
       `serverInfo: { name: "vguard-spike", version: "0.0.1" }`.
     - `notifications/initialized` (and any request without an `id`) -> HTTP `202` with an empty body.
     - `tools/list` -> two tools: `echo` (input `{ text: string }`, required) and `fail` (no inputs).
     - `tools/call` `echo` -> `content: [{ type: "text", text: JSON.stringify({ result: "ok", echoed: text,
       say: "You said " + text + "." }) }]`.
     - `tools/call` `fail` -> `isError: true`, `content: [{ type: "text", text: JSON.stringify({ result: "error",
       say: "I couldn't reach our service system just now." }) }]`.
     - unknown method -> JSON-RPC error `-32601`.
     Support a batch (JSON array) body as well as a single object.
   - anything else -> `404`.

4. Logging: every request writes exactly one `console.log(JSON.stringify({...}))` line with `ts`, `route`, `method`,
   `status`, `latency_ms`. For `/mcp`, also log the JSON-RPC `method`, the tool name, the full `params._meta` object, and
   `auth_present` (boolean) + `auth_len` (length of the Authorization header value) — never the header value itself.
   For `/spike/dv`, log the top-level body keys and the `data.payload` object if present.

5. Run `npx tsc --noEmit` in `edge/` and fix any type errors. If `telnyx-edge types` is useful for the Env typing, you may
   create `telnyx-env.d.ts` yourself matching what that command would produce (KV typed as `KvNamespace` from
   `@telnyx/edge-runtime`, COUNTER as the actor binding).

When done, print a short summary of the files you changed.
