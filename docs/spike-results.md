# Platform spike results

## Part 1: Edge Compute (30 Nov 2026)

Function `vguard-service`, umbrella `telnyx.toml` project scaffolded with `telnyx-edge new-func --actor -l ts`
(CLI 0.7.3, `@telnyx/edge-runtime` 0.16.1). Live at `https://vguard-service-5b4caf94-e.telnyxcompute.com`.

### Project shape
- `telnyx.toml`: `name`, `main = "src/index.ts"`, `compatibility_date`, `[[actors]] binding/type`, `[edge_compute]`
  func id/name. KV is declared as `[storage.kv.<BINDING>]` with `id = "<namespace uuid>"` (namespace created with
  `telnyx-edge storage kv create --name vguard-kv`).
- Entry: `export default { fetch(req, env) }`; actor classes must be re-exported from `main` with the class name equal
  to the `[[actors]] type`.
- Types: `Env` declared globally (`telnyx-env.d.ts`): `ActorNamespace<Counter>`, `KvNamespace` from the runtime.

### Results
| Check | Result |
|---|---|
| Ship | OK, 51 s per ship (esbuild bundle 2.7 MB, archive 0.5 MB). No Docker needed to ship. |
| `GET /health` | 200, ~0.25–0.45 s round trip from India |
| Function -> Actor (`idFromName("demo").ping()`) | OK, ~0.47–1.0 s round trip |
| Actor state persists | OK (scaffold counter went 2 -> 3 across requests) |
| KV `put` with `expirationTtl` then `get` | OK, value round-trips; **slow: ~2.2–3.1 s server-side for put + get** |
| Stateless JSON-RPC MCP (`initialize`, `notifications/initialized` -> 202, `tools/list`, `tools/call`) | OK via curl; Telnyx's own MCP client still to test on a call (S8) |
| `telnyx-edge metrics` | OK: requests, success %, latency p50/p95/p99, CPU, memory over 24 h |
| `telnyx-edge logs` (our `console.log` JSON lines) | **Not visible yet**: runtime logs show only launcher/SIGTERM lines; `--type invocations` empty; `--tail` showed nothing during requests |
| `telnyx-edge dev` (local) | Not tried: Docker Desktop not running. We test against the deployed URL. |

### Consequences for the build
1. **KV latency vs the 1.5 s DV budget.** A KV write plus read inside `/dv` would blow the budget. `/dv` must not
   await KV writes: write `conv-<conversation_id>` without blocking the response (fire-and-forget / `waitUntil` if the
   runtime offers it), and keep hot reads (pincode list, flags) in bundled config or the Actor. To measure: KV `get`
   alone vs `put` alone.
2. **Observability.** Structured logs are a brief requirement, so finding where `console.log` output lands is now a
   priority: check `telnyx-edge log-export`, log delay, and whether stdout from the function process is captured.
   Metrics (p50/p95/p99) already give the DV latency signal.

## Part 2: AI Assistant on a real call (Task 1b slice)
Pending: S1–S8, S11 (see `docs/design.md` §13.4).
