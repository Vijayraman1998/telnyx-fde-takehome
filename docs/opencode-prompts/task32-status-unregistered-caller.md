# Task 32: a status request from an unregistered number ends politely

Today, when a caller whose number is not on file asks for a ticket status, get_ticket_status returns "none" and the bot
asks for a ticket number. Tickets are only shared with the number they belong to, so that question leads nowhere.
Instead the caller should hear that this number is not registered, so there is nothing to share on this call, and be
asked to call back from the number they registered with. Then the call ends.

Relative paths only. Edit only `edge/src/**` and `edge/test/**`. Do not ship.

1. edge/src/tools/tickets.ts, getTicketStatus: after the caller's own tickets are loaded, if the caller has no customer
   record on file (use `customerFor` from ./common, as other tools do) AND owns no tickets, return, whether or not a
   ticket_number was given:
   - ticket_result "not_registered", tickets [], ticket_overdue "false";
   - next: "Tell the caller that this phone number is not registered with V-Guard service, so there are no tickets to
     share on this call. Ask them to call again from the phone number they registered with, then say goodbye."
   A caller with no record on file who already created a ticket earlier in this call owns that ticket, so they still
   get the normal result. A registered caller with no tickets keeps today's "none" result.
2. edge/src/steps.ts: a get_ticket_status result with ticket_result "not_registered" maps to next_step "wrap_up"
   with the tool's own next text (the same way other results pass their next text through).
3. Tests (edge/test/tools.test.ts, edge/test/steps.test.ts):
   - an unknown number (for example +919811111111) with no tickets: get_ticket_status without a number returns
     "not_registered" and the next text above; with ticket_number "VG-000001" it also returns "not_registered".
   - an unknown number that creates a complaint in this call and then asks for status gets "found".
   - the registered caller +919800000001 (Kavya) with no tickets still gets "none".
   - steps: "not_registered" maps to "wrap_up".

Run in edge/: `npx tsc --noEmit` and `npx tsx --test test/*.test.ts`; at the root `npx tsc --noEmit -p .` and
`npx tsx --test evals/test/*.test.ts`. All must pass.
