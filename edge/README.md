# vguard-service

An unofficial V-Guard service-line demo on Telnyx Edge. It uses mock customers, products and tickets; no real customer data is present.

## Layout

| File | Purpose |
| --- | --- |
| `telnyx.toml` | Declares the `DESK` actor binding, mapped to the exported `ServiceDesk` class, and the function identity. |
| `src/index.ts` | HTTP router, structured request logs, debug-capture wiring and actor re-export. |
| `src/mcp.ts` | JSON-RPC MCP handler exposing the four read-only tools. |
| `src/actions.ts` | Webhook endpoints for `create_complaint`, `register_installation` and `log_call`. |
| `src/run.ts` | Shared guarded tool runner with per-conversation progress reads and writes. |
| `src/steps.ts` | Pure progress reductions and next-step guidance for every tool result. |
| `src/tools/` | Tool schemas, behaviour and product matching. |
| `src/desk.ts` | Actor-owned tickets, call logs and per-conversation progress. |
| `src/seed.ts` | Bundled mock callers, products, pincodes and seeded tickets. |
| `src/dv.ts` | Fast dynamic-variable responses built only from bundled data. |
| `src/spoken.ts` | Spoken ticket, rupee, visit and pincode forms. |
| `src/capture.ts` | Redacted request and response capture in the actor. |
| `test/` | `node:test` unit, MCP and in-process action tests. |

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

In addition to the existing `/health` and `/spike/*` probes, the function exposes `POST /mcp`, `POST /dv`, `POST /actions/<name>` and the demo-only `POST /admin/reset`. The reset route requires the `ADMIN_TOKEN` secret in an `x-admin-token` header and is disabled when the secret is unset. Debug captures from `/dv`, `/spike/dv`, `/mcp` and `/actions/*` are available at `/spike/debug` with the `DEBUG_TOKEN` secret in an `x-debug-token` header, optionally filtered by `conv`.

Do not run `telnyx-edge ship` as part of local checks.
