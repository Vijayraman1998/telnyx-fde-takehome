# Task 2: V-Guard service backend on the edge function (MCP tools, DV webhook, state, logs)

Work only inside `edge/`. Read first: `edge/src/index.ts` (router, hand-rolled stateless JSON-RPC MCP at `POST /mcp`,
`/spike/*` routes), `edge/src/capture.ts`, `edge/src/counter.ts`, `edge/telnyx.toml`, `edge/telnyx-env.d.ts`, and
`assistant/prompts.md` (v3: the assistant follows each tool result's `next` field). Runtime: `@telnyx/edge-runtime`
0.16.1 (pin it to exactly `0.16.1` in `edge/package.json`). There is no `waitUntil`. KV takes about 1 s per call, the
Stateful Actor about 0.3 s. Do not run `telnyx-edge ship`.

This is an UNOFFICIAL DEMO with mock data. No real customer data.

## 1. Seed data: `edge/src/seed.ts` (bundled, typed constants)
- `PINCODES`: serviceable map pincode -> `area_spoken`. Include 560001 "M G Road, Bengaluru", 560034 "Koramangala,
  Bengaluru", 682017 "Kochi", 600040 "Anna Nagar, Chennai", 400076 "Powai, Mumbai", 110017 "Malviya Nagar, Delhi".
  Not serviceable: anything else (e.g. 799001).
- `CATALOG`: about 10 product types with `type` (fan, water heater, stabiliser, inverter, inverter battery, mixer
  grinder, air cooler, solar water heater, pump, wire), common caller words (`aliases`: "geyser" -> water heater,
  "stabilizer" spelling, etc.), `warranty_months`, and `visit_charge_rupees` (e.g. 350 for small appliances, 450 for
  water heaters and inverters).
- `CUSTOMERS` keyed by E.164 phone:
  - `+919800000001`: Priya, Koramangala 560034, address_short "near Forum Mall, Koramangala"; products: a ceiling fan
    "Sumo" bought 2026-03 (in warranty) and a water heater "Pebble Neo 15L" bought 2023-01 (expired).
  - `+919800000002`: not a customer (new caller).
  - `+919800000003`: Arjun, Kochi 682017, address_short "Panampilly Nagar, Kochi"; one stabiliser "VG 400" bought
    2025-08; an open complaint ticket that is overdue.
  - `+919800000004`: Meera, Anna Nagar 600040; an inverter "Prime 1100" bought 2026-10; an open installation ticket
    on schedule.
- `TICKETS`: the seeded tickets above with ids like `VG-482915` (6 digits), type complaint|installation, product,
  status, `visit_window` (ISO start/end), `overdue` flag, `phone`.

## 2. Spoken forms: `edge/src/spoken.ts` (pure functions, unit tested)
- `ticketSpoken("VG-482915")` -> "V G, four eight two, nine one five".
- `rupeesSpoken(350)` -> "three hundred and fifty rupees"; `rupeesSpoken(1450)` -> "one thousand four hundred and
  fifty rupees"; support up to 99,999 with Indian wording (`rupeesSpoken(125000)` -> "one lakh twenty-five thousand
  rupees").
- `visitSpoken(startIso, endIso)` in IST -> "Tuesday, the second of December, between ten in the morning and one in
  the afternoon".
- `pincodeSpoken("560034")` -> "five six zero zero three four".
Add `edge/test/spoken.test.ts` runnable with `npx tsx --test edge/test/*.test.ts` (node:test + assert). Install `tsx`
as a devDependency only.

## 3. State in the Stateful Actor
Replace the scaffold `Counter` with an actor class `ServiceDesk` (update `telnyx.toml` `[[actors]]` binding `DESK`,
type `ServiceDesk`, and `telnyx-env.d.ts`). One instance `idFromName("desk")` holds:
- created tickets (seed tickets are read from `seed.ts`; new ones stored in the actor),
- installation slot capacity: `takeSlot(slot_id)` is atomic, returns `{ ok: true }` once per remaining capacity and
  `{ ok: false }` after. Seed 6 slots over the next 3 working days (IST), 10:00–13:00 and 14:00–17:00, capacity 1 each
  (so a race on the last slot is visible),
- per-conversation session state `session(conv_id)`: last `lookup_product` result, `charges_accepted`.
Methods are async and return plain JSON. Keep `/spike/actor` working against the new actor (call a `ping()` method).
Add `POST /admin/reset` (header `x-admin-token` must equal the literal string in `edge/src/config.ts`
`ADMIN_TOKEN = "demo-reset"`; this is a demo) that resets created tickets, slot capacity and sessions.

## 4. Caller identity
Telnyx sends `params._meta` on every `tools/call`, configured as `{"conv": "<conversation id>", "caller": "<E.164>",
"node": "<active flow node id>"}`. Read caller and conversation from there. If `_meta` is missing, treat the caller as
unknown and use conv `"none"`.

## 5. MCP tools (stateless JSON-RPC, keep the existing handler shape; replace `echo`/`fail`)
Every tool result is ONE `content` item of type text holding a JSON object. Errors are normal results with the
`*_result`/route field set to "error", never JSON-RPC errors and never `isError`. Wrap each tool in try/catch and retry
the state call once. Every result has a `next` field: a short instruction to the assistant about what to do now
(an instruction, not a sentence to read out; e.g. "Tell the caller the visit is covered by warranty, then confirm where
the technician should visit."). Validate arguments with zod (add `zod` as a dependency); bad arguments return the
error result with a `next` asking the assistant to collect the missing detail.

1. `get_caller_profile()` (no args): `{ result: "known"|"new", first_name, products_on_file: [{ product_id, type,
   name_spoken, warranty: "active"|"expired" }], products_on_file_spoken, address_short, visit_pincode, next }`.
2. `check_pincode({ pincode: string 6 digits, first_name?: string })`: `{ pincode_serviceable: "true"|"false"|"error",
   pincode_spoken, area_spoken, customer_first_name, next }`.
3. `lookup_product({ product: string, problem: string, model?: string, purchase_month?: string "YYYY-MM" })`: match the
   caller's product to the profile's products first, else to the catalog via aliases. Warranty from purchase date
   ("unknown" if no date). Safety if the problem mentions any of: spark, smoke, burning smell, shock, fire, melting,
   leaking near wiring. Returns `{ product_route: "safety_active"|"safety_expired"|"safety_unknown"|"active"|"expired"|
   "unknown"|"error", safety_issue: "true"|"false", product_spoken, warranty_spoken, visit_charge_spoken, next }`.
   Store it in the session.
4. `create_complaint({ product: string, problem: string, area?: string, pincode?: string, charges_accepted: boolean })`:
   duplicate if the same phone has an open complaint for the same product type. Returns `{ complaint_result:
   "created"|"duplicate"|"error", ticket_id, ticket_spoken, visit_spoken, priority: "true"|"false", next }`. Visit window:
   next working day 10:00–13:00 IST (priority: same day 14:00–17:00 if before 12:00 IST, else next day 10:00).
5. `get_slots({ pincode?: string })`: up to three free slots `{ slots: [{ slot_id, spoken }], next }`.
6. `book_installation({ slot_id: string, product: string, model?: string })`: uses `takeSlot`. `{ booking_result:
   "booked"|"slot_taken"|"error", ticket_id, ticket_spoken, visit_spoken, other_slots, next }`.
7. `get_ticket_status({ ticket_number?: string })`: tickets for the caller's phone only. With a number that is not the
   caller's or does not exist, return `ticket_result: "none"` with the same `next` for both cases (instruction: explain
   you can only share tickets registered to the number they are calling from, and that they can call from that
   number). Results: `{ ticket_result: "found"|"several"|"none"|"error", tickets: [{ ticket_spoken, product_spoken,
   status_spoken, visit_spoken }], ticket_overdue: "true"|"false", next }`.
8. `request_human({ reason: string })`: reads KV `flag-agents-available` ("true"/"false", default "false" if missing,
   one KV read); returns `{ human_route: "transfer"|"callback"|"error", next }` (callback: tell the caller a service
   executive will call back on this number within four working hours).
Tool descriptions in `tools/list` must say when to use the tool, in one or two plain sentences. Include `inputSchema`.

## 6. DV webhook: `POST /dv`
Body is Telnyx's `assistant.initialization` event; caller at `data.payload.telnyx_end_user_target`, conversation at
`data.payload.telnyx_conversation_id`. Respond fast from bundled seed data (no KV, no actor) with `{ dynamic_variables:
{...} }`, all values strings: `is_registered`, `customer_first_name`, `products_on_file_spoken`, `address_short`,
`visit_pincode`, `trace_id` (random 8 hex chars), and the routing defaults `pincode_serviceable`, `product_route`,
`complaint_result`, `booking_result`, `ticket_result`, `human_route` = "pending", `ticket_overdue` = "false".
Keep `/spike/dv` as it is.

## 7. Logs and debug capture
- One structured JSON `console.log` line per request: `ts`, `route`, `rpc_method`, `tool`, `conv`, `node` (from
  `_meta.node`), `caller_hash` (first 8 hex of SHA-256 of the phone, never the phone), `outcome` (the result/route field
  value), `latency_ms`, `status`.
- Capture: for `/dv`, `/spike/dv` and `/mcp`, record the request AND the response (status, parsed body) and
  `duration_ms`, using `capture.ts`. Do NOT await the capture: start it after the response body is built, attach
  `.catch(() => {})`, and return the response. Add the conversation id to the record (`conv`) and make
  `GET /spike/debug` accept `conv=<id>` to filter. Raise the index to the last 200 records. Redact the caller phone in
  captured bodies to its last 4 digits (`+91******0001`).

## 8. Checks
- `npx tsc --noEmit` clean in `edge/`.
- `npx tsx --test edge/test/*.test.ts` passes. Add `edge/test/tools.test.ts` that calls the MCP handler in-process with
  a fake env (in-memory KV, in-memory actor stub) for: known caller profile, unknown caller, serviceable and
  unserviceable pincode, geyser in warranty vs expired water heater, a sparking fan routes to safety_active, duplicate
  complaint, slot race (second `takeSlot` on the same slot fails), ticket of another number returns "none", overdue
  ticket.
- Keep the file layout simple: `src/index.ts` (router), `src/mcp.ts` (JSON-RPC + tool registry), `src/tools/*.ts`,
  `src/dv.ts`, `src/seed.ts`, `src/spoken.ts`, `src/desk.ts` (actor), `src/capture.ts`, `src/config.ts`.
