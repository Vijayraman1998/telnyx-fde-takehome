# vguard-service

An unofficial V-Guard service-line demo on Telnyx Edge. It uses mock customers, products and tickets; no real customer data is present.

## Layout

| File | Purpose |
| --- | --- |
| `telnyx.toml` | Declares the `DESK` actor binding, mapped to the exported `ServiceDesk` class, and the function identity. |
| `src/index.ts` | HTTP router, structured request logs, debug-capture wiring and actor re-export. |
| `src/mcp.ts` | Stateless JSON-RPC MCP handler and eight service tools. |
| `src/tools/` | Tool schemas, behavior, product matching and IST scheduling. |
| `src/desk.ts` | Actor-owned created tickets, installation capacities and conversation sessions. |
| `src/seed.ts` | Bundled mock callers, products, pincodes and seeded tickets. |
| `src/dv.ts` | Fast dynamic-variable responses built only from bundled data. |
| `src/spoken.ts` | Spoken ticket, rupee, visit and pincode forms. |
| `src/capture.ts` | Redacted request and response capture in KV. |
| `test/` | `node:test` unit and in-process MCP tests. |

## Checks

```sh
npm install
npx tsc --noEmit
```

From the repository root, run the tests with:

```sh
npx tsx --test edge/test/*.test.ts
```

## Routes

In addition to the existing `/health` and `/spike/*` probes, the function exposes `POST /mcp`, `POST /dv` and the demo-only `POST /admin/reset`. The reset route requires `x-admin-token: demo-reset`. Debug captures from `/dv`, `/spike/dv` and `/mcp` are available at `/spike/debug`, optionally filtered by `kind` or `conv`.

Do not run `telnyx-edge ship` as part of local checks.
