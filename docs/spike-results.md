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

## Part 2a: AI Assistant over the text Chat API (30 Nov 2026, no phone number)

Probe assistant (4 nodes: speak -> prompt with an `echo` MCP tool -> speak/speak -> prompt), our MCP server attached,
`dynamic_variables_webhook_url` -> `/spike/dv`. Driven by `POST /v2/ai/conversations` (metadata
`telnyx_end_user_target`) then `POST /v2/ai/assistants/{id}/chat`; evidence from `GET /v2/ai/conversations/{id}/messages`
plus a KV request capture on our function (`GET /spike/debug`). Six runs.

| Check | Result |
|---|---|
| Speak node without outgoing edge | **Rejected on create** (10015), although the schema text says a terminal speak node is valid. Every speak node needs a next node. |
| DV webhook on chat | Called **on every chat turn** (`event_type: assistant.initialization`). Payload carries `telnyx_conversation_id`, `telnyx_end_user_target` (taken from the conversation's metadata), `telnyx_conversation_channel: "web_chat"`, `active_flow_node_id`, `called_tools`, `assistant_version_id`. Signed (`telnyx-signature-ed25519`, `telnyx-timestamp`). |
| DV variables applied on chat | **No.** The first speak node is sent when the conversation is created, before the first webhook call, so it shows defaults. Later turns: an expression edge on a webhook-returned variable never fired, and node instructions showed raw `{{var}}` text even for variables with defaults. |
| `store_fields_as_variables` on the MCP server, chat | **No effect** (expression edge on the stored field never fired). Matches the docs: "Mappings apply to voice conversations". |
| LLM edge on chat | Works (judged after the reply; "The user has said goodbye" fired every run). |
| MCP client shape | Stateless JSON-RPC accepted (S8 pass for chat). Telnyx runs `initialize` -> `notifications/initialized` -> `tools/list` **on every turn**, then `tools/call`. Protocol `2025-11-25`, client `python-httpx`. |
| Caller identity and node into MCP (S7) | No `_meta` by default. **`extra_meta` on the MCP server (undocumented field, set with `PUT /v2/ai/mcp_servers/{id}`) is templated per call**: `{"conv":"{{telnyx_conversation_id}}","caller":"{{telnyx_end_user_target}}","node":"{{active_flow_node_id}}"}` arrived as `params._meta` with real values. Replaces the KV `conv-<id>` hand-off and gives the true node for logs. |
| Assistant model on chat | `moonshotai/Kimi-K2.6` and `zai-org/GLM-5.3-Flash` **leaked raw tool-call syntax as the reply** on some turns (no tool ran). `moonshotai/Kimi-K3` is not allowed for assistants (10027). `openai/gpt-5.4-mini` made clean calls in one run, but in another run it **claimed "I echoed it back" without any tool call** (none in Telnyx's messages, none at our server). |
| Chat turn latency | 20–26 s per turn, mostly the per-turn MCP handshake (3 requests) while our debug capture awaited ~3 s of KV writes per request. Not representative of voice. |

### Consequences
1. Chat can test: tool calls and their arguments, our MCP responses, LLM edges, reply wording, made-up tool results.
   Chat cannot test: DV-driven variables, expression edges on tool results, `{{var}}` in node instructions. Those need a
   browser (WebRTC) or phone call.
2. For chat runs to walk all three intents, transitions that depend on a tool result need an LLM edge to the same
   target next to the expression edge (expression stays primary on voice).
3. The correctness eval must compare what the bot said against the tool calls Telnyx recorded, because the bot can
   claim a tool result that never happened.
4. Use `extra_meta` for caller, conversation and node in every MCP call; drop the KV `conv-<id>` hand-off.
5. Debug capture must not await KV on the hot path for the real build (it cost ~3 s per request).

## Part 2b: AI Assistant on a real call (Task 1b slice)
Pending: S1–S6, S11 on a browser (WebRTC) call (see `docs/design.md` §13.4).
