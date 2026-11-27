# Tool calling: Telnyx runtime + model families — what it means for the V-Guard build

Sources and full notes: `research_notes/model-tool-calling/telnyx_runtime.md` and `model_families.md` (27 Nov 2026).
Items marked [UNVERIFIED] there are to be confirmed in the Task 1 spike.

## 1. Which model runs the voice assistant
- Telnyx default: `zai-org/GLM-5.3-Flash`. Telnyx's pick for tool-heavy assistants: `zai-org/GLM-5.2` with `deepgram/nova-3` STT at 0.1 s endpointing.
- Voice-verified: Kimi-K2.6, Kimi-K2.5, GLM-5.2. Chat-only (not voice): DeepSeek, MiniMax, GLM-5.3, Kimi-K3. Qwen not supported for voice.
- Reasoning is always off on voice, so the thinking-mode latency and `reasoning_content` pass-back rules don't apply to the assistant.
- **Decision:** assistant on `zai-org/GLM-5.2`; A/B against `moonshotai/Kimi-K2.6` with the AI Tests suite and keep the better one (log the result for the walkthrough).
- Coding model (OpenCode) is a separate choice: Kimi-K3.1-Pro default; the plugin handles reasoning pass-back.

## 2. How the assistant calls our tools
| | Webhook tool | MCP tool |
|---|---|---|
| Request | flat JSON of the model's args + `preset_body_fields` (can template `{{telnyx_end_user_target}}`) | MCP `tools/call`; only `params._meta.telnyx_conversation_id` identifies the call |
| Caller identity | header `x-telnyx-call-control-id`; caller number only if templated into a field | **not sent** (no caller number, no call_control_id) |
| Auth | Ed25519 signature headers | `api_key_ref` bearer (static, or per-caller via `encrypted_dynamic_variables`) |
| Timeout | `timeout_ms` at tool level (default 5000, max 60000) | portal "Tool timeout" (no API field found) |
| Filler while waiting | `messages` | docs conflict [UNVERIFIED] |
| Result to model | response body [format/limits UNVERIFIED] | `content[].text` (structuredContent/isError handling UNVERIFIED) |
| Into variables | `store_fields_as_variables` | `store_fields_as_variables` with `value_path` into the JSON text |

## 3. Model-family rules that apply to our tool design (all vendors agree)
- Tool descriptions say *when* to call and what each argument means; keep the toolset per node small.
- Results: short, human-readable fields; errors as text that says what to do next, not stack traces or codes alone.
- Don't let the model invent arguments: required args in the schema; the prompt says to ask the caller for anything missing.
- GLM supports only `tool_choice: "auto"`; we never rely on forced tool calls.

## 4. Changes to the design
1. **Caller identity for MCP (biggest change).** MCP calls don't carry the caller. The DV webhook mints a short-lived
   per-call token (HMAC of caller phone + trace_id + expiry, signed with a secret) and returns it in
   `encrypted_dynamic_variables.mcp_token` (AES-256-GCM with the integration secret `mcp_enc_key`). The MCP server is
   attached with `api_key_ref: "{{mcp_token | mcp_enc_key}}"`, so each call arrives with `Authorization: Bearer <token>`;
   the server verifies it and knows caller + trace_id. Bonus: a leaked MCP URL is useless without a valid token.
   Fallback if per-caller credentials misbehave: map `telnyx_conversation_id` -> caller via the Conversations API, cached in KV.
2. **Tool result format.** Every MCP tool returns one `content[0].text` holding compact JSON:
   `{"result": "created", "ticket_id": "C482193", "ticket_spoken": "C, four eight two, one nine three", "say": "…"}`.
   JSON so `store_fields_as_variables` can read fields by `value_path`; `say` is the one-line spoken summary; errors are
   `{"result": "error", "say": "I couldn't reach our service system just now."}` with `isError: true`.
3. **Filler.** Each tool-using node's instructions include a short spoken line before lookups ("Let me check that for
   you.") because MCP filler support is unclear.
4. **Model.** GLM-5.2 for the assistant, Kimi-K2.6 as the A/B challenger.
5. **Spike additions (Task 1):** confirm `_meta.telnyx_conversation_id`, per-caller `api_key_ref` resolution, what the model
   sees for a JSON `content[].text`, `isError` handling, and MCP tool timeout.
