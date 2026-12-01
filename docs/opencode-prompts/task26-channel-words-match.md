# Task 26: purchase_place_words must match every channel

Run evals/runs/20261201-0950, installation-online: the bot never asked where the product was bought. It called
register_installation with purchase_channel "store" and purchase_place_words "new V-Guard water heater", and the task 25
guard let it through because it checks only online. Relative paths only; edit only `edge/src/**` and `edge/test/**`.
Do not ship.

1. In edge/src/tools/booking.ts, extend `purchasePlaceWordsGuard` so the lower-cased words must match the channel:
   - online: the existing ONLINE list.
   - store: one of store, shop, showroom, dealer, mall, market, outlet, retailer, electronics, reliance, croma,
     vijay sales, girias, sangeetha, poorvika, big bazaar, more, dmart, local.
   - canteen: one of canteen, csd, military, army, navy, air force, defence, defense.
   If they don't match, return the same missing_details result and next as today. Keep the check for missing or empty
   words.
2. Apply the same guard to create_complaint whenever purchase_channel is present. Add `purchase_place_words` to
   create_complaint as an optional string with the same description, and make it required whenever purchase_channel is
   given, including the push-assistant body_parameters so the schema-equality test passes. The next text names
   create_complaint instead of register_installation.
3. Tests: store with "new V-Guard water heater" -> missing_details; store with "a shop near my house" -> registered;
   canteen with "CSD canteen" -> registered; online with "the Croma store" -> missing_details; create_complaint store
   with "from the dealer" -> created, and with "it is a fan" -> missing_details. Update existing tests to pass suitable
   words.
Run in edge/: `npx tsc --noEmit` and `npx tsx --test test/*.test.ts`; at the root `npx tsc --noEmit -p .`,
`npx tsx --test evals/test/*.test.ts` and `npx tsx scripts/push-assistant.ts --dry-run`, then
`git checkout assistant/assistant.json`. All must pass. You may also edit `scripts/push-assistant.ts` and
`evals/test/**` for item 2.
