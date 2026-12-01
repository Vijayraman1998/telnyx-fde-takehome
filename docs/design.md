# V-Guard Service Line — design (draft for approval)

> **Historical document.** This is the original 27 Nov 2026 design, kept for the record. The build has moved on
> (no slots, SMS, read-back or live agents; one ServiceDesk actor; `register_installation` and `log_call`). The current
> system is described in the root [README](../README.md).

Status: DRAFT, 27 Nov 2026.

## 1. What and why

An **inbound voice assistant for V-Guard after-sales service**. A customer who owns or has just bought a V-Guard product
(voltage stabiliser, water heater, fan, inverter/battery, pump, solar heater) calls one number and can, without waiting
for an agent:

1. **Register a complaint** about a faulty product.
2. **Book an installation** for a newly bought product.
3. **Check the status** of an existing ticket or technician visit.

Anything else, or an upset caller, goes to a human (or a callback when no one is available).

Why this use case: appliance after-sales is a high-volume, repetitive inbound phone problem in India (peaks in summer for
fans/stabilisers and in winter for water heaters), it is concrete and easy to demo, and every required Telnyx primitive
has a natural job in it (section 6).

Brand: real brand name **V-Guard**, chosen by Vijay. This is an **unofficial demo, not affiliated with V-Guard**: the
greeting says so and the README says so. All customer, product, serial and ticket data is mock.

## 2. Goals, non-goals, anti-goals

Goals
- A phone-callable assistant handling the 3 intents end to end, with happy AND fallback paths.
- Every brief requirement met by a primitive that genuinely fits (no bolted-on parts).
- A live two-caller race on the last technician slot that shows why the slot ledger is an Actor.
- Evidence-driven observability: one trace ID per call across Function -> Actor -> MCP.

Non-goals
- Real V-Guard systems, real payments, real SMS (SMS stays behind a flag, off by default).
- Hindi TTS. Hinglish *understanding* only if the day-1 test passes; replies stay in English.
- Outbound calling, multi-assistant handoff, cloud storage.

Anti-goals (fail even if it "works")
- KV used as the ticket database or for counters.
- An Actor with no real concurrency reason.
- Strategy/rationale inside the bot's prompts. Prompts contain only what the agent needs on the call.
- The bot inventing a ticket number, date, price or warranty status not returned by a tool.

## 3. Intents

| Intent | Caller says (examples) | Handled by |
|---|---|---|
| `register_complaint` | "my geyser is not heating", "stabiliser keeps tripping", "fan making noise" | Complaint node |
| `book_installation` | "I bought a new water heater, need it installed" | Installation node |
| `ticket_status` | "where is my technician", "status of my complaint", "ticket number 4 5 1 2…" | Status node |
| `human` | "talk to a person", "agent", angry/repeated failure | Human node |
| `safety` (inside complaint) | "sparks", "burning smell", "shock", "smoke" | Safety speak node, priority ticket |
| out of scope | sales enquiry, dealer, unrelated | one polite line, then offer the 3 options or human |

## 4. Call flow

```
CALL IN
  Edge Function (dynamic variables) runs before the first word:
  caller phone -> is_registered, customer_first_name, product_count, open_ticket_count, pincode_serviceable, trace_id

N1 GREETING [speak]
  "Namaste, thank you for calling the V-Guard service line. This is an unofficial demo assistant,
   and this call is recorded for quality. "
  default -> N3 if is_registered == true, else N2         (expression edges)

N2 IDENTIFY CALLER [prompt]   tools: none
  Collect name, pincode, and which product the call is about.
  expression pincode_serviceable == false -> N9 NOT SERVICEABLE [speak]
  llm "The caller has given their name, pincode and product" -> N3

N3 HOW CAN I HELP [prompt]   tools: none   (append mode)
  Greets by first name if known; asks how it can help.
  llm "The caller reports a problem with a product they own"          -> N4
  llm "The caller wants a newly bought product installed"            -> N5
  llm "The caller asks about an existing complaint, ticket or visit" -> N6
  llm "The caller asks for a person, or is upset"                    -> N7

N4 COMPLAINT [prompt]   tools: lookup_product, create_complaint
  Identify the product (model or serial, or pick from products on file), get a one-line description of the fault.
  llm "The caller mentions sparks, burning smell, smoke or an electric shock" -> N4s SAFETY [speak] -> back to N4 (priority)
  expression warranty_status == "expired"         -> N4c CHARGES [speak]: "This product is out of warranty, so a visit
                                                      charge of {{visit_charge_spoken}} applies." -> N4 (confirm yes/no)
  expression complaint_result == "duplicate"      -> N8 READBACK [speak] existing ticket
  expression complaint_result == "created"        -> N8 READBACK [speak] new ticket
  expression telnyx_last_tool_status_code != "200" -> N10 TECH FALLBACK [speak]
  llm "The caller asks for a person"              -> N7

N5 INSTALLATION [prompt]   tools: get_slots, book_installation
  Confirm product and address pincode, offer up to 3 slots, book the one chosen.
  expression pincode_serviceable == false         -> N9 NOT SERVICEABLE [speak]
  expression booking_result == "slot_taken"       -> stays in N5, offers next slot ("that slot was just taken")
  expression booking_result == "booked"           -> N8 READBACK [speak] date, slot, ticket number
  expression telnyx_last_tool_status_code != "200" -> N10
  llm "The caller asks for a person"              -> N7

N6 STATUS [prompt]   tools: get_ticket_status
  Uses tickets on file for the caller's number; asks for the ticket number only if none or several.
  Reads status, technician visit date.
  expression ticket_overdue == true               -> N7 (apologise, escalate)
  llm "The caller wants to raise a new complaint" -> N4
  llm "The caller asks for a person"              -> N7

N7 HUMAN [prompt]   tools: create_callback
  expression agents_available == true -> TRANSFER [tool node]
  default (via callback tool result)  -> N11 CALLBACK [speak] "A service executive will call you back within 4 working hours."

N8 READBACK [speak]   "Your ticket number is {{ticket_spoken}}. {{visit_spoken}}" -> N12
N9 NOT SERVICEABLE [speak] -> N12      N10 TECH FALLBACK [speak] -> N11      N11 CALLBACK [speak] -> N12
N12 ANYTHING ELSE [prompt]   llm "The caller has another request" -> N3 ; llm "The caller is done" -> HANG UP [tool node]

Global safety net on every prompt node: expression telnyx_conversation_duration_secs >= 300 -> N7.
```

Design rules taken from the research guide (research/voice-prompt-best-practices.md):
- Split by phase, not by question. 7 working prompt nodes plus short fixed speak nodes.
- Fixed wording (disclosure, safety, charges, readback) is a speak node, never LLM text.
- Decisions on data are expression edges on tool results; LLM edges only for the caller's intent, worded as full
  sentences about the caller, positive phrasing only (no "never transfer" — it blocks transitions on calls).
- Each node enables only its own tools. Node instructions in `append` mode, 2–5 lines.
- Tools return spoken forms (`ticket_spoken` = "four five one two, seven seven", `visit_spoken` = "Tuesday, second
  December, between ten and twelve in the morning", `visit_charge_spoken` = "three hundred and fifty rupees"), so
  numbers are formatted in one place only.
- Max two re-prompts, then a fallback edge.

## 5. Prompts (shape only — final text written at build time)

Global instructions (on the assistant): who it is (V-Guard service line assistant), tone (warm, brief, Indian English),
spoken style (one or two short sentences per turn, one question at a time, no lists or symbols), listening (if unclear,
ask again once; do not guess), tools (say a short line like "let me check that" before a lookup; only speak values a
tool returned), privacy (only discuss tickets and products on the caller's own number), boundaries (service topics
only). No design rationale or demo commentary in any prompt.

## 6. Platform primitives — what each does here

| Primitive | Job in this bot | Why this primitive |
|---|---|---|
| **Conversation Workflow** | Nodes/edges above | multi-step, deterministic routing where data decides |
| **Dynamic-variables webhook (Edge Function)** | caller phone -> registered?, first name, product count, open tickets, pincode serviceable, agents available, trace_id | personalises the greeting and routes N1/N2/N5 before the first LLM turn |
| **MCP server (Edge Function)** | `lookup_product`, `create_complaint`, `get_slots`, `book_installation`, `get_ticket_status`, `create_callback` | tools scoped per node; results written to variables via `store_fields_as_variables` |
| **Actor `ServiceDay(pincode-date)`** | technician slot ledger for one service area on one day: `getSlots()`, `book(slot, ticketId)` | two callers can pick the same last slot at the same moment; the single-threaded read-check-write makes double-booking impossible. KV (last-write-wins, no compare-and-swap) cannot do this |
| **Actor `Customer(phone)`** | the customer's tickets: `createComplaint(product, fault)` returns the open ticket if one already exists for that product; `listTickets()` | a repeat caller (or two lines at once) must not create duplicate tickets: read-check-write on one customer |
| **KV** | `catalog-v1` (models, categories, warranty months, visit charges) cached with TTL; `pincodes-serviceable`; `ticket-idx-<id>` -> phone (lookup cache); flags `flag-same-day-slots`, `flag-agents-available`, `flag-paylink-sms` | cache + feature flags only; flipping a flag changes a path live without redeploy |
| **Mock system of record** | seed JSON bundled with the function: customers, products owned, serials, purchase dates | stands in for the brand's CRM; read-only |
| **Observability** | one JSON log line per webhook/tool call `{trace_id, call_control_id, caller_hash, node, tool, outcome, latency_ms}`; extra signal = trace_id carried Function -> Actor -> MCP, plus DV p95 vs the 1.5 s budget via `telnyx-edge metrics` | README answers "how would I know in a minute it's broken" |

Stretch (in if time): Actor alarm on `ServiceDay` the evening before to mark no-shows / reminder; KV flag demo
("same-day slots off during peak").

## 7. Where things live and how the dashboard gets them

- The assistant (instructions, voice, model, tools, MCP server link, `conversation_flow` nodes+edges, dynamic-variables
  webhook URL) is kept **as code** in `assistant/assistant.json` and pushed with the Assistants API
  (`PATCH /v2/ai/assistants/{id}`). It then appears in the portal: AI Assistants -> our assistant -> Workflow tab shows
  the graph, Integrations shows the MCP server, and Conversation History shows each call's transcript, the node behind
  each reply, and the webhook request/response/timing.
- Edge code: one `telnyx.toml` project with the dynamic-variables function, the MCP function and both Actors.
- AI Tests (portal) hold the path tests: happy complaint, duplicate complaint, out-of-warranty, safety, installation
  booked, slot taken, status found, status overdue, wrong/unknown caller, human request.

## 8. Approaches considered

| Approach | Verdict |
|---|---|
| Car workshop service booking | Close cousin; V-Guard version keeps the slot race and adds complaint + status intents. |
| **V-Guard appliance service line (chosen)** | Real Indian high-volume use case, 3 clear intents, natural Actor/KV/MCP split. |

## 9. Day-1 checks (could change the design)

1. MCP function can call the Actor bindings inside the same `telnyx.toml` project.
2. `store_fields_as_variables` values are visible to expression edges in time (they are evaluated before the next model
   turn). If not: use tool nodes, or LLM edges worded against the tool result.
3. Speak nodes interpolate `{{variables}}`.
4. DV webhook with an Actor read stays inside 1.5 s on a cold start (else raise timeout or serve from KV).
5. Transfer tool availability; Hinglish STT from an Indian phone; US vs +91 number for the panel.

## 10. Builder-check resolutions (27 Nov) — these override section 4 where they differ

1. **Stale variables / N4 loop.** Complaint is split into single-purpose nodes so no edge re-fires on its own output:
   N4a IDENTIFY PRODUCT [prompt, tool lookup_product] -> (expr warranty_status=="expired") N4c CHARGES [speak]
   -> N4d CONFIRM CHARGES [prompt, no tools: llm "agrees" -> N4e / llm "declines" -> N12]; (expr warranty_status=="active") -> N4e.
   N4e LOG FAULT [prompt, tool create_complaint] -> expr complaint_result -> N8 READBACK.
   Safety: llm edge from N4a/N4e "mentions sparks, burning smell, smoke or shock" -> N4s SAFETY [speak] -> N4e (not back),
   so it plays once. On N12 -> N3 loop-back, a tool node using `update_dynamic_variables` clears warranty_status,
   complaint_result, booking_result (day-1 check). Fallback if that tool can't clear: one request per call;
   N12 offers a callback or human for a second request.
2. **New callers.** N2 gets a `check_pincode` tool (reads the KV pincode list), which sets pincode_serviceable.
   Unknown callers may raise complaints and book installations: their `Customer(phone)` Actor is created on first write;
   product identified by model + purchase month, warranty computed from the catalogue.
3. **Human path.** N7 calls one tool `request_human` that reads the live KV flag and returns human_route =
   "transfer" | "callback" (and records the callback in the Customer Actor when no one is free). Edges branch on
   human_route. N10 TECH FALLBACK promises nothing: "I'm having trouble reaching our system. Please call again in a few
   minutes, or say 'agent' to be connected." The function still logs the failure.
4. **Priority.** `create_complaint` has a `safety_issue` boolean; N4e sets it when arriving from N4s (node instructions
   say so), and the server also flags it from fault-text keywords.
5. **Two-Actor write order (book_installation).** ServiceDay.book(slot, holdRef) first; then Customer.createInstallTicket;
   if ticket creation fails, ServiceDay.release(slot) (compensation) and return an error. Slot is the scarce resource,
   so it is claimed first.
6. **Demo setup.** Seed includes the demo phones as registered; pincode 560001 tomorrow has exactly one slot left for
   the race. An admin endpoint (shared secret) `POST /admin/reset-demo` restores seed state between rehearsals.
7. **Phone format.** Webhook receives E.164 (`+91…`/`+1…`); Actor names use the digits without `+`.
8. **Caller identity + trace ID into MCP (revised after research/model-tool-calling.md).** Telnyx MCP calls carry only
   `_meta.telnyx_conversation_id` — no caller number. The DV function mints a short-lived signed per-call token
   (caller phone + trace_id + expiry) and returns it encrypted in `encrypted_dynamic_variables.mcp_token`; the MCP server
   is attached with `api_key_ref: "{{mcp_token | mcp_enc_key}}"` and verifies the bearer token to learn caller + trace_id.
   Fallback: conversation_id -> caller via the Conversations API, cached in KV. The model never carries identity.
   Tool results: one `content[0].text` with compact JSON incl. a `say` line; assistant model GLM-5.2 (A/B vs Kimi-K2.6).
9. **Status privacy.** A ticket number that belongs to another phone gets no details: "I can only share updates with
   the number registered on that ticket. I can arrange a call back to that number." Overdue = visit date passed and
   ticket not closed, or open > 48 hours with no visit scheduled.
10. **Out of scope.** Handled in N3's prompt (one line, re-offer the three options). After a second off-topic turn,
    llm edge "The caller still needs help with something other than a complaint, installation or ticket status" -> N7.

## 11. What we ask, and how tickets are created

Grounded in V-Guard's own web forms (vguard.in/home/register-complaint and /home/product-installation, read 27 Nov):
complaint = name, OTP mobile, state/district/city/pincode/address, product, issue description (no serial/model);
installation = title, name, OTP mobile, alternate no., address + landmark, pincode, **serial no., model name, date of
purchase**, preferred language, dealer (optional). Voice adaptation: the caller's number replaces the OTP mobile
(caller ID; `telnyx_end_user_target_verified` noted), state/district/city come from the pincode, email and dealer are
dropped, and anything already on file is confirmed instead of asked.

### Complaint (N4a -> N4e), one question per turn
| # | Ask | Registered caller | New caller | Stored as |
|---|---|---|---|---|
| 1 | Which product? | "Is this about your water heater or your stabiliser?" (from file, max 3) | "Which V-Guard product is it, for example a fan, water heater or stabiliser?" | product_id / category |
| 2 | What's the problem? | "What's happening with it?" -> mapped to a problem code: not working, not heating/cooling, noise, leakage, tripping or error, sparks/smell/shock (-> safety) | same | problem_code + caller's words |
| 3 | (tool) warranty check | lookup_product -> warranty active/expired | model + purchase month -> computed | warranty_status |
| 4 | Charges consent (only if expired) | speak node, then "Shall I go ahead?" | same | charges_accepted |
| 5 | Where? | "Should the technician visit {{address_short}}?" | pincode (check_pincode) + area/landmark | visit_pincode, visit_area |
| 6 | Read back + confirm | "So that's a water heater that isn't heating, at Indiranagar. Shall I register it?" | same | — |
| 7 | (tool) create_complaint -> ticket | readback speak: ticket number in digit groups + "a technician will call you before visiting, within 48 hours" | same | ticket_id |

Ticket record (Customer Actor): `{ticket_id "C" + 6 digits, type complaint, product, problem_code, description,
safety_issue, warranty_status, charges_accepted, pincode, area, status open, created_at, sla_due_at (+48h)}`.
Duplicate rule: same phone + same product with an open complaint -> return the existing ticket.

### Installation (N5), one question per turn
| # | Ask | Notes | Stored as |
|---|---|---|---|
| 1 | Which product did you buy? | category, then "the model name printed on the box" | category, model_name |
| 2 | When did you buy it? | date spoken back with year | purchase_date |
| 3 | Serial number | "It's on a sticker on the box. You can read it out, or say skip and the technician will note it." Read back in groups of 3–4 | serial (optional) |
| 4 | Where? | confirm address on file, or pincode (check_pincode) + area/landmark | visit_pincode, visit_area |
| 5 | When? | get_slots -> "I have tomorrow 10 to 12, tomorrow 2 to 4, or Thursday 10 to 12. Which suits you?" | slot |
| 6 | Read back + confirm | product, date, slot, area | — |
| 7 | (tool) book_installation | ServiceDay.book -> Customer.createInstallTicket; "slot_taken" -> offer next | ticket_id "I" + 6 digits |

### Status (N6)
Tickets on the caller's number: one -> read status; several -> "Is this about your water heater complaint or your fan
installation?"; none -> ask for the ticket number (other-number rule in section 10.9). Spoken: status, technician
visit window, and the next step. Overdue -> apologise -> N7.

## 12. Left to the builder (OpenCode + Telnyx models)

TypeScript implementation details, tool JSON schemas, seed data contents, exact prompt wording within the rules above,
and test scripts. Claude reviews every change.

## 13. Review round 1 changes (30 Nov 2026) — override sections 4, 6, 9–11 where they differ

Three reviewers (FDE, voice flow, objectives/delivery) and a neutral adjudicator checked the design, plan and prompts.
Verdict: on track with fixes, no blockers. Prompt wording changes are already applied in `assistant/prompts.md` (v2).

### 13.1 Variable conventions
- All routing variables are strings. Defaults: `"pending"` for `pincode_serviceable`, `product_route`, `complaint_result`,
  `booking_result`, `ticket_result`, `human_route`; `"false"` for `is_registered`, `ticket_overdue`; `""` for spoken text.
  `"pending"` means no tool has answered yet, so no expression edge fires on node entry by accident.
- Failures route on server-set `*_result == "error"`. MCP tools return errors as normal content
  (`{"result":"error", ...}`), not `isError`, after one internal retry. `telnyx_last_tool_status_code` is not used
  (its value before any tool runs and after an MCP error is unknown: spike S2).

### 13.2 Flow changes
- Safety is detected by `lookup_product` (caller's words + server keywords) and returned in `product_route`
  (`safety_active` / `safety_expired` / `safety_unknown` / `active` / `expired` / `unknown` / `error`). N4a routes on
  expression edges only; the safety speak node is pushed three times (N4s/N4s2/N4s3) so each continues to the right next
  step. N4u (new) covers unknown warranty. `safety_issue` and `charges_accepted` are passed by the server, not the model.
- N5 is split into N5a (product, purchase date, pincode) and N5b (slots and booking). Serial number is dropped from the
  voice flow (optional tool field): a deliberate cut.
- N7 uses `instructions_mode: "replace"` (the deliberate append-vs-replace contrast) and has no duration or human edge.
  Every N7 outcome ends the call (N11 / N10h -> N13 goodbye -> hang up), which removes the N12 -> N7 -> N11 -> N12 loop.
- Duration edge is 420 s, only on the working nodes (N2, N3, N4a, N4d, N4e, N5a, N5b, N6).
- One request per call by default: N12 "another request" -> N7. The N12 reset loop-back to N3 is stretch (spike S6).
- N10 offers a service executive and goes to N12; N10h (new) covers `request_human` failure. N13 (new) is the goodbye.
- Status privacy (replaces §10.9): one line for both another number's ticket and "not found": "I can only share updates
  on tickets registered to the number you're calling from. Please call from that number and I'll help you then."
- N8 speaks `ticket_intro_spoken` first, so a duplicate says "you already have an open complaint" before the number.

### 13.3 Platform choices
- Caller identity into MCP (replaces §10.8 primary): `/dv` writes KV `conv-<conversation_id>` -> phone + trace_id
  (TTL 900 s); MCP reads it via `_meta.telnyx_conversation_id`. Fallback: Conversations API. The encrypted per-call
  token is stretch.
- MCP server: hand-rolled stateless JSON-RPC (initialize, tools/list, tools/call) with zod, written by OpenCode; no MCP SDK.
- KV holds only `pincodes-serviceable`, `cfg-capacity`, `flag-agents-available` and session keys `conv-<id>` /
  `trace-<caller_hash>`. Cut: `catalog-v1` (catalogue is bundled seed JSON), `ticket-idx`, the `agents_available` DV var.
- Logs carry `node_derived` (from the tool name, since the node is not in the request), stated honestly in the README.
- `@telnyx/edge-runtime` pinned to 0.16.1.

### 13.4 Spike checks (run on the day-1 live phone slice)
| # | Check | Fallback if it fails |
|---|---|---|
| S1 | Expression edges fire on node entry, incl. right after a speak node (N1 -> N2 edge 1) | LLM edge worded against `{{is_registered}}`; becomes a bug story |
| S2 | `telnyx_last_tool_status_code` before any tool and after an MCP error | never use it (default plan) |
| S3 | `store_fields_as_variables` stores `result:"error"` fields, visible to the next expression; string vs boolean | tool nodes for the error path |
| S4 | Speak nodes interpolate `{{var}}` | N4c, N4u, N8 become prompt nodes with "Say exactly: …" |
| S5 | A read tool's `say` is spoken before an expression edge moves on (N6 overdue -> N7) | N7 apology line repeats `{{status_spoken}}` first |
| S6 | A reset tool / `update_dynamic_variables` clears variables | keep N12 -> N7 |
| S7 | `assistant.initialization` conversation id equals MCP `_meta.telnyx_conversation_id` | Conversations API lookup cached in KV |
| S8 | Telnyx MCP client accepts stateless JSON-RPC (no SSE, no session id) | streamable HTTP after the official example's shape |
| S10 | Transfer tool node reaches a second phone | transfer -> N11; flag demo shows the route change in logs |
| S11 | Assistant idle/silence hang-up settings exist | documented known gap |
| S12 | +91 inbound number orderable without a KYC block in the window | demo on a US number, state what +91 needs |
| S13 | Hinglish STT from an Indian handset | no demo beat; say so |

### 13.5 Cut line
Must-have (every brief requirement): `/dv` with string vars, trace_id and KV conv keys; MCP on Edge with 7 tools; both
Actors; the full v2 node graph with the 420 s duration edge, human edge and a live `flag-agents-available` flip;
structured logs + trace_id + DV p95; `race.ts` + `/admin/reset-demo`; a US number; README, diagram, demo script,
decisions.md, opencode-log per task.
Stretch, in order: transfer to a second phone, up to 3 AI Tests, N12 reset loop-back, Ed25519 DV signature, multi-ticket
status, serial capture, `scripts/trace.ts`, encrypted per-call MCP token, Hinglish demo beat, ServiceDay alarm.
