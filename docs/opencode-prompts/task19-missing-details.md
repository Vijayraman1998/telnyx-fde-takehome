# Task 19: missing details are not system errors

Run evals/runs/20261201-0128, installation-pincode-unknown: register_installation was called without `whatsapp` and
without `pincode`/`pincode_unknown`. The validation result said `installation_result: "error"` with a generic text, the
flow's "reported a system error" edge fired, and the bot told the caller the service system was down. The same
validation path ran in two other scenarios (the bot retried there).
Relative paths only; edit only `edge/src/**` and `edge/test/**`. Do not ship.

1. Validation failures of create_complaint and register_installation (and lookup_product, log_call, check_pincode)
   return result value "missing_details" (complaint_result / installation_result / product_route / call_logged /
   pincode_serviceable as applies), never "error". "error" stays only for real system failures.
2. The result carries `missing` (array of field names from the zod issues, e.g. ["whatsapp", "pincode"]) and `next`
   built from them: "Some details are missing: <spoken list, e.g. whether the number has WhatsApp, and the pincode or
   that the caller does not know it>. If the caller already said them, pass them; otherwise ask only for those, then
   call <tool> again." Map field names to plain phrases (whatsapp -> "whether this number has WhatsApp", pincode ->
   "the pincode, or pincode_unknown true if the caller does not know it", purchase_date -> "when they bought it",
   purchase_channel -> "where they bought it", area -> "the visit address", product_type -> "the product category",
   problem -> "the issue").
3. steps.ts maps "missing_details" to the step for the first missing field (ask_whatsapp, ask_purchase_place, ...)
   and never to log_and_close.
4. Tests: register_installation without whatsapp and pincode returns installation_result "missing_details", missing
   contains both, next mentions WhatsApp and pincode and does not contain "unavailable"; same for create_complaint;
   a real system error still returns "error".
Run in edge/: `npx tsc --noEmit` and `npx tsx --test test/*.test.ts`; at the root `npx tsc --noEmit -p .` and
`npx tsx scripts/push-assistant.ts --dry-run`. All must pass.
