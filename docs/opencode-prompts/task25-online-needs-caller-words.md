# Task 25: online installs need the caller's own words

Runs evals/runs/20261201-model-fix and 20261201-online-fix: in three of four installation calls the bot called
register_installation with purchase_channel "online" before asking where the product was bought. Online needs the
fewest fields, so the model takes it as a shortcut, and the caller gets no ticket. The prompt already says to ask and
wait. Enforce it on the server. Relative paths only; edit only `edge/src/**`, `edge/test/**`,
`scripts/push-assistant.ts`, `evals/test/**`. Do not ship; push-assistant only with `--dry-run`.

1. register_installation gets a new required string argument `purchase_place_words`, described as: "The caller's own
   words when asked where they bought it, for example 'from Amazon' or 'the Reliance Digital shop'. Ask the caller;
   never fill this in yourself." Keep it in the webhook body_parameters that push-assistant builds, so the existing
   schema-equality test still passes.
2. Guard (before the duplicate and online handling): when purchase_channel is "online", the words (lower-cased) must
   contain one of: online, amazon, flipkart, website, app, internet, ecommerce, e-commerce, meesho, jiomart, tata cliq,
   tatacliq, ordered. Otherwise return installation_result "missing_details", missing ["purchase_place_words"], and next:
   "You have not asked where the product was bought. Ask the caller whether they bought it online, from a store or
   from a canteen, wait for the answer, then call register_installation again with their own words in
   purchase_place_words." Create nothing.
   When purchase_place_words is missing or empty for any channel, return the same missing_details result.
3. Tests: online with words "from Amazon" -> online_order; online with words "last week" -> missing_details, nothing
   created; online with no words -> missing_details; store with words "a shop near my house" plus the other store fields
   -> registered. Update existing register_installation tests to pass suitable purchase_place_words.
Run in edge/: `npx tsc --noEmit` and `npx tsx --test test/*.test.ts`; at the root `npx tsc --noEmit -p .`,
`npx tsx --test evals/test/*.test.ts` and `npx tsx scripts/push-assistant.ts --dry-run`, then
`git checkout assistant/assistant.json`. All must pass.
