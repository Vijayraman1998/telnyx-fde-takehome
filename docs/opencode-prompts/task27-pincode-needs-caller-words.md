# Task 27: check_pincode needs the caller's own words

Run evals/runs/20261201-1012, installation-pincode-unknown: the caller said only "Indiranagar, Bengaluru, behind the
100 Feet Road metro station" and never said a pincode. The bot called check_pincode with 560038, a pincode it guessed
from the area name. That pincode is not covered, so the bot refused the visit, and the caller never got a ticket.
check_pincode accepts any six digits, so nothing stops a guess. Fix it the way task 25 fixed purchase_channel: the tool
must carry the caller's own words, and the server checks the digits are in them.

Relative paths only. Edit only `edge/src/**`, `edge/test/**` and `scripts/push-assistant.ts`. Do not ship.

1. Schema (edge/src/tools/pincode.ts, edge/src/tools/index.ts, and the matching check_pincode definition in
   scripts/push-assistant.ts if it defines one). Add a required string `pincode_words`, described as: "the caller's
   exact words from this call in which they said the pincode, for example 'five six zero zero three four'. Never fill
   this from an area name." Add `pincode_words` to `required` next to `pincode`. Append to the check_pincode tool
   description: "Pass the caller's own words in pincode_words. Never work out a pincode from an area or landmark."

2. Digit matcher (edge/src/tools/pincode.ts). Export `pincodeDigitsFromWords(words: string): string`:
   - lower-case the words;
   - map the number words zero, oh, o, one, two, three, four, five, six, seven, eight, nine to their digits, and
     "double X" / "triple X" (X a digit or number word) to two or three of that digit;
   - keep digits already written as digits;
   - drop everything else, including spaces, hyphens and other words, and return the digit string.
   check_pincode passes only when `pincodeDigitsFromWords(pincode_words)` contains `pincode` as a substring.

3. Guard (edge/src/tools/pincode.ts, inside checkPincode, before the serviceability lookup). If the check fails, do not
   look up the pincode and do not change progress. Return:
   - pincode_serviceable "missing_details";
   - missing ["pincode_words"];
   - pincode_spoken "", area_spoken "", customer_first_name as today;
   - next: "The caller has not said this pincode in this call. Never work out a pincode from an area or landmark. Ask
     the caller for the six-digit pincode of the visit address. If they say they do not know it, tell them that is
     fine, do not call check_pincode, and register the visit with pincode_unknown true and their address or landmark."
   Confirm in edge/src/steps.ts that a check_pincode "missing_details" result keeps the caller in the current step and
   does not set pincode_ok or checked_pincode (the existing missing_details branch should already do this; change it
   only if it does not).

4. Tests (edge/test/tools.test.ts and, if needed, edge/test/steps.test.ts):
   - pincodeDigitsFromWords: "five six zero zero three four" -> "560034"; "560034" -> "560034"; "5 6 0 0 3 4" ->
     "560034"; "five six double oh three four" -> "560034"; "it is 560-034 sir" -> "560034";
     "Indiranagar, behind the 100 Feet Road metro" -> "100".
   - check_pincode with pincode 560038 and pincode_words "Indiranagar, Bengaluru, behind the 100 Feet Road metro
     station" returns missing_details with missing ["pincode_words"], and a later register_installation with pincode
     560038 still returns pincode_not_checked.
   - check_pincode with a covered pincode from seed PINCODES and its digits spoken as words returns "true".
   - check_pincode with an uncovered pincode said by the caller still returns "false".
   - register_installation with pincode_unknown true, an area and no pincode still registers, with address_to_confirm
     "true".
   Update any existing test that calls check_pincode without pincode_words.

Run in edge/: `npx tsc --noEmit` and `npx tsx --test test/*.test.ts`; at the root `npx tsc --noEmit -p .`,
`npx tsx --test evals/test/*.test.ts` and `npx tsx scripts/push-assistant.ts --dry-run`. All must pass. Afterwards run
`git checkout assistant/assistant.json` so the dry run's placeholder ids are not left in the working copy.
