# Task 20: overdue tickets must actually be logged

Run evals/runs/20261201-0153, status-overdue-escalation: get_ticket_status returned an overdue ticket whose `next` said
"...then say the call is logged...". The bot said the call was logged but never called log_call, so nothing was
recorded. Relative paths only; edit only `edge/src/**` and `edge/test/**`. Do not ship.

1. edge/src/tools/tickets.ts overdue `next`: "Apologise that the ticket is overdue and give the returned status and the
   visit window if one is supplied. Then call log_call with reason_type overdue_ticket and a one-line reason, and
   follow its next field." Do not tell the model to say the call is logged here.
2. steps.ts: an overdue ticket maps to next_step "log_and_close" (unchanged if already so).
3. Test: overdue next contains "call log_call" and does not contain "the call is logged"; after an overdue status,
   log_call with overdue_ticket returns call_logged "true".
Run in edge/: `npx tsc --noEmit` and `npx tsx --test test/*.test.ts`; at the root `npx tsc --noEmit -p .`. All must pass.
