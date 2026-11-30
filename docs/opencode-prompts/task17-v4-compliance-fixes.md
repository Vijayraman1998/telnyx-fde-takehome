# Task 17: fixes from the v4 compliance review

Source: docs/reviews/2026-12-01-v4-compliance.md (read sections B and C). assistant/prompts.md is already updated for
B1, M2, M3 and M4 (N2 asks only the first name; no expression edges in N4a/N4e/N5a; online installs call
register_installation; N7 takes its wording from log_call's next). Relative paths only; edit only `edge/src/**`,
`edge/test/**`, `scripts/push-assistant.ts`, `evals/*.ts`, `evals/test/**`. Do not ship; push-assistant only with
`--dry-run`.

1. B1 (edge/src/tools/profile.ts): unknown caller `next` becomes "Ask only for the caller's first name. Do not ask for a
   pincode yet; for a complaint or installation the address question comes first in that step." Known-caller next
   unchanged.
2. M1 (edge/src/steps.ts, edge/src/tools/lookup.ts): `purchase_channel` and `whatsapp` in Progress are cleared when a
   complaint is created, an installation is registered (or online_order / duplicate), and when lookup_product starts a
   new complaint. lookup_product's next must always ask where the product was bought unless purchase_channel is set in
   the CURRENT request. Test: after an installation, a lookup_product next asks where it was bought.
3. M3 (edge/src/tools/booking.ts / register_installation schema, index.ts, push-assistant body_parameters): when
   `purchase_channel` is "online", only `product_type`, `product` and `purchase_channel` are needed; `whatsapp`,
   `area`, `pincode`, `purchase_date` are required only for store/canteen. Online returns installation_result
   "online_order" and creates nothing. Test both.
4. M4 (log_call: edge/src/tools/human.ts, index.ts, push-assistant): add required `reason_type` enum
   "agent_request" | "other_language" | "not_understood" | "overdue_ticket" | "other". Store each log in the actor
   permanently (new `call_logs` list: id, phone, conv_id, reason_type, reason, created_at) and keep `logged_reason` in
   progress. Return `call_logged: "true"` and a next per type:
   agent_request "Tell the caller no agent is available right now and that the call is logged, then close the call.";
   other_language "Tell the caller you can only understand English, that the call is logged and someone from the
   service team will get back to them soon, then close the call."; not_understood "Tell the caller you are having
   trouble understanding them and that the call is logged, then close the call."; overdue_ticket and other
   "Apologise briefly, tell the caller the call is logged and someone from the service team will get back to them
   soon, then close the call." Tests per type.
5. Complaint tickets get no invented visit window: createComplaint stores no visit_window; status for a ticket without a
   window says the service team will call to schedule the visit (seed tickets keep theirs).
6. Remove dead slot code (desk.ts slot state/methods, schedule.ts if unused, admin reset of slots) as long as all
   checks still pass.
7. Evals: the capture matcher (evals/lib.ts / run-chat.ts) must also match webhook action captures (path
   `/actions/<tool>`), so action calls stop giving false "missing capture" warnings. Remove `must_confirm_before` from
   evals/types.ts and any code using it. Make `intent` in types.ts accept a string.
8. Tests to add (edge/test or a root test as fits): the dry-run assistant.json N1 message equals the exact greeting in
   prompts.md; no tool description or next text, and no prompts.md text, contains "SMS", "slot", "service executive",
   "book_installation", "request_human", "get_slots", "http", "POST" or a URL; webhook body_parameters equal the edge
   inputSchemas for create_complaint, register_installation and log_call; a second complaint for a different product
   in the same conversation creates a second ticket and asks where it was bought.
Run in edge/: `npx tsc --noEmit` and `npx tsx --test test/*.test.ts`; at the root `npx tsc --noEmit -p .`,
`npx tsx --test evals/test/*.test.ts` and `npx tsx scripts/push-assistant.ts --dry-run`. All must pass.
