# Task 8: tell the caller about the confirmation SMS

Business rule from Vijay (30 Nov 2026): when a complaint is registered or an installation is booked, the assistant tells
the caller that an SMS with the ticket number will be sent to the number they are calling from at the end of the call,
and that they can use it to change the visit timing if they need to. Relative paths only; edit only `edge/src/**` and
`edge/test/**`. Do not ship.

1. `edge/src/tools/complaint.ts`: when `complaint_result` is "created", `next` becomes:
   "Confirm that the complaint is registered, give the ticket number and visit window using the supplied spoken forms,
   and tell the caller that an SMS with the ticket number will be sent to the number they are calling from at the end of
   the call, where they can change the visit timing if needed. Then ask if they need anything else."
   The "duplicate" text stays as it is.
2. `edge/src/tools/booking.ts`: when the booking succeeds, `next` becomes:
   "Confirm the installation booking, give the ticket number and visit window using the supplied spoken forms, and tell
   the caller that an SMS with the ticket number will be sent to the number they are calling from at the end of the
   call, where they can change the visit timing if needed. Then ask if they need anything else."
   The slot-taken texts stay as they are.
3. Check `edge/src/steps.ts`: the wrap_up guidance for these two tools must pass the tool's `next` through unchanged
   (it uses `suppliedInstruction`); change nothing there unless it does not.
4. Tests: update any test that asserts the old texts, and add one test per tool asserting the created/booked `next`
   mentions "SMS" and "calling from", and the duplicate/slot-taken `next` does not mention "SMS".
   Run in edge/: `npx tsc --noEmit` and `npx tsx --test test/*.test.ts`. Both must pass.
