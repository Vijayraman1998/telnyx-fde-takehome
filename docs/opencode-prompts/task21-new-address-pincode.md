# Task 21: a new address needs its own pincode; log-call wording

Run evals/runs/20261201-0153, installation-other-address: the caller said "not that one, my mother's flat on M G Road",
but the bot called check_pincode and register_installation with the pincode ON FILE (560034, Koramangala), so the ticket
paired the M G Road address with the wrong pincode. Relative paths only; edit only `edge/src/**` and `edge/test/**`.
Do not ship.

1. New-address guard (create_complaint and register_installation, store/canteen path): if `area` does NOT match the
   caller's address on file (use the same matcher task 18 added) and `pincode` equals the caller's pincode on file,
   return result "missing_details" with missing ["pincode"] and next: "The visit is at a new address, so the pincode on
   file does not apply. Ask the caller for the pincode of the new address, or pass pincode_unknown true if they do not
   know it, then call <tool> again." Create nothing. (An area matching the file address with the file pincode stays
   valid; a caller with no address on file is unaffected.)
2. log_call next texts: agent_request becomes "Tell the caller no agent is available right now, that the call is logged
   and someone from the service team will get back to them, then say goodbye." Every other reason_type next ends with
   "then say goodbye." instead of "then close the call."
3. Tests: new area + file pincode -> missing_details (both tools), nothing created; new area + checked new pincode ->
   created; file area + file pincode -> created; agent_request next mentions the service team and goodbye.
Run in edge/: `npx tsc --noEmit` and `npx tsx --test test/*.test.ts`; at the root `npx tsc --noEmit -p .` and
`npx tsx scripts/push-assistant.ts --dry-run`. All must pass.
