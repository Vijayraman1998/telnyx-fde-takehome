# Task 13: fixes from the 30 Nov conversation review

Source: docs/reviews/2026-11-30-conversation-review.md. Do this after tasks 10-12 are in. Relative paths only; edit only
`edge/src/**`, `edge/test/**`, `scripts/push-assistant.ts`, `evals/*.ts` and `evals/test/**`. Do not ship and do not
run push-assistant without `--dry-run`.

1. One call, several tickets of the same type (edge/src/desk.ts `conversationTicket` and its callers in
   `createComplaint` / `bookInstallation`, plus edge/src/run.ts guards around lines 70-86). The "already created in this
   conversation" lookup must match the ticket type AND the product type. A second installation (or complaint) for a
   different product in the same call creates a new ticket; a retry for the same product still returns the existing one.
   Progress (`edge/src/steps.ts` Progress) keeps the latest complaint and booking as now; that is fine.
2. Installation pincode (edge/src/tools/booking.ts schema, edge/src/tools/index.ts inputSchema, and the
   book_installation body_parameters in scripts/push-assistant.ts): `pincode` becomes required (six digits). Description:
   "the six-digit pincode of the visit address; the caller's pincode on file if they chose that address". The existing
   guard (a pincode other than the one on file must have been checked by check_pincode in this conversation) stays.
3. Route by the current request after check_pincode (edge/src/steps.ts): add `current_request: "none" | "complaint" |
   "installation"` to Progress (default "none"). lookup_product sets "complaint"; get_slots (any result) sets
   "installation"; a created complaint or booked installation sets "none". In the check_pincode branch, use
   `current_request` instead of `progress.product`: complaint -> the existing confirm_and_register guidance;
   installation -> next_step "offer_slots" with next "Tell the caller the area is covered, then call get_slots with
   visit_place_confirmed true and the product."; none -> the existing ask_need guidance. Update fallbackStep the same way.
4. Store get_slots `booking_result` as a variable (scripts/push-assistant.ts MCP read-tool store mappings), so the
   `booking_result == "duplicate"` expression edges can fire.
5. Evals start from clean demo data (evals/run-chat.ts, evals/config.ts): before each scenario, POST
   `https://vguard-service-5b4caf94-e.telnyxcompute.com/admin/reset` with header `x-admin-token` from env
   `VGUARD_ADMIN_TOKEN` (default "demo-reset"); add `RESET_URL` to config.ts next to DEBUG_URL. A failed reset fails the
   scenario with a clear message. Also allow a combined `intent` value such as "installation, complaint, status" in
   evals/types.ts (make intent a string, or a list of the allowed values), so evals/scenarios/full-call-install-
   complaint-status.json validates.
6. Tests: two installations for different products in one conversation give two tickets; the same product twice gives
   one; book_installation without pincode is a validation error; check_pincode after get_slots gives offer_slots, after
   lookup_product gives confirm_and_register; the eval reset is called once per scenario (mock fetch).
   Run in edge/: `npx tsc --noEmit` and `npx tsx --test test/*.test.ts`; at the repo root `npx tsc --noEmit -p .`,
   `npx tsx --test evals/test/*.test.ts` and `npx tsx scripts/push-assistant.ts --dry-run`. All must pass.
7. `scripts/push-assistant.ts --dry-run` must not write `assistant/deployed.json` (it overwrote the real ids with
   placeholders). In dry-run mode write only `assistant/assistant.json`, `assistant/tools.json` and
   `assistant/mcp-server.json`.
