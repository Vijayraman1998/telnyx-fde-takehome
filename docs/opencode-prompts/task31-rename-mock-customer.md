# Task 31: rename the mock customer Priya to Kavya

The assistant is now called Priya (assistant/prompts.md), so the mock customer on +919800000001 can no longer be Priya,
or callers would hear "Hi Priya, I'm Priya". Rename that customer to Kavya. Nothing else about her changes: same number,
address, pincode and products.

Relative paths only. Edit only `edge/src/seed.ts`, `edge/test/**` and `evals/test/**`. Do not ship.

1. edge/src/seed.ts: the customer on +919800000001 gets `first_name: "Kavya"`.
2. Tests: replace the name "Priya" with "Kavya" everywhere in edge/test/*.ts and evals/test/*.ts, including expected
   `next` texts such as "Greet Kavya by first name...". Change only the name.
3. Afterwards `git grep -n Priya -- edge evals/test` must print nothing.

Run in edge/: `npx tsc --noEmit` and `npx tsx --test test/*.test.ts`; at the root `npx tsc --noEmit -p .` and
`npx tsx --test evals/test/*.test.ts`. All must pass.
