# Task 33: the registered-claim eval check must not flag "not registered"

Run evals/runs/20261201-unreg, status-unregistered-caller: the assistant correctly said "this phone number is not
registered with V-Guard service". The deterministic check `registered_claim_grounded` in evals/correctness-checks.ts
treats every word "registered" as a claim that a complaint or installation was registered, so it failed this message.
Phrases such as "the number you registered with" or "your registered number" are not such claims either.

Relative paths only. Edit only `evals/correctness-checks.ts` and `evals/test/**`.

1. In the loop over assistant messages, count a message as a registration claim only if "registered" appears in it
   outside these non-claim phrases (case-insensitive): "not registered", "isn't registered", "is not registered",
   "unregistered", "registered number", "registered with", "number you registered", "number they registered",
   "was registered" when preceded within the sentence by "when". Simplest acceptable approach: remove those phrases from
   a copy of the text, then test the remainder with /\bregistered\b/i.
2. A message that follows a get_ticket_status result with ticket_result "not_registered" is never a registration
   claim.
3. Tests in evals/test/checks.test.ts:
   - "Rohan, this phone number is not registered with V-Guard service. Please call again from the phone number you
     registered with." after a not_registered result produces no registered_claim_grounded check;
   - "Your complaint is registered." with no create_complaint result still fails registered_claim_grounded;
   - "Your complaint is registered." after a create_complaint "created" result still passes.

Run at the root `npx tsc --noEmit -p .` and `npx tsx --test evals/test/*.test.ts`. Both must pass.
