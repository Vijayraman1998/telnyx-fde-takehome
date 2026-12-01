# Task 28: pincode_unknown needs the caller's own words

Task 27 stops the bot from inventing a pincode. The other way round is still open: the bot could pass
`pincode_unknown: true` when the caller never said they do not know the pincode, which skips the pincode question and
creates a ticket with pincode 111111. Close it the same way tasks 25 and 27 did: the flag must carry the caller's own
words, and the server checks them.

Relative paths only. Edit only `edge/src/**`, `edge/test/**` and `scripts/push-assistant.ts`. Do not ship.

1. Schema (edge/src/tools/complaint.ts, edge/src/tools/booking.ts, edge/src/tools/index.ts and the matching
   create_complaint and register_installation definitions in scripts/push-assistant.ts). Add an optional string
   `pincode_unknown_words` to both actions, described as: "required when pincode_unknown is true: the caller's exact
   words from this call saying they do not know the pincode, for example 'I don't know the pincode'." Change the
   pincode_unknown description to end with: "Pass the caller's words in pincode_unknown_words."

2. Matcher (put it next to purchasePlaceWordsGuard, or in a new edge/src/tools/pincodeUnknown.ts). Export
   `pincodeUnknownWordsGuard(args, resultField: "complaint_result" | "installation_result"): JsonObject | null`.
   It applies only when `args.pincode_unknown === true`; otherwise it returns null. Lower-case
   `pincode_unknown_words`, and pass when it contains any of: "don't know", "dont know", "do not know", "not know",
   "no idea", "not sure", "don't remember", "dont remember", "do not remember", "can't remember", "cant remember",
   "forgot", "forget", "not aware", "unknown", "pata nahi", "pata nahin", "maloom nahi", "malum nahi", "yaad nahi".
   Otherwise (missing, empty or no match) return:
   - `[resultField]: "missing_details"`, missing ["pincode_unknown_words"];
   - next: "The caller has not said they do not know the pincode. Ask them for the six-digit pincode of the visit
     address. Only if they say they do not know it, call <tool> again with pincode_unknown true and their words in
     pincode_unknown_words." (<tool> is create_complaint or register_installation.)
   Create nothing.

3. Wiring (edge/src/run.ts actionPrerequisite, and inside the tools as task 25 did for purchase_place_words). Run the
   new guard for create_complaint, and for register_installation when purchase_channel is not "online", before
   pincodeGuard. Order for register_installation: purchasePlaceWordsGuard, then pincodeUnknownWordsGuard, then
   pincodeGuard. If the caller chose the address on file (withOnFilePincode fills the pincode), pincode_unknown is
   ignored as today, so the guard must not fire in that case either. In edge/src/steps.ts, a missing
   "pincode_unknown_words" maps to the same step as a missing "pincode".

4. Tests (edge/test/tools.test.ts, edge/test/steps.test.ts):
   - register_installation (store) with pincode_unknown true and no pincode_unknown_words -> missing_details,
     missing ["pincode_unknown_words"], no ticket.
   - same with pincode_unknown_words "Indiranagar, near the metro" -> missing_details, no ticket.
   - same with pincode_unknown_words "I don't know the pincode" -> registered, address_to_confirm "true".
   - same with "pata nahi" -> registered.
   - create_complaint with pincode_unknown true and no words -> missing_details, no ticket; with "not sure" ->
     created.
   - register_installation with purchase_channel online and pincode_unknown true without words -> still
     online_order (the guard does not apply online).
   - a caller on file who picks the address on file is unaffected.
   Update every existing test that passes pincode_unknown true so it also passes suitable pincode_unknown_words.

Run in edge/: `npx tsc --noEmit` and `npx tsx --test test/*.test.ts`; at the root `npx tsc --noEmit -p .`,
`npx tsx --test evals/test/*.test.ts` and `npx tsx scripts/push-assistant.ts --dry-run`. All must pass. Afterwards run
`git checkout assistant/assistant.json` so the dry run's placeholder ids are not left in the working copy.
