# Task 5: server-controlled steps and scoped action tools (edge/)

Why: `docs/diagnosis-2026-11-30.md` P1. Telnyx cannot scope MCP tools to a flow step, so the model called write tools
from the wrong step and skipped the confirm rule. From now on: the 5 read tools stay on MCP; the 3 actions become
custom Telnyx webhook tools, each allowed in one step only; and our server keeps each conversation's progress, refuses
actions that come too early, and tells the model the next step in every result.

Work only inside `edge/` (relative paths only). Read first: `assistant/prompts.md` (v3.1 header and nodes N4a–N7),
`edge/src/mcp.ts`, `edge/src/tools/*.ts`, `edge/src/desk.ts`, `edge/src/index.ts`. Do not ship.

## 1. Conversation progress in the ServiceDesk actor
Extend the per-conversation session (`session(conv)`) to a typed `Progress`:
`{ caller: "unknown"|"known"|"new", first_name, pincode_ok: boolean, area_spoken, product: null | { product_spoken,
route, safety: boolean, warranty: "active"|"expired"|"unknown", visit_charge_spoken }, slots_offered: string[],
complaint: null | { ticket_id, ticket_spoken, visit_spoken }, booking: null | { ticket_id, ticket_spoken, visit_spoken },
human_route: null | "transfer"|"callback", updated_at }`.
Every tool reads progress at the start and writes it at the end (one actor call each). Keep sessions for 2 hours.

## 2. Every tool result says what comes next
Add `next_step` to every tool result (MCP and webhook): one of `identify_caller`, `ask_need`, `identify_product`,
`safety_warning`, `explain_charges`, `confirm_and_register`, `installation_details`, `offer_slots`, `confirm_and_book`,
`give_status`, `connect_human`, `wrap_up`. Compute it from progress plus this result in one pure function
`nextStep(progress, toolName, result)` in `edge/src/steps.ts`, with a matching `next` instruction (an instruction,
never a line to read out). Examples:
- lookup_product with a safety route -> `safety_warning`, next "Tell the caller, in your own words, to switch the
  product off at the wall socket and not touch it until a technician has checked it. Then explain the visit charge if
  there is one, and confirm the visit area before registering the complaint."
- lookup_product active, no safety -> `confirm_and_register`, next "Tell the caller the visit is covered by warranty,
  confirm where the technician should visit, sum up product, problem and area, and wait for a clear yes."
- check_pincode true while a product is already looked up -> `confirm_and_register`, not `ask_need`.
- get_slots -> `confirm_and_book`.
Unit-test `nextStep` for each branch.

## 3. Action tools as webhook endpoints, with guards
`POST /actions/<name>` for `create_complaint`, `book_installation`, `request_human`. Telnyx sends a JSON body with the
tool arguments plus preset fields `conv`, `caller` and `node` (filled by Telnyx from `{{telnyx_conversation_id}}`,
`{{telnyx_end_user_target}}`, `{{active_flow_node_id}}`). Respond 200 with the same JSON result object the tool would
return (no JSON-RPC wrapper). Reuse the existing tool logic.
Arguments: create_complaint `{ product, problem, area?, pincode?, charges_accepted: boolean, caller_confirmed: boolean,
summary: string }`; book_installation `{ slot_id, product, model?, caller_confirmed: boolean, summary: string }`;
request_human `{ reason }`.
Guards (return `{ complaint_result|booking_result: "blocked", reason, next_step, next }`, HTTP 200):
- create_complaint: blocked if no product looked up in this conversation (next: look the product up first); blocked
  if the product is out of warranty or unknown and `charges_accepted` is not true (next: explain the charge and ask);
  blocked if `caller_confirmed` is not true or `summary` is empty (next: read the details back and wait for a yes).
  If a complaint already exists in this conversation, return it again with `complaint_result: "created"` (idempotent).
- book_installation: blocked if `slot_id` was not offered by get_slots in this conversation, or `caller_confirmed` is
  not true or `summary` is empty. Idempotent the same way.
- request_human: no guard.
If `conv` is missing or empty, use `none` and add `warning: "no conversation id"` to the result.

## 4. MCP keeps only the read tools
`tools/list` and `tools/call` on `/mcp` expose only `get_caller_profile`, `check_pincode`, `lookup_product`,
`get_slots`, `get_ticket_status`. Calling a removed tool via MCP returns a normal result with `result: "error"` and a
`next` saying the action is not available in this step.

## 5. Logs and capture
Capture `/actions/*` requests and responses the same way as `/mcp` (fire-and-forget into the actor, keyed by `conv`).
The structured log line for actions includes `tool`, `node`, `outcome` and `guard` (the block reason, if any).

## 6. Tests and checks
Add tests: each guard blocks and then passes once its prerequisite is met; idempotent repeat; `nextStep` branches;
MCP no longer lists the 3 actions. Run in edge/: `npx tsc --noEmit` and `npx tsx --test test/*.test.ts`.
