# Task 7: English only, no live agents (log and close)

Business rule from Vijay (30 Nov 2026): the line is English only, and no service executive is available to take calls.
When a caller asks for a person, an agent, customer care, a transfer, or another language, the assistant logs the call
and closes it. `assistant/prompts.md` already says this (global Language section, N7 "Log and close", N10). Bring the
code in line. Relative paths only; edit only `edge/src/**`, `edge/test/**` and `scripts/push-assistant.ts`. Do not ship.

1. `scripts/push-assistant.ts`: set `HUMAN_EDGE` to
   "The caller has asked to speak with a person, an agent or customer care, asked to be transferred, asked to talk in a
   language other than English, or could not be understood after two tries."
2. `request_human` (edge/src/tools/human.ts and its description in edge/src/tools/index.ts): never offers a transfer or
   a call-back time. It records the reason with the call (keep it in the conversation progress as `logged_reason`) and
   returns `{ human_route: "logged", next: "The call is logged. Tell the caller what happens next as your step
   instructions say, then close the call." }`. Remove the KV `flag-agents-available` read. Description: "Use to log the
   call with a one-line reason when the caller wants a person or a transfer, asks for another language, cannot be
   understood, or has a problem this line cannot solve on the call."
3. Every other `next` text that offers a service executive or a transfer (booking.ts, common.ts SYSTEM_ERROR_NEXT,
   profile.ts, slots.ts, tickets.ts, steps.ts) must instead say the call can be logged so someone gets back to the
   caller. Examples: overdue ticket -> "Apologise that the ticket is overdue, give the returned status and visit window,
   and tell the caller you will log the call so someone gets back to them." System error -> "Apologise that the service
   system is unavailable and suggest calling again in a few minutes; offer to log the call."
4. `next_step` value `connect_human` becomes `log_and_close` everywhere.
5. Update tests for the new texts and add one: request_human returns human_route "logged" and never mentions a transfer
   or call-back time. Run in edge/: `npx tsc --noEmit` and `npx tsx --test test/*.test.ts`; at the repo root
   `npx tsc --noEmit -p .` and `npx tsx scripts/push-assistant.ts --dry-run`.
