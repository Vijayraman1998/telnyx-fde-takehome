# Task 15: fixed visit charge, stricter tool arguments, fixes from the 30 Nov full run

Evidence: evals/runs/20261130-2332/. Relative paths only; edit only `edge/src/**`, `edge/test/**` and
`scripts/push-assistant.ts` (webhook body_parameters must mirror the inputSchemas). Do not ship; run push-assistant
only with `--dry-run`.

## A. Visit charge (business rule from Vijay, 30 Nov 2026)
Every complaint visit has a fixed visit charge of 275 rupees. If the product is in warranty there are no other
charges. If it is out of warranty (or the warranty is unknown), any repair or parts charges are told by the technician
at the visit.
1. edge/src/seed.ts: remove `visit_charge_rupees` from every catalog entry; add `export const VISIT_CHARGE_RUPEES = 275`.
2. lookup_product result: `visit_charge_spoken` is always "two hundred and seventy-five rupees" (use the existing
   rupees speller), plus `other_charges_spoken`: in warranty "no other charges, because repairs are covered by
   warranty"; otherwise "any repair or parts charges will be told by the technician at the visit".
   `next` for every non-error route: "Tell the caller the warranty status, that the visit charge is a fixed two hundred
   and seventy-five rupees, and the other charges as supplied. Ask whether they want to go ahead, then confirm where
   the technician should visit, sum up the product, problem and area, and wait for a clear yes." For safety routes,
   put the existing safety sentence ("Tell the caller, in your own words, to switch the product off at the wall socket
   and not touch it until a technician has checked it.") first.
3. create_complaint: `charges_accepted` must be true for every complaint (the visit charge always applies); the guard
   in edge/src/run.ts blocks with `charges_not_accepted` when it is not true, whatever the warranty.
4. Installation visits are unchanged (no visit charge mentioned).

## B. Tool arguments
1. Null means missing: in the MCP and webhook entry path (edge/src/mcp.ts / edge/src/run.ts, wherever arguments are
   parsed before zod), drop keys whose value is null before validation. (Run: lookup_product with
   `"purchase_month": null` failed validation and the bot asked for a month it did not need.)
2. Product type enum: add `product_type` with `enum` = the catalog types in edge/src/seed.ts (e.g. "fan", "water
   heater", "stabiliser", "inverter", "mixer grinder", "inverter battery", "air cooler", "solar water heater", "pump"
   — take the exact list from the catalog) to lookup_product, create_complaint, get_slots and book_installation, with
   description "the product category". Required on lookup_product and get_slots; optional on the two actions. When
   given, use it to resolve the product before the free-text `product`; keep `product` as the caller's words.
3. Descriptions on every property (inputSchema and webhook body_parameters): product "the product in the caller's
   words", problem "the problem in the caller's own words", model "model name only if the caller said it",
   purchase_month "YYYY-MM, only if the caller said when they bought it; omit if the product is on file", area "the
   visit area or landmark the caller confirmed", pincode "six digits the caller said; never guess or look one up",
   charges_accepted "true only if the caller agreed to the visit charge", caller_confirmed "true only if the caller's
   latest reply was a clear yes to your summary", summary "the one-sentence read-back the caller said yes to",
   slot_id "a slot_id returned by get_slots", ticket_number "a ticket number the caller said, like VG-123456",
   reason "one line on why the call is being logged", first_name "the caller's first name if they said it".
4. check_pincode description gains: "Only with a pincode the caller said in this conversation; never guess one. If the
   caller does not know it, do not call this tool."
5. create_complaint: `area` becomes required, and `pincode` is required unless `pincode_unknown` is true (same rule as
   book_installation); without a pincode the caller's pincode on file is NOT used silently — the model must pass it.

## C. Other fixes from the run
1. Overdue ticket `next` (edge/src/tools/tickets.ts) and request_human `next`: never promise a service executive or a
   call-back time; say the call is logged and someone from the service team will get back to them.
2. Tests: in-warranty lookup says no other charges and 275; expired says technician tells charges; null optional args
   are accepted; product_type resolves the catalog; check_pincode description contains "never guess"; complaint
   without charges_accepted true is blocked even in warranty.
   Run in edge/: `npx tsc --noEmit` and `npx tsx --test test/*.test.ts`; at the repo root `npx tsc --noEmit -p .` and
   `npx tsx scripts/push-assistant.ts --dry-run`. All must pass.
