# Task 6: push script creates the scoped webhook action tools

Edit only `scripts/push-assistant.ts` (relative paths only). Read `assistant/prompts.md` header: node headings may now
end with ` | actions: <tool>[, <tool>]`, e.g. `## N4e [prompt] Register the complaint | actions: create_complaint`.
`## N7 [prompt] Human | mode: replace | actions: request_human` combines both suffixes in either order.

## 1. Shared webhook tools (Telnyx Tools Library), verified shapes
- List: `GET /ai/tools` -> `{ data: [{ id, type, display_name, tool_definition, timeout_ms }] }`.
- Create: `POST /ai/tools` with `{ "type": "webhook", "display_name": "<name>", "timeout_ms": 8000, "webhook": {
  "name", "description", "url", "method": "POST", "body_parameters": <JSON schema>, "preset_body_fields": {...},
  "store_fields_as_variables": [{ "name", "value_path" }] } }` -> `{ id, ... }` at top level.
  (Sending `tool_definition` instead of `webhook` is rejected: "Tool must have a webhook if type is a 'webhook'".)
- Update: try `PATCH /ai/tools/{id}` with the same body; if that returns 404 or 405, `DELETE /ai/tools/{id}` and create
  again. Print which path was used.
Find existing tools by `display_name`. Names: `create_complaint`, `book_installation`, `request_human`.
URL: `EDGE + "/actions/<name>"`. `preset_body_fields`: `{ "conv": "{{telnyx_conversation_id}}", "caller":
"{{telnyx_end_user_target}}", "node": "{{active_flow_node_id}}" }`.
Descriptions (plain, say when to use): create_complaint "Register the complaint after the caller has confirmed your
read-back of the product, problem and visit area." book_installation "Book the installation slot after the caller has
confirmed your read-back of the product, slot and area." request_human "Connect the caller to a service executive or
arrange a call back."
body_parameters:
- create_complaint: product (string), problem (string), area (string), pincode (string), charges_accepted (boolean),
  caller_confirmed (boolean), summary (string, "the one-sentence read-back the caller said yes to"); required product,
  problem, charges_accepted, caller_confirmed, summary.
- book_installation: slot_id, product, model, caller_confirmed (boolean), summary; required slot_id, product,
  caller_confirmed, summary.
- request_human: reason (string), required.
store_fields_as_variables: create_complaint -> complaint_result; book_installation -> booking_result; request_human ->
human_route (value_path equals the name).
Delete the leftover test tool with display_name `probe_wh2` if it exists.

## 2. Nodes
For a node with `actions`, set `shared_tool_ids` to those tools' ids and `tools_mode: "append"` (MCP tools stay
available). Nodes without `actions` get no `shared_tool_ids` field.

## 3. MCP server
`store_fields_as_variables` on the MCP server keeps only the read-tool mappings (drop create_complaint,
book_installation, request_human mappings).

## 4. Output and checks
Write `assistant/tools.json` (the three tool request bodies) and add `tool_ids` to `assistant/deployed.json`. The
summary line adds the count of nodes with actions. `--dry-run` makes no API calls and fills ids with placeholders.
Run `npx tsc --noEmit -p .` and `npx tsx scripts/push-assistant.ts --dry-run`. Do not run without `--dry-run`.
