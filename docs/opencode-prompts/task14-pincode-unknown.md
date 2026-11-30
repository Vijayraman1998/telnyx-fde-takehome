# Task 14: the caller does not know the pincode

Business rule from Vijay (30 Nov 2026): if the caller does not know the visit pincode, the assistant says that is fine,
does not ask again, takes the area or a landmark, and carries on. When the ticket is created it tells the caller that
someone from the service team will call them before the visit to confirm the exact location. Relative paths only; edit
only `edge/src/**`, `edge/test/**` and the body_parameters in `scripts/push-assistant.ts`. Do not ship; run
push-assistant only with `--dry-run`.

1. `book_installation` and `create_complaint` (schemas in edge/src/tools/booking.ts and complaint.ts, inputSchema in
   edge/src/tools/index.ts, webhook body_parameters in scripts/push-assistant.ts): add optional boolean
   `pincode_unknown` ("true when the caller said they do not know the pincode of the visit address").
   - book_installation: `pincode` stays required UNLESS `pincode_unknown` is true. Without both, keep the current
     validation error.
   - When `pincode_unknown` is true, skip the "new pincode must be checked" guard in edge/src/run.ts and the
     serviceability requirement; `area` (the landmark or area the caller gave) is still required.
2. Tickets (edge/src/desk.ts and the Ticket type in edge/src/seed.ts): add `address_to_confirm?: boolean`. Set it true
   with pincode "" when `pincode_unknown` is true. Status text: "Installation booked, location to be confirmed by
   phone" or "Complaint registered, location to be confirmed by phone" (keep "Priority" in front for safety complaints).
3. Success `next` (created complaint, booked installation): when the ticket has `address_to_confirm`, append " Also
   tell the caller that someone from the service team will call them before the visit to confirm the exact location."
   to the existing text (the SMS sentence stays). Results also carry `address_to_confirm: "true" | "false"`.
4. `get_ticket_status`: spoken ticket includes `address_to_confirm` and the status text above.
5. `check_pincode` and get_slots unchanged.
6. Tests: install with pincode_unknown and an area books, ticket has address_to_confirm and pincode "", next mentions
   "call them before the visit"; install with neither pincode nor pincode_unknown is a validation error; complaint with
   pincode_unknown is created with address_to_confirm; a normal booking's next does not mention the call.
   Run in edge/: `npx tsc --noEmit` and `npx tsx --test test/*.test.ts`; at the repo root `npx tsc --noEmit -p .` and
   `npx tsx scripts/push-assistant.ts --dry-run`. All must pass.
