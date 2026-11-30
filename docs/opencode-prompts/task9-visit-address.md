# Task 9: confirm where the technician visits before offering slots

Problem (run 6, 30 Nov 2026): for a known caller the assistant called `check_pincode` with the pincode on file and
then `get_slots`, and offered slots without asking where the installation is. The caller might want it at another
address. Relative paths only; edit only `edge/src/**` and `edge/test/**`. Do not ship.

1. `get_slots` (edge/src/tools/slots.ts schema and edge/src/tools/index.ts inputSchema): add a required boolean
   `visit_place_confirmed`. Description of the tool becomes: "Use when the caller wants a new product installation,
   after they have told you where the technician should visit and that area is serviceable. Pass visit_place_confirmed
   true only if the caller said in this conversation where the visit should be. Offer no more than the three slots
   returned."
   If `visit_place_confirmed` is not true, return `{ slots: [], booking_result: "place_not_confirmed", next: "Before
   offering slots, ask the caller where the technician should visit: the address on file, if there is one, or
   somewhere else. If somewhere else, ask for the six-digit pincode and a nearby landmark, read the pincode back digit
   by digit and call check_pincode. Then call get_slots again." }` and do not read slots.
   A missing `visit_place_confirmed` must give this same result, not a validation error.
2. `get_caller_profile` known-caller `next` (edge/src/tools/profile.ts) becomes: "Greet <first name> by first name. If
   the caller has already said what they need, acknowledge it briefly and carry on with that; otherwise ask how you can
   help today. If a technician visit is needed, do not assume the address on file: ask whether to visit there or
   somewhere else."
3. `edge/src/steps.ts`: `get_slots` with `booking_result` "place_not_confirmed" maps to `next_step` "confirm_place"
   (add the value to the NextStep type) and passes the tool's `next` through.
4. Tests: get_slots without `visit_place_confirmed` and with false returns "place_not_confirmed" and no slots; with true
   returns slots as before. Update existing tests that call get_slots. Run in edge/: `npx tsc --noEmit` and
   `npx tsx --test test/*.test.ts`. Both must pass.
