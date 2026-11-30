# Task 11: list every ticket on a status call; no second installation for the same product

Business rules from Vijay (30 Nov 2026). Relative paths only; edit only `edge/src/**` and `edge/test/**`. Do not ship.

## A. Status lists all tickets on the calling number
`edge/src/tools/tickets.ts`:
1. Each spoken ticket gains `type_spoken`: "installation" or "complaint".
2. When called without a ticket number and more than one ticket is found, return `ticket_result: "several"`,
   `ticket_count` (number), all tickets, `ticket_overdue: "false"` (do not route to the overdue path before the caller
   picks one), and `next`: "Tell the caller how many tickets are on this number and list each one briefly: whether it
   is an installation or a complaint, and the product. Then ask which one they want the status of, and call
   get_ticket_status with that ticket number."
3. Overdue handling (`ticket_overdue: "true"` and the apology `next`) applies only when exactly one ticket is returned.
4. Single ticket, not overdue: unchanged.

## B. Installation and complaint duplicates are checked per type and per product
Rule: an open installation ticket on the calling number for the same product type blocks a new installation; an open
complaint for the same product type blocks a new complaint (already done in `createComplaint`). An installation never
blocks a complaint and a complaint never blocks an installation.
1. `edge/src/desk.ts`: add `openInstallation(phone, productType)` that returns the open installation ticket (status not
   completed or closed) from seed TICKETS and state tickets, or null. In `bookInstallation`, before taking a slot, if one
   exists for that phone and product type, return `{ ok: false, duplicate: true, ticket, other_slots: [] }` (extend
   `BookInstallationResult` with `duplicate?: boolean`) and do not take a slot.
2. `edge/src/tools/booking.ts`: on duplicate return `booking_result: "duplicate"`, the ticket's spoken fields, and
   `next`: "Tell the caller an installation is already booked for this product on this number, give its ticket number,
   status and visit window using the spoken forms, and do not book another. Then ask if they need anything else."
3. `get_slots` (slots.ts, index.ts inputSchema): add a required string `product` ("the product to install, in the
   caller's words"). Before reading slots (after the visit_place_confirmed check), resolve the product type the same
   way `book_installation` does; if an open installation exists for the caller and that type, return the same duplicate
   result as above (booking_result "duplicate", no slots). A missing `product` gives a validation error whose `next`
   asks which product needs installing.
4. `edge/src/steps.ts`: booking_result "duplicate" from get_slots or book_installation maps to next_step "wrap_up" and
   passes `next` through.
5. Tests: two tickets on a number -> "several", count 2, both types listed, ticket_overdue "false" even if one is
   overdue; ticket_number for the overdue one -> overdue path. Installation for a product with an open installation
   -> duplicate from both get_slots and book_installation, no slot taken; installation for a product with only an open
   complaint -> booked; complaint for a product with only an open installation -> created.
   Run in edge/: `npx tsc --noEmit` and `npx tsx --test test/*.test.ts`. Both must pass.
