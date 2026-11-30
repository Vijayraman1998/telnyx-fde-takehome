# Task 3: push the assistant from `assistant/prompts.md`

Create `scripts/push-assistant.ts` (TypeScript, run with `npx tsx scripts/push-assistant.ts [--dry-run]` from the repo
root). Add a root `package.json` (private, type module) with devDependencies `tsx` and `typescript` only, and a root
`tsconfig.json` for `scripts/` and `evals/` (strict, ES2022, NodeNext). Use global `fetch`; no other dependencies.
Read `TELNYX_API_KEY` from the environment (the caller loads `.env`); never print it.

Constants at the top of the script:
- `EDGE = "https://vguard-service-5b4caf94-e.telnyxcompute.com"`
- `API = "https://api.telnyx.com/v2"`
- `ASSISTANT_NAME = "V-Guard Service Line (unofficial demo)"`, `MCP_NAME = "vguard-service"`
- `MODEL = "openai/gpt-5.4-mini"`
- `HUMAN_EDGE = "The caller has asked to speak with a person, an agent or customer care, or has agreed to be connected to one."`

## 1. Parse `assistant/prompts.md` (read its header for the exact format)
- `## GLOBAL` + its ```text block -> assistant `instructions`.
- `## <ID> [prompt|speak] <Title>[ | mode: replace]` + ```text block + ```edges block -> one node and its edges.
- Edge lines: `llm: <condition> -> <TARGET>`, `expr: <var> == "<value>" -> <TARGET>`, `default -> <TARGET>`, `human`
  (llm `HUMAN_EDGE` -> N7), `duration` (expression `telnyx_conversation_duration_secs >= 420` -> N7, number literal).
- Ignore everything outside fenced blocks. Fail loudly (exit 1, clear message) on: a node without a text block, an edge
  to an unknown node, a speak node without exactly one `default` edge, a `default` edge on a prompt node, duplicate ids.
- `start_node_id` is the first node (N1).

## 2. Telnyx payload shapes (verified 30 Nov 2026)
- Prompt node: `{ "type": "prompt", "id", "name": <Title>, "instructions": <text>, "instructions_mode": "append"|"replace" }`.
- Speak node: `{ "type": "speak", "id", "name", "message": <text> }`.
- Edge: `{ "id": "e_<from>_<n>", "start_node_id", "target": { "type": "node", "node_id" }, "condition": C }` with C one of
  `{ "type": "llm", "prompt" }`, `{ "type": "default" }`, or
  `{ "type": "expression", "expression": { "type": "comparison", "op": "==" | ">=", "left": { "type": "variable",
  "name" }, "right": { "type": "string_literal", "value" } | { "type": "number_literal", "value": 420 } } }`.
- Give nodes a simple `position` grid (x by order, y by branch) so the portal graph is readable.

## 3. MCP server
`GET /ai/mcp_servers`; find by `name == MCP_NAME`; create with `POST /ai/mcp_servers` or update with
`PUT /ai/mcp_servers/{id}` (PATCH is 404). Body:
`{ name, type: "http", url: EDGE + "/mcp", extra_meta: { conv: "{{telnyx_conversation_id}}", caller:
"{{telnyx_end_user_target}}", node: "{{active_flow_node_id}}" }, store_fields_as_variables: [...] }` with mappings
`{ tool_name, name, value_path }`:
- check_pincode: `pincode_serviceable`, `customer_first_name`
- lookup_product: `product_route`, `safety_issue`
- create_complaint: `complaint_result`
- book_installation: `booking_result`
- get_ticket_status: `ticket_result`, `ticket_overdue`
- request_human: `human_route`
(each `value_path` equals the field name).

## 4. Assistant
`GET /ai/assistants`, find by name; create with `POST /ai/assistants` or update with `POST /ai/assistants/{id}`. Body:
`model`, `name`, `instructions`, `mcp_servers: [{ id }]`, `dynamic_variables_webhook_url: EDGE + "/dv"`,
`dynamic_variables_webhook_timeout_ms: 1500`, `dynamic_variables` defaults (all strings): `is_registered` "false",
`customer_first_name` "", `products_on_file_spoken` "", `address_short` "", `visit_pincode` "", `trace_id` "",
`pincode_serviceable`/`product_route`/`complaint_result`/`booking_result`/`ticket_result`/`human_route` "pending",
`ticket_overdue` "false", `safety_issue` "false"; and `conversation_flow`.
On a non-2xx response print the status and the response body's `errors` and exit 1.

## 5. Output
- Write the exact request bodies to `assistant/assistant.json` and `assistant/mcp-server.json` (pretty JSON, no
  secrets) and the ids to `assistant/deployed.json` (`{ assistant_id, mcp_server_id, pushed_at }`).
- `--dry-run`: parse, validate, write `assistant/assistant.json`, print node and edge counts, make no API calls.
- Print one summary line: assistant id, node count, edge count, and expression/llm/default edge counts.
Run `npx tsc --noEmit -p .` and `npx tsx scripts/push-assistant.ts --dry-run` and make both pass. Do not run it without
`--dry-run`.
