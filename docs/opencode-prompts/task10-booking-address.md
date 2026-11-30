# Task 10: the installation ticket records where the technician visits

Problem (30 Nov 2026): `create_complaint` takes `area` and `pincode` and stores them on the ticket, but
`book_installation` takes no address, so an installation at an address other than the one on file is not recorded.
Relative paths only; edit only `edge/src/**` and `edge/test/**`, plus the `book_installation` body_parameters in
`scripts/push-assistant.ts`. Do not ship.

1. `book_installation` (edge/src/tools/booking.ts schema, edge/src/tools/index.ts inputSchema, and the webhook
   body_parameters in scripts/push-assistant.ts): add `area` (string, required: "the visit address or landmark the
   caller confirmed") and `pincode` (string, six digits, optional). When `pincode` is missing, use the caller's pincode on
   file, if any.
2. `edge/src/desk.ts`: `BookInstallationInput` gains `area` and `pincode`; `bookInstallation` stores them on the ticket
   (the Ticket type already has `area` and `pincode`), the same way `createComplaint` does.
3. Guard (edge/src/run.ts bookingGuard): if the `pincode` passed differs from the caller's pincode on file (or the caller
   has none), it must have been checked serviceable by `check_pincode` in this conversation (progress); otherwise block
   with `{ booking_result: "pincode_not_checked", next: "Read the visit pincode back digit by digit and call
   check_pincode before booking." }`. Map "pincode_not_checked" to next_step "confirm_place" in edge/src/steps.ts.
4. `get_ticket_status` results include `area_spoken` (the stored area) so the assistant can say where the visit is.
5. Tests: booking at a new checked pincode stores that area and pincode on the ticket; booking at an unchecked new
   pincode is blocked; booking with no pincode uses the one on file. Run in edge/: `npx tsc --noEmit` and
   `npx tsx --test test/*.test.ts`; at the repo root `npx tsc --noEmit -p .` and
   `npx tsx scripts/push-assistant.ts --dry-run`. All must pass.
