# V-Guard Service Line Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
>
> **Execution method for this project (fixed by the brief):** every code-writing step is done by **OpenCode running a Telnyx-hosted model** (`opencode run --model telnyx/<model> "<task prompt>"` inside the repo). Claude hands OpenCode one task at a time (the task text below is the prompt), then reviews the diff, runs the tests, and either accepts or sends a correction prompt. Claude does not write product code itself. Log every OpenCode run (model, prompt file, outcome) in `docs/opencode-log.md` — it feeds the "how Telnyx Inference was used" part of the demo.

**Goal:** A phone-callable V-Guard after-sales assistant (complaint, installation, ticket status) on Telnyx AI Assistants, with its backend on Telnyx Edge Compute (dynamic-variables function, MCP server, two Stateful Actors, KV).

**Architecture:** One `telnyx.toml` umbrella project in `edge/` holds the HTTP entry (`src/index.ts`) that routes `/dv` (dynamic-variables webhook), `/mcp` (MCP server, streamable HTTP), `/admin/reset-demo` and `/health`, plus the Actors `Customer` and `ServiceDay`. Pure domain logic lives in small modules with unit tests (vitest) that run without the platform. The assistant (prompts, nodes, edges, tools) lives as code in `assistant/assistant.json` and is pushed with `scripts/push-assistant.ts`.

**Tech Stack:** TypeScript, Node 22, `@telnyx/edge-runtime` 0.16.x, `@modelcontextprotocol/sdk` (streamable HTTP), `zod`, `vitest`, Telnyx Edge CLI v0.7.0, OpenCode + `@telnyx/opencode`.

**Spec:** `docs/design.md` (sections 10–11 override section 4 where they differ). Prompt rules: `research/voice-prompt-best-practices.md`.

## Global Constraints

- Brand: real name "V-Guard"; greeting and README state it is an unofficial demo, not affiliated with V-Guard. All data mock.
- Never name Vijay's employer or its clients anywhere in the repo.
- Bot prompts contain only what the agent needs on the call; no strategy, rationale or demo commentary.
- Prompt nodes use `instructions_mode: "append"`, 2–5 lines; LLM edge conditions are full sentences about the caller, positive phrasing only.
- Speak nodes for: greeting/disclosure, safety, charges, readback, not-serviceable, tech fallback, callback.
- Tools return spoken forms (`ticket_spoken`, `visit_spoken`, `visit_charge_spoken`, `purchase_date_spoken`); formatting happens only in `edge/src/domain/speech.ts`.
- DV response nested under `dynamic_variables`; DV must answer within 1500 ms.
- KV keys use only `a-z A-Z 0-9 - _ / = .` (no colons). KV never holds counters or tickets.
- Actor names: phone digits without `+` (`Customer`), `<pincode>-<YYYY-MM-DD>` (`ServiceDay`).
- Ticket ids: `C` + 6 digits (complaint), `I` + 6 digits (installation). Complaint SLA 48 h.
- Secrets only via `telnyx-edge secrets add` / `.env` (gitignored). Repo will be public.
- Every request logs one JSON line `{ts, trace_id, call_control_id, caller_hash, route, node, tool, outcome, latency_ms}`; `caller_hash` = first 12 hex of sha256(phone).

## Review Focus

1. Caller reaches status/complaint after looping back from N12 → stale `complaint_result`/`warranty_status` must not auto-route (cleared by `update_dynamic_variables` node; test in Task 9 path list).
2. Two concurrent `book` calls for the last slot → exactly one `booked`, one `slot_taken` (Task 4 concurrency test).
3. Same caller raises the same complaint twice (or from two lines at once) → one ticket, second call gets `duplicate` with the same id (Task 3 test).
4. Ticket number spoken by a caller that belongs to another phone → no details returned (Task 6 test).
5. DV webhook for an unknown or malformed number, or a KV miss → still returns valid nested `dynamic_variables` with `is_registered:false` within budget (Task 5 test).

---

### Task 0: Tooling and repo (no product code)

**Files:** Create `opencode.json`, `docs/opencode-log.md`, `README.md` (stub), git repo.

- [ ] Install OpenCode: `npm i -g opencode-ai` → `opencode --version` prints a version.
- [ ] In repo root: `opencode plugin @telnyx/opencode` → `opencode.json` lists `@telnyx/opencode` in `plugin`.
- [ ] Vijay runs `opencode auth login --provider telnyx --method "API Key"` himself → `opencode auth list` shows `telnyx`.
- [ ] Pick the coding model: `opencode run --model 'telnyx/moonshotai/Kimi-K2.6' 'Say hello in one sentence.'` and the same for `telnyx/zai-org/GLM-5.2`; record latency/quality in `docs/opencode-log.md`. Default coder = the better one; second model used for review prompts.
- [ ] `git init`, first commit (`.gitignore`, `.env.example`, `docs/`, `research/`, `opencode.json`).

### Task 1: Platform spike (needs the account upgrade)

**Files:** Create `edge/` via `telnyx-edge new-func --actor -l ts -n vguard-service`; `docs/spike-results.md`.

Answers the design's day-1 checks before real code. Each check = one tiny change shipped and observed.

- [ ] Scaffold; record the generated `telnyx.toml`, entry signature, and how a KV namespace binding is declared (`telnyx-edge types` output) in `docs/spike-results.md`.
- [ ] Ship; `curl https://<func-url>/health` → `200`.
- [ ] Function → Actor call: `/spike/actor` calls `env.CUSTOMER.idFromName("demo").ping()` → returns `"pong"`.
- [ ] KV put/get through the binding with `expirationTtl` → value round-trips.
- [ ] MCP over the fetch entry: minimal server with one `echo` tool; `npx @modelcontextprotocol/inspector` lists it. If the SDK's web-standard transport doesn't fit the umbrella entry, fall back to the official `examples/ts/mcp-server` Express shape as a second function and record the decision.
- [ ] Docker running → `telnyx-edge dev` boots locally on `127.0.0.1:8787` (or record that we test against the deployed URL only).
- [ ] Commit.

### Task 2: Domain modules + speech formatting

**Files:** Create `edge/src/domain/types.ts`, `edge/src/domain/speech.ts`, `edge/src/domain/catalog.ts`, `edge/src/data/seed.json`; Test `edge/test/speech.test.ts`, `edge/test/catalog.test.ts`.

**Interfaces — Produces:**
- `type Category = "water_heater" | "stabiliser" | "fan" | "inverter" | "pump" | "solar_water_heater"`
- `type ProblemCode = "not_working" | "not_heating_cooling" | "noise" | "leakage" | "tripping_error" | "safety"`
- `interface Ticket { ticketId: string; type: "complaint" | "installation"; productId?: string; category: Category; modelName?: string; serial?: string; problemCode?: ProblemCode; description?: string; safetyIssue: boolean; warrantyStatus?: "active" | "expired"; chargesAccepted?: boolean; pincode: string; area: string; slot?: string; status: "open" | "scheduled" | "closed"; createdAt: string; slaDueAt?: string; visitWindow?: string }`
- `speakTicket(id: string): string` — `"C482193"` → `"C, four eight two, one nine three"`
- `speakRupees(n: number): string` — Indian grouping in words: `350` → `"three hundred and fifty rupees"`, `125000` → `"one lakh twenty five thousand rupees"`
- `speakDate(iso: string): string` — `"2026-12-02"` → `"Wednesday, second December twenty twenty six"`
- `speakSlot(slot: "10-12" | "14-16" | "16-18"): string` — `"between ten and twelve in the morning"` etc.
- `warrantyStatus(category: Category, purchaseDate: string, today: string): "active" | "expired"` — warranty months from `catalog` (mock: water_heater 24, stabiliser 36, fan 24, inverter 24, pump 12, solar_water_heater 60)
- `visitCharge(category: Category): number` — mock: 350 for all except inverter/solar 500
- `seed.json`: `customers[]` `{phone, firstName, pincode, area, products[{productId, category, modelName, serial, purchaseDate}], tickets[]}` — 3 customers incl. Vijay's demo phones (filled in Task 10), one with an expired water heater, one with an open fan complaint, one with an overdue ticket; `serviceablePincodes: ["560001","560038","560095","110001","400001"]`.

- [ ] Write failing tests with the exact values above (plus `speakRupees(0)` throws, `speakTicket` rejects ids not matching `/^[CI]\d{6}$/`).
- [ ] Run `npx vitest run` → FAIL.
- [ ] OpenCode implements the modules.
- [ ] `npx vitest run` → PASS. Commit.

### Task 3: `Customer` Actor

**Files:** Create `edge/src/actors/customer.ts`; Test `edge/test/customer.test.ts` (uses `edge/test/fake-ctx.ts`, an in-memory `ctx.storage` with `get/put/delete/list`).

**Interfaces — Consumes:** Task 2 types. **Produces:**
- `class Customer extends StatefulActor<Env>`
- `createComplaint(input: { productId?: string; category: Category; problemCode: ProblemCode; description: string; safetyIssue: boolean; warrantyStatus: "active"|"expired"; chargesAccepted: boolean; pincode: string; area: string; nowIso: string }): Promise<{ result: "created" | "duplicate"; ticket: Ticket }>` — duplicate = an open complaint for the same `productId` (or same category when no productId).
- `createInstallTicket(input: { category: Category; modelName: string; serial?: string; purchaseDate: string; pincode: string; area: string; slot: string; date: string; nowIso: string }): Promise<Ticket>`
- `listTickets(): Promise<Ticket[]>`; `getTicket(id: string): Promise<Ticket | null>`
- `recordCallback(reason: string, nowIso: string): Promise<{ callbackId: string }>`
- `seed(data: SeedCustomer): Promise<void>`; `reset(): Promise<void>`
- Ticket id generation: 6 random digits, regenerate on collision within this customer.

- [ ] Failing tests: create → `created`; same again → `duplicate` with the same `ticketId`; `safetyIssue:true` stored; `slaDueAt` = created + 48 h; `Promise.all` of two `createComplaint` on one fake actor with a serialising fake → one `created`, one `duplicate`.
- [ ] FAIL → OpenCode implements → PASS. Commit.

### Task 4: `ServiceDay` Actor

**Files:** Create `edge/src/actors/service-day.ts`; Test `edge/test/service-day.test.ts`.

**Interfaces — Produces:**
- `class ServiceDay extends StatefulActor<Env>` named `<pincode>-<YYYY-MM-DD>`
- `getSlots(): Promise<Array<{ slot: "10-12"|"14-16"|"16-18"; free: number }>>` — capacity per window from KV `cfg-capacity` (default 2), demo override via `seed`.
- `book(slot: string, holdRef: string): Promise<{ result: "booked" | "slot_taken"; slot: string }>`
- `release(slot: string, holdRef: string): Promise<void>`
- `seed(capacity: Record<string, number>): Promise<void>`; `reset(): Promise<void>`

- [ ] Failing tests: capacity 1, two concurrent `book("10-12")` through the serialising fake → exactly one `booked`; `release` frees it; booking an unknown slot → `slot_taken`.
- [ ] FAIL → OpenCode implements → PASS. Commit.

### Task 5: Dynamic-variables webhook `/dv`

**Files:** Create `edge/src/routes/dv.ts`, `edge/src/lib/log.ts`, `edge/src/lib/signature.ts`, `edge/src/lib/kv.ts`; Test `edge/test/dv.test.ts`.

**Interfaces — Consumes:** Customer.listTickets, seed lookup. **Produces:**
- `handleDv(req: Request, env: Env, now: () => number): Promise<Response>`
- Response body: `{ dynamic_variables: { is_registered: boolean, customer_first_name: string, product_count: number, open_ticket_count: number, pincode_serviceable: boolean, agents_available: boolean, trace_id: string } }`
- Side effect: KV `trace-<caller_hash>` = trace_id, TTL 900 s.
- `verifyTelnyxSignature(rawBody: string, sigB64: string, ts: string, publicKeyB64: string): boolean` — Ed25519 over `"{ts}|{rawBody}"`; reject if `|now - ts| > 300 s`. Public key from secret `TELNYX_PUBLIC_KEY`.
- `logEvent(e: LogEvent): void` → one `console.log(JSON.stringify(...))` line.

- [ ] Failing tests: registered caller → nested vars with first name and counts; unknown `+15550001111` → `is_registered:false` and all keys present; bad signature → 403; flat-shape regression test asserts `body.dynamic_variables` exists; logs one line with `route:"dv"`.
- [ ] FAIL → OpenCode implements → PASS. Commit.

### Task 6: MCP server `/mcp` with 7 tools

**Files:** Create `edge/src/routes/mcp.ts`, `edge/src/tools/*.ts` (one file per tool); Test `edge/test/tools.test.ts`.

**Interfaces — Produces (tool name → input → output fields stored as variables):**
- `check_pincode({pincode})` → `{pincode_serviceable}`
- `lookup_product({product_hint?, model_name?, purchase_month?})` → `{product_id, category, warranty_status, visit_charge_spoken}`
- `create_complaint({product_id?, category, problem_code, description, safety_issue, charges_accepted, pincode?, area?})` → `{complaint_result: "created"|"duplicate", ticket_id, ticket_spoken, visit_spoken}`
- `get_slots({pincode, days?})` → `{slots_spoken, slots:[{date, slot}]}` (max 3 options)
- `book_installation({category, model_name, serial?, purchase_date, pincode, area, date, slot})` → `{booking_result: "booked"|"slot_taken", ticket_id?, ticket_spoken?, visit_spoken, next_slot_spoken?}` — order: `ServiceDay.book` → `Customer.createInstallTicket` → on failure `ServiceDay.release`.
- `get_ticket_status({ticket_id?})` → `{status_spoken, ticket_overdue}`; ticket of another phone → `{status_spoken: "I can only share updates with the number registered on that ticket.", ticket_overdue:false}`
- `request_human({reason})` → `{human_route: "transfer"|"callback"}` (reads KV `flag-agents-available`; records callback when "callback")
- Caller identity: from the MCP request's caller header/param found in Task 1; trace_id read from KV `trace-<caller_hash>`.
- Auth: `Authorization: Bearer <MCP_SHARED_SECRET>`; `/health` open.

- [ ] Failing tests per tool (happy + one negative each, incl. Review Focus 2, 3, 4) calling the tool handlers directly with fake actors.
- [ ] FAIL → OpenCode implements → PASS. Then ship and list tools with MCP Inspector against the live URL. Commit.

### Task 7: Admin reset + observability

**Files:** Create `edge/src/routes/admin.ts`, `scripts/race.ts`, `scripts/trace.ts`; Test `edge/test/admin.test.ts`.

- `POST /admin/reset-demo` (Bearer `ADMIN_SECRET`) → reseeds both Actors from `seed.json`, sets `560001-<tomorrow>` capacity `{ "10-12": 1, "14-16": 0, "16-18": 0 }`.
- `scripts/race.ts <base-url>`: fires two concurrent `book_installation` MCP calls for the last slot; prints both results (expect one `booked`, one `slot_taken`).
- `scripts/trace.ts <trace_id>`: runs `telnyx-edge logs vguard-service --json --since 1h` and `telnyx-edge actors logs ...`, filters by trace_id, prints the call's timeline.
- [ ] Failing test for reset auth (401 without secret) and reseed → PASS after OpenCode. Run `race.ts` against the live URL → one booked, one slot_taken. Commit.

### Task 8: Assistant as code

**Files:** Create `assistant/assistant.json`, `assistant/prompts/*.md` (global + one per prompt node), `scripts/push-assistant.ts`.

- `assistant.json`: model (chosen in Task 1 test calls), voice, global instructions (from `prompts/global.md`), `dynamic_variables_webhook_url` = `<func>/dv`, `dynamic_variables_webhook_timeout_ms: 3000`, MCP server attached with `allowed_tools`, `conversation_flow` exactly as design §4 + §10 + §11 (node ids N1…N12, N4a/N4c/N4d/N4e/N4s), each prompt node `instructions_mode:"append"` and its own tools only; every prompt node has the human edge and `telnyx_conversation_duration_secs >= 300` edge.
- `push-assistant.ts`: creates the MCP server (`POST /v2/ai/mcp_servers`) if missing, creates or `PATCH`es the assistant, prints its id and portal link. Reads `TELNYX_API_KEY` from `.env`.
- [ ] Claude reviews every prompt against the research checklist (no strategy text, spoken style, positive routing).
- [ ] Push → portal Workflow tab shows the graph. Commit.

### Task 9: Phone number + path testing

- [ ] Vijay buys a number in the portal (US unless +91 is cleared) and assigns it to the assistant.
- [ ] Call every path and tick it in `docs/test-matrix.md`: happy complaint, duplicate complaint, expired warranty + accept, expired + decline, safety, new caller unserviceable pincode, installation booked, slot taken (race with two phones), status single, status multiple, status other-number, overdue → human, out-of-scope ×2 → human, loop-back second request (Review Focus 1), 5-minute duration edge.
- [ ] Each failure: find it in Conversation History + `scripts/trace.ts`, fix via OpenCode, re-test; write the best one up as the demo bug in `docs/debugging-story.md` with log evidence.
- [ ] Create AI Tests in the portal for the main paths.

### Task 10: Docs and submission

**Files:** `README.md`, `docs/demo-script.md`, `docs/decisions.md`, `docs/architecture.md` (diagram).

- [ ] README: what it is + unofficial-demo note, phone number, live URLs, architecture diagram, setup, how to test, "know in a minute it's broken" (metrics p95/error rate → `logs --tail` filtered on `outcome:"error"` → Conversation History DV timing), OpenCode + Telnyx models used.
- [ ] Decision log: Function vs Actor vs KV per piece of state; LLM vs expression edges; append vs replace; tool scoping; hardest bug.
- [ ] Demo script 8–10 min; walkthrough 7–10 min; Q&A prep.
- [ ] Public GitHub repo (Vijay approves making it public) → submission email to Hien drafted for Vijay's approval.

---

## Revision after review round 1 (30 Nov 2026) — overrides the task order and details above

Read `docs/design.md` §13 first. Changes:

- **Day 1:** Task 1 spike (trimmed to what the slice needs) + **Task 1b: Thin phone slice** — buy a US number; minimal
  `/dv` (string vars, first name, trace_id, KV `conv-<conversation_id>`); hand-rolled MCP with `get_ticket_status` on
  seeded JSON; minimal `scripts/push-assistant.ts` pushing N1 -> N2 -> N3 -> N6 -> N12 -> N13; one real call. Run spike
  checks S1–S8 and S11 on it; write `docs/spike-results.md`.
- **Day 2:** Tasks 2, 3, 4, 5, 6, 7 (reset-demo + race.ts), 8 (full v2 graph).
- **Day 3 a.m.:** Task 9 test calls T0–T16, results in `docs/test-matrix.md`.
- **Day 3 p.m.:** Task 10 docs, then stretch items in cut-line order.
- Tech stack: no `@modelcontextprotocol/sdk`; hand-rolled stateless JSON-RPC + zod (OpenCode writes it).
- Task 5: all DV variables are strings; unknown callers get `is_registered:"false"`, `pincode_serviceable:"pending"`;
  drop `agents_available`; write KV `conv-<conversation_id>`. Ed25519 check moves to stretch.
- Task 6: output fields per `assistant/prompts.md` v2 (`product_route`, `safety_issue`, `ticket_intro_spoken`,
  `ticket_result`, `*_result:"error"`); errors as normal content, not `isError`; one internal retry; one privacy line for
  "not found" and "other number"; write tools return no `say`; `check_pincode` takes `first_name?` and echoes
  `customer_first_name`.
- Task 7: `trace.ts` is stretch (README one-liner instead).
- Task 8: N7 `replace`; 420 s duration edge on the listed nodes; idle/silence per S11; N4s pushed three times.
- Task 9: AI Tests are stretch, at most 3.
- Task 10: README edge-value paragraph with measured numbers, honest `node_derived`, non-affiliation + "mock" labels;
  decisions.md covers append vs replace, not-a-template statement, prompted filler, serial cut, MCP handler choice,
  commercial + DPDP talking points; neutral public repo name; pre-publish grep for private names.
- Every task adds an entry to `docs/opencode-log.md`.

### Test calls once live (T0–T16, in order)
T0 DV smoke (curl registered/unknown/malformed, then a real call; nested string vars, <1.5 s cold) · T1 thin slice,
registered caller (greeting by name, no name question) · T2 happy complaint in warranty · T3 duplicate complaint ·
T4 installation + live race (`race.ts` takes the last slot first) · T5 out of warranty accept / decline · T6 new caller,
purchase month unknown (N4u) · T7 safety in and out of warranty (plays once) · T8 new caller unserviceable then
serviceable pincode · T9 status: own, overdue, another number's, nonexistent (same privacy line) · T10 human at N3 and
"yes" at N10, flag flip live · T11 forced MCP and `request_human` errors · T12 off-topic twice · T13 past 420 s at N5b
plus a second request at N12 (no loop, no stale routing) · T14 silence after greeting · T15 Hinglish from an Indian
handset · T16 first-audio latency and DV p95 from an Indian handset.
