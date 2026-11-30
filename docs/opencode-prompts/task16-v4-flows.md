# Task 16: v4 complaint and installation flows (replaces task 15)

Business rules from Vijay (30 Nov 2026). `assistant/prompts.md` already describes the new flow (read GLOBAL, N4a, N4e,
N5a, N7, N12). Bring the server, tool definitions, push script and unit tests in line. Relative paths only. Edit only
`edge/src/**`, `edge/test/**`, `scripts/push-assistant.ts` and `evals/*.ts` + `evals/test/**`. Do not ship; run
push-assistant only with `--dry-run`. Task 15 was cancelled before it changed any code; its still-valid parts are
included below.

## The flows
Complaint: address (on file or new; new needs pincode, unknown pincode allowed) -> product -> issue -> lookup_product
(warranty, safety) -> where bought (online, store, canteen) -> does this number have WhatsApp (yes/no) ->
create_complaint immediately (NO read-back, NO charge acceptance) -> reply gives the ticket number and the charge note
-> "anything else?".
Installation: address -> product -> where bought -> if online: no ticket, tell the caller a technician will visit for
the online order, close the call -> purchase date -> WhatsApp -> register_installation immediately (no read-back, no
slots) -> reply gives ONLY the ticket number -> "anything else?".
Charge note (complaints only, given after the ticket number): in warranty "there will be no charges, as the product is
under warranty"; out of warranty "a visit charge of two hundred and seventy-nine rupees applies, and any repair charges
will be told by the technician at the visit"; warranty unknown: "if the product is out of warranty, a visit charge of two
hundred and seventy-nine rupees applies and the technician will tell you any repair charges at the visit; if it is in
warranty there are no charges". No SMS sentence anywhere any more.
Unknown pincode: store pincode "111111" and `address_to_confirm: true`; the reply then also tells the caller someone
from the service team will call to confirm the exact location.

## 1. Tools (edge/src/tools/*, edge/src/tools/index.ts, edge/src/mcp.ts READ_TOOLS, scripts/push-assistant.ts)
- Rename `book_installation` -> `register_installation` (file can stay booking.ts or be renamed; result field
  `installation_result`: "registered" | "duplicate" | "online_order" | "error"). Rename `request_human` -> `log_call`
  (result field `call_logged`: "true"; keep the reason in progress as `logged_reason`). Update every reference: router
  paths `/actions/<name>`, guards in run.ts, steps.ts, desk.ts, push-assistant.ts (webhook tools by display_name;
  store_fields `installation_result`, `call_logged`; `HUMAN_EDGE` text unchanged), and the `| actions:` names.
  push-assistant must delete the old library tools named `book_installation` and `request_human` if they exist (after
  the assistant no longer references them: update the assistant first, then delete).
- Remove `get_slots` from the tools offered (READ_TOOLS and push). Slot data in the actor may stay but is unused.
- Shared enums: `product_type` = the catalog types in edge/src/seed.ts (exact list from the catalog), `purchase_channel`
  = "online" | "store" | "canteen".
- lookup_product: required `product_type` (enum), `product` (caller's words), `problem` (caller's own words); optional
  `model`, `purchase_month` (YYYY-MM, only if the caller said it). Result: product_route, safety_issue, product_spoken,
  warranty_spoken, warranty_status ("active"|"expired"|"unknown"), next. No visit charge in the result. next: safety
  routes start with "Tell the caller, in your own words, to switch the product off at the wall socket and not touch it
  until a technician has checked it." then all routes: "Then ask where they bought it: online, from a store or from a
  canteen." (if purchase place already known: ask whether this number has WhatsApp).
- create_complaint (webhook action): required `product_type`, `product`, `problem`, `purchase_channel` (enum),
  `whatsapp` (boolean, "true if the caller said this number has WhatsApp"), `area` ("the visit address or landmark");
  `pincode` (six digits the caller said) required unless `pincode_unknown` true. Remove `charges_accepted`,
  `caller_confirmed`, `summary`. Guards: lookup_product must have run for this product (existing); new pincode must be
  checked unless pincode_unknown; duplicate open complaint for same phone + product type -> duplicate (existing rule,
  per product). Result: complaint_result, ticket_id, ticket_spoken, priority, warranty_status, charge_note_spoken (the
  note above for the warranty status), address_to_confirm, next: "Tell the caller the complaint is registered and give
  the ticket number using its spoken form, then give the charge note as supplied[, then tell them someone from the
  service team will call to confirm the exact location]. Then ask if they need anything else." Duplicate: "Tell the
  caller a complaint is already open for this product, give its ticket number and status, then ask if they need
  anything else."
- register_installation (webhook action): required `product_type`, `product`, `purchase_channel`, `whatsapp`, `area`;
  `purchase_date` (string: "when the caller said they bought it, as YYYY-MM-DD or YYYY-MM, or their words if only
  rough") required unless purchase_channel is "online"; `pincode` rule as above; optional `model`. If
  purchase_channel is "online": create nothing, return installation_result "online_order", next: "Tell the caller a
  technician will visit them for their online order, then close the call politely." Duplicate open installation for
  same phone + product type -> "duplicate" with its ticket number and status (existing rule). Otherwise create an
  installation ticket with no slot and no visit window, status "Installation registered; the service team will call to
  schedule the visit" ("...; location to be confirmed by phone" appended when address_to_confirm). next: "Tell the
  caller the installation is registered and give the ticket number using its spoken form[, and that someone from the
  service team will call to confirm the exact location]. Then ask if they need anything else." Nothing else.
- check_pincode: description gains "Only with a pincode the caller said in this conversation; never guess one. If the
  caller does not know it, do not call this tool."
- log_call: description "Use to log the call with a one-line reason when the caller wants a person or a transfer, asks
  for another language, cannot be understood, or has a problem this line cannot solve on the call." next: "The call is
  logged. Tell the caller what happens next as your step instructions say, then close the call." Never mention a
  service executive or a call-back time anywhere (also overdue-ticket next: "...say the call is logged and someone from
  the service team will get back to them").
- get_caller_profile known-caller next: "Greet <first name> by first name. If the caller has already said what they
  need, acknowledge it briefly and carry on; otherwise ask how you can help today. For a complaint or an installation,
  first ask whether it is for the address on file (<address_short>)."
- Every inputSchema property and webhook body_parameter has a description (product "the product in the caller's
  words", problem "the problem in the caller's own words", model "model name only if the caller said it", area "the
  visit address or landmark the caller gave, or the address on file if they chose it", pincode "six digits the caller
  said, or the pincode on file if they chose that address; never guess", ticket_number "a ticket number the caller said,
  like VG-123456", reason "one line on why the call is being logged", first_name "the caller's first name if they said
  it"). Webhook body_parameters mirror the inputSchemas exactly.
- Null means missing: drop keys whose value is null before zod validation (MCP and webhook paths).

## 2. Tickets and status (edge/src/seed.ts, edge/src/desk.ts, edge/src/tools/tickets.ts)
Ticket gains `purchase_channel`, `purchase_date`, `whatsapp`, `address_to_confirm`; `visit_window` becomes optional
(installations created by register_installation have none). Remove per-catalog `visit_charge_rupees`; add
`export const VISIT_CHARGE_RUPEES = 279`. get_ticket_status: tickets without a visit window give `visit_spoken` "" and
the status text says the service team will call to schedule; listing several tickets (count, type, product) unchanged.

## 3. steps.ts
Update NextStep values and Progress: remove slot steps (offer_slots, confirm_and_book, confirm_place), add
"ask_purchase_place", "ask_whatsapp", "register_installation", "online_order_close". Progress keeps current_request,
purchase_channel and whatsapp if given. Map results: lookup_product -> ask_purchase_place; created/registered/duplicate
-> wrap_up; online_order -> online_order_close.

## 4. Evals code (evals/*.ts)
Remove `must_confirm_before` handling (no read-back any more) or make it a no-op when the list is empty; correctness
checks must not expect get_slots. Keep the per-scenario reset.

## 5. Tests
Rewrite edge/test for the new contracts: complaint created without read-back args; charge note per warranty
(active/expired/unknown, 279); register_installation online -> online_order and no ticket; store purchase -> registered,
no visit window, next mentions only the ticket number (no SMS, no slot); pincode_unknown -> pincode "111111",
address_to_confirm true, next mentions the confirming call; duplicates per product and type; null optional args
accepted; product_type enum enforced; status lists several tickets; no text anywhere contains "SMS", "slot" or "service
executive" (grep the tools' next strings in a test). Delete tests for removed behaviour (get_slots, confirmation guards,
charges_accepted).
Run in edge/: `npx tsc --noEmit` and `npx tsx --test test/*.test.ts`; at the repo root `npx tsc --noEmit -p .`,
`npx tsx --test evals/test/*.test.ts` and `npx tsx scripts/push-assistant.ts --dry-run`. All must pass, and
push-assistant --dry-run must not write assistant/deployed.json.
