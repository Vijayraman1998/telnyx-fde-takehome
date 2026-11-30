# Task 18: fixes from the first v4 simulation run (evals/runs/20261201-0104)

Relative paths only; edit only `edge/src/**`, `edge/test/**`, `scripts/push-assistant.ts`. Do not ship; push-assistant
only with `--dry-run`. assistant/prompts.md is already updated (wait for the purchase-place answer, never assume
online; create tools vs status questions; address on file -> pincode on file).

1. Empty means missing: treat empty-string values ("") like null and drop them before zod validation, in the same
   place null keys are dropped (run: lookup_product with `"purchase_month": ""` failed validation).
2. register_installation order of checks: duplicate open installation for this phone + product type FIRST (return
   "duplicate" with its ticket and status even when purchase_channel is "online"), then the online branch, then the
   rest. (Run: Meera, who has an open inverter installation, got "online_order".)
3. Wrong-tool guard: if the conversation's current_request is "complaint" (lookup_product ran for the current request
   and no complaint was created since), register_installation returns installation_result "wrong_tool", creates
   nothing, next: "The caller is reporting a problem with this product, not a new installation. Call create_complaint
   instead with the details you collected." (Run: a geyser complaint was registered as an installation.)
4. Overdue guard: log_call with reason_type "overdue_ticket" requires a get_ticket_status result with ticket_overdue
   "true" in this conversation; otherwise return call_logged "false", log nothing, next: "Call get_ticket_status first
   to find the caller's ticket, then follow its next field." (Run: the bot logged an overdue complaint without
   looking it up.)
5. Address on file: in create_complaint and register_installation, when pincode is missing or pincode_unknown is true
   but `area` matches the caller's address on file (case-insensitive, either contains the other's main words, e.g.
   "near Forum Mall, Koramangala"), use the pincode on file and address_to_confirm false instead of 111111.
6. Descriptions (inputSchema and webhook body_parameters): register_installation "Use only when the caller asks for a
   NEW product to be installed. Not for questions about an existing installation or visit (use get_ticket_status) and
   not for a faulty product (use create_complaint)."; create_complaint "Use only to register a problem with a product
   the caller owns."; purchase_channel (both) "exactly what the caller said when asked where they bought it; never
   assume online".
7. Tests: empty purchase_month accepted; duplicate wins over online; wrong_tool after a lookup; overdue log_call blocked
   without status and allowed after an overdue status; on-file area with pincode_unknown uses the file pincode.
Run in edge/: `npx tsc --noEmit` and `npx tsx --test test/*.test.ts`; at the root `npx tsc --noEmit -p .`,
`npx tsx --test evals/test/*.test.ts` and `npx tsx scripts/push-assistant.ts --dry-run`. All must pass.
