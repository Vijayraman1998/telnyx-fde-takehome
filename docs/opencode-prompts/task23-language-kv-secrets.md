# Task 23: other-language wording, KV idempotency, tokens from secrets

Relative paths only. Edit only `edge/src/**`, `edge/test/**`, `edge/telnyx-env.d.ts`, `evals/*.ts` and `evals/test/**`.
Do not ship.

1. Other-language wording (edge/src/tools/human.ts). Run evals/runs/20261201-final-check, english-only: the caller asked
   for Hindi and the bot also said "no agent is available right now", which is only for agent requests. Change the
   `other_language` next to exactly: "Say sorry, you can only understand English and cannot help in Hindi or any other
   language. Tell the caller someone from the service team will call them back, then say goodbye." Leave the
   `agent_request` next unchanged. Test: the other_language next contains "only understand English" and "call them
   back" and does not contain "agent".

2. KV idempotency for webhook actions (edge/src/run.ts, or a new edge/src/idempotency.ts). Telnyx may retry a webhook
   when it times out, and a retry must not create a second ticket or log. For create_complaint, register_installation
   and log_call:
   - Key: `idem:<conv>:<tool>:<sha256 hex of the args as JSON with sorted keys, after nulls and empty strings are
     dropped>`. Skip the cache when conv is "none".
   - Before running the tool, `env.KV.get(key)`. If it holds a value, return that stored JSON result unchanged and do
     not call the tool.
   - After the tool returns, store the result with `env.KV.put(key, JSON.stringify(result), { expirationTtl: 900 })`,
     but only when it created or logged something: complaint_result "created", installation_result "registered" or
     "online_order", call_logged "true".
   - Any KV error (get or put) is caught and ignored, and the tool runs normally.
   Tests with an in-memory fake KV: the same create_complaint twice in one conversation returns the same ticket and
   creates one ticket; a missing_details result is not stored; a KV that throws on get and put still creates the ticket.

3. Admin token from a secret (edge/src/config.ts, edge/src/index.ts, edge/telnyx-env.d.ts). Delete the hard-coded
   `ADMIN_TOKEN`. `POST /admin/reset` reads `env.ADMIN_TOKEN`; if it is unset or empty, return 503 with
   {"error": "Reset disabled"}; if the header does not match, return 401. Add `ADMIN_TOKEN?: string` and
   `DEBUG_TOKEN?: string` to Env in telnyx-env.d.ts. In evals/lib.ts, send `process.env.VGUARD_ADMIN_TOKEN` with no
   default, and throw a clear error if it is unset. Update evals/test/checks.test.ts to match.

4. Debug route (edge/src/index.ts, edge/src/capture.ts, evals/run-chat.ts). `GET /spike/debug` returns 401 unless
   `env.DEBUG_TOKEN` is set and the `x-debug-token` header matches it (an unset DEBUG_TOKEN now means closed, not open).
   evals/run-chat.ts sends `x-debug-token: process.env.VGUARD_DEBUG_TOKEN`. In capture.ts, also redact the headers
   `x-admin-token` and `x-debug-token`, and mask any phone number in captured bodies, not only +91 ones: any run of 10
   or more digits, optionally starting with +, keeps its last 4 digits, as in "+XXXXXXXX3210".
   Tests: debug route 401 with no DEBUG_TOKEN and with a wrong header, 200 with the right one; a +1 number in a captured
   body is masked.

Run in edge/: `npx tsc --noEmit` and `npx tsx --test test/*.test.ts`; at the root `npx tsc --noEmit -p .`,
`npx tsx --test evals/test/*.test.ts` and `npx tsx scripts/push-assistant.ts --dry-run`. All must pass. Afterwards run
`git checkout assistant/assistant.json` so the dry run's placeholder ids are not left in the working copy.
