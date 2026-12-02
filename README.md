# Priya: a V-Guard after-sales voice assistant on Telnyx

Priya answers a consumer-electronics service line. A caller can register a complaint about a product, register an
installation for a new product, or check the status of their tickets. If they ask for a person, ask for another
language, or cannot be understood, Priya logs the call and closes it politely.

> This is an unofficial demo built for a take-home exercise. It is not affiliated with V-Guard. All customers, tickets
> and phone numbers are mock data. Product names come from the public V-Guard catalogue (`docs/products.md`).

| | |
|---|---|
| Phone number | Not attached yet: the account's challenge credit ran out before the number could be bought (see [Cost](#cost-where-the-credit-went)) |
| Assistant | `assistant-c0489076-18fe-4b5d-8399-5dfffe6e176a` |
| Edge function | `https://vguard-service-5b4caf94-e.telnyxcompute.com` (`/health` returns `{"ok":true}`) |
| Sample transcripts | [`evals/sample-run/`](evals/sample-run/) |

## Architecture

```mermaid
flowchart LR
  caller((Caller)) -->|phone call| asst[Telnyx AI Assistant<br/>Conversation Workflow<br/>12 nodes]
  asst -->|call start| dv[/POST /dv<br/>dynamic variables/]
  asst -->|read tools| mcp[/POST /mcp<br/>MCP server/]
  asst -->|action tools| act[/POST /actions/*<br/>webhooks/]
  subgraph edge[Telnyx Edge Compute: vguard-service]
    dv
    mcp --> run[guarded tool runner]
    act --> idem{KV<br/>idempotency}
    idem --> run
    run --> desk[(ServiceDesk Actor<br/>tickets, call logs,<br/>per-call progress)]
  end
```

Everything server-side is one Edge Compute function (`edge/`), shipped with `telnyx-edge ship`.

| Piece | What it does | Where |
|---|---|---|
| Conversation Workflow | 11 prompt nodes and 1 speak node. Expression edges route on dynamic variables such as `is_registered`, and LLM edges route on the caller's intent. | `assistant/prompts.md` (source), `assistant/assistant.json` (generated) |
| Dynamic variables webhook | Runs at call start and returns the caller's first name, products on file, address and pincode from the calling number. Routing uses `is_registered`. | `edge/src/dv.ts` |
| MCP server | Four read tools: `get_caller_profile`, `check_pincode`, `lookup_product`, `get_ticket_status`. | `edge/src/mcp.ts`, `edge/src/tools/` |
| Webhook action tools | Three write tools: `create_complaint`, `register_installation`, `log_call`. Their schemas use enums for `product_type`, `purchase_channel` and `reason_type`. An online install also needs the caller's own words in `purchase_place_words`, so the model can't skip asking where the product was bought. | `edge/src/tools/`, `assistant/tools.json` |
| Actor | `ServiceDesk` owns tickets, call logs and per-conversation progress. Every ticket creation is a read-modify-write that checks for duplicates first. | `edge/src/desk.ts` |
| KV | Idempotency cache for the action webhooks. A retried webhook returns the stored result instead of creating a second ticket or log. Entries expire after 15 minutes. | `edge/src/run.ts` |

### Why the server, not the prompt, decides the order

Every tool result carries a `next` field that tells the model what to say or ask next. The runner (`edge/src/run.ts`)
also refuses out-of-order writes. For example, it returns `missing_details` when a new address arrives with the pincode
on file. It returns `duplicate` for a second installation of the same product. It turns away a complaint routed to the
installation tool, and it won't log an overdue escalation before the status was read. Prompts stay short and
caller-facing, and the rules that must never break live in tested code.

### Why one Actor instance

Ticket numbers and duplicate checks need one consistent view, so the demo uses a single `ServiceDesk` instance
(`idFromName("desk")`). At demo scale this is simple and correct. In production I would key the actor by calling
number (`idFromName(phone)`), so each caller's tickets and call logs live in their own actor. Ticket numbers would get a
per-actor prefix, so they stay unique without a global lock.

## Call flows

- **Complaint:**
  1. Confirm the visit address (on file, or a new one with its pincode).
  2. Product and issue.
  3. Where it was bought (online, store or canteen).
  4. WhatsApp updates, yes or no.
  5. Create the ticket.
  6. Read the ticket number and the charge note, then ask whether there is anything else.
- **Installation:**
  1. Confirm the visit address.
  2. Product.
  3. Where it was bought. For an online order, Priya creates no ticket and says the seller's technician will visit.
  4. Purchase date.
  5. WhatsApp updates.
  6. Register the installation and read the ticket number.
- **Status:** Priya lists every ticket on the calling number, asks which one, and reads its status. An overdue ticket
  is apologised for and escalated through `log_call`.
- **Charge notes, said word for word:**
  - In warranty: no charges.
  - Out of warranty: a visit charge of ₹279, and the technician quotes any repair charges.
  - Unknown warranty: both halves.
- **Unknown pincode:** Priya says that is fine, takes a landmark instead, and registers the ticket with pincode 111111
  and `address_to_confirm`, so the team calls back to confirm the location.
- **Log and close:**
  - A request for an agent gets "no agent is available right now".
  - A request for another language gets "I can only understand English".
  - Either way Priya logs the call, says someone from the service team will call back, and says goodbye.

Mock callers for testing are in `edge/src/seed.ts`:
- Kavya, +919800000001, Koramangala, with a fan in warranty;
- Rahul, +919800000003, Kochi, with an overdue stabiliser complaint;
- Meera, +919800000004, Chennai, with an inverter installation on track.

Any other number is treated as a new caller.

## Observability: knowing within a minute that it is broken

1. **Is it up?** Run `curl https://vguard-service-5b4caf94-e.telnyxcompute.com/health`.
2. **Is it failing?** Run `telnyx-edge logs vguard-service`. Every request writes one JSON line with:
   - `route`, `tool`, `conv`, `node`;
   - `caller_hash`, a SHA-256 hash, never the number;
   - `outcome`, `guard`, `latency_ms`, `status`.

   A burst of `"outcome":"error"` lines, or a `guard` value repeating on one `conv`, is the alarm.
3. **Is it slow?** `telnyx-edge metrics vguard-service` shows p95 latency. The dynamic-variables webhook has a 1.5 s
   timeout, so it reads only bundled data and never calls the actor.
4. **What happened on this call?** `GET /spike/debug?conv=<conversation id>` returns the redacted requests and
   responses for one conversation, in order. It needs the `x-debug-token` secret. Phone numbers keep only their last
   four digits.
5. **Did behaviour regress?** `npx tsx evals/run-all.ts` replays all 18 scenarios against the live assistant over the
   chat API, with a simulated caller. A correctness judge (Kimi-K3.1-Pro) checks each transcript against the
   scenario's rules, and a naturalness judge (MiniMax) scores how it sounds.

## Evals

Each scenario in `evals/scenarios/` defines a caller persona, the facts the caller knows, and the tool calls and
wording that must happen. `evals/run-all.ts` resets the demo state, runs every scenario, pairs each assistant turn
with the server captures, and writes a report plus one timeline per scenario. The latest curated run is in
[`evals/sample-run/`](evals/sample-run/). It was recorded on 1 Dec before tasks 27 to 33 and before the eighteenth scenario was added. It passes 11 of 17 scenarios on strict correctness, and its README
explains each failure honestly, including one real defect: the model can invent a pincode the caller never gave.

## Setup and deploy

You need Node 20+, the `telnyx-edge` CLI, and a Telnyx API key in `.env` as `TELNYX_API_KEY` (the file is gitignored).

```sh
npm install && (cd edge && npm install)
cd edge && npx tsc --noEmit && npx tsx --test test/*.test.ts && cd ..
telnyx-edge secrets add ADMIN_TOKEN <random>        # enables POST /admin/reset
telnyx-edge secrets add DEBUG_TOKEN <random>        # enables GET /spike/debug
(cd edge && telnyx-edge ship)
npx tsx scripts/push-assistant.ts                   # creates/updates tools, MCP server and the assistant
VGUARD_ADMIN_TOKEN=... VGUARD_DEBUG_TOKEN=... npx tsx evals/run-all.ts
```

`scripts/push-assistant.ts` parses `assistant/prompts.md` and attaches the action tools to every step except the
greeting and goodbye. It then writes the result to the Telnyx API and records the ids in `assistant/deployed.json`.
Use `--dry-run` to only generate `assistant/assistant.json`.

## How this was built

The product code under `edge/`, `scripts/` and `evals/` was written by OpenCode with Telnyx-hosted models, mostly
Kimi-K3.1-Pro, with GLM-5.3 for some fixes. Each change started from a written task prompt; all 34 (tasks 1 to 33, plus a follow-up 1b) are in
`docs/opencode-prompts/`. `docs/opencode-log.md` records what each run did and what was accepted.

Claude (Anthropic) worked as architect and reviewer:
- wrote those task prompts, the assistant prompts in `assistant/prompts.md`, the eval scenarios and these docs;
- reviewed each diff and ran the evals;
- made the commits, which is why they carry a Claude co-author line.

## Cost: where the credit went

The challenge credit was used up on 1 Dec 2026; the account balance is now -$0.28. These figures come from the Telnyx
usage reports API (`GET /v2/usage_reports`, product `inference`, record type `inference`, 25 Nov to 1 Dec 2026).

![Telnyx Inference cost by model](docs/cost/cost-dashboard.svg)

An interactive version with hover details and a table view is in
[`docs/cost/cost-dashboard.html`](docs/cost/cost-dashboard.html) (download and open it in a browser).

| Model | Cost (USD) | Calls | Completion tokens | Used for |
|---|---:|---:|---:|---|
| moonshotai/Kimi-K3.1-Pro | **50.68** (92%) | 1,588 | 1,448,869 | OpenCode writing the code (33 tasks and their resumes) and the eval correctness judge |
| openai/gpt-5.4-mini | 2.67 | 2,535 | 148,431 | The assistant's replies in chat evals and test calls |
| zai-org/GLM-5.3 | 1.00 | 1,247 | 202,343 | The simulated caller in the evals, and some OpenCode fixes |
| meta-llama/Llama-3.3-70B-Instruct | 0.41 | 1,584 | 154,451 | Post-call insights that Telnyx runs after every conversation |
| MiniMaxAI/MiniMax-M3-MXFP8 | 0.11 | 136 | 80,594 | The eval naturalness judge |
| Other models (single tests) | 0.01 | 28 | 9,535 | One-off checks while choosing models |
| **Total inference** | **54.89** | **7,118** | **2,044,223** | |

| Day | Inference cost (USD) | Calls |
|---|---:|---:|
| 30 Nov 2026 (main build) | 41.58 | 4,038 |
| 1 Dec 2026 (fixes and eval runs) | 13.31 | 3,079 |

Outside inference, AI voice assistant minutes cost $0.40 (398 seconds) and text-to-speech was free.

**By activity: building the code versus running the simulation (estimate).** The usage report can't separate OpenCode
from the eval correctness judge, because both called Kimi-K3.1-Pro with the same key. The judge makes one call per
scenario it scores, and the eval reports show about 150 judgments (141 in the saved reports, plus re-judging), at about
$0.032 per Kimi call. The same method matches the naturalness judge: 136 MiniMax calls for its 125-plus judgments.

| Activity | What it covers | Cost (USD) | Share |
|---|---|---:|---:|
| **OpenCode: writing the code** | Kimi-K3.1-Pro calls not made by the judge (33 tasks and their resumes), plus a few GLM-5.3 fixes and one-off model checks | **≈ 45.9** | **≈ 83%** |
| **Simulation: the eval runs** | | **≈ 9.1** | **≈ 17%** |
| &nbsp;&nbsp;Correctness judge | Kimi-K3.1-Pro, about 150 judgments | ≈ 4.8 | |
| &nbsp;&nbsp;The assistant answering | gpt-5.4-mini replies in the simulated conversations | 2.76 | |
| &nbsp;&nbsp;Simulated caller | GLM-5.3 playing each caller persona | 0.97 | |
| &nbsp;&nbsp;Post-call insights | Llama-3.3-70B, run by Telnyx after every conversation | 0.42 | |
| &nbsp;&nbsp;Naturalness judge | MiniMax-M3 | 0.11 | |
| Voice test calls | AI voice assistant minutes (398 seconds) | 0.40 | |

These figures come from an hourly pull of the same report, taken a day later, so they include a few late records and
add up to about $55.1 rather than $54.89.

**Why so much:** Kimi-K3.1-Pro is Telnyx's strongest coding model, and every OpenCode run sends the codebase context
back and forth, with resumes repeating it. I chose it so each task would land in one run. The usage report cannot split
Kimi between OpenCode and the judge, because both used the same key and the same `chat-completions-api` use case. The
judge makes about one call per scenario per run, so OpenCode is most of it.

### Which model for which job, next time

Cost per million completion tokens is this project's own figure (cost divided by completion tokens), so it includes
the prompt tokens each call sent.

| Job | Used here | $/M here | Next time |
|---|---|---:|---|
| OpenCode: small, well-specified tasks | Kimi-K3.1-Pro | ≈ 35.0 | **GLM-5.3** (≈ 4.9 here, about 7× cheaper); move up to Kimi only if a run fails |
| OpenCode: multi-file design changes | Kimi-K3.1-Pro | ≈ 35.0 | **Kimi-K3.1-Pro**, kept for the few tasks that need it |
| Eval correctness judge | Kimi-K3.1-Pro | ≈ 35.0 | **GLM-5.3**, with Kimi re-judging only the failures |
| Simulated eval caller | GLM-5.3 | ≈ 4.9 | GLM-5.3 (no change) |
| Naturalness judge | MiniMax-M3 | ≈ 1.4 | MiniMax-M3 (no change) |
| The assistant itself | gpt-5.4-mini | ≈ 18.0 | gpt-5.4-mini (no change; fast and reliable at tool calls) |
| Post-call insights | Llama-3.3-70B | ≈ 2.6 | **Off** for eval traffic; on only for real calls |

### What I learned

1. **Watch the balance, not just the code.** The credit ran out silently. The evals started returning empty model
   replies and a number order failed before anything said "out of money". Next time I would check `GET /v2/balance`
   before every long run and stop below a set floor.
2. **Match the model to the job.** One premium model for everything made up 92% of the bill. Most tasks were small and
   well specified, so a cheaper model would have handled them, with the premium one kept for the hard ones.
3. **Resumes repeat the whole context.** Each OpenCode resume re-sends the codebase. Small tasks with a clear check
   finish in one run and cost less than one big task that needs several resumes.
4. **Re-run only what changed.** After a fix, the affected scenarios prove it (five for the pincode fix), and the full
   suite is for the end. Several full runs were spent where a targeted rerun would have done.
5. **Measure cost per run.** The usage reports API gives cost by model and by day. Reading it after each eval run would
   have shown the trend on the first day instead of at the end.

## Repository layout

| Path | Contents |
|---|---|
| `assistant/` | Prompt source, generated assistant JSON, tool definitions, deployed ids |
| `edge/` | Edge Compute function: router, MCP, webhooks, DV, actor, tools, tests |
| `scripts/push-assistant.ts` | Deploys tools and the assistant from `assistant/prompts.md` |
| `evals/` | Scenario runner, judges, scenarios, sample run |
| `docs/` | Task prompts, OpenCode log, product catalogue, spike results; `design.md` is the original design and is historical |

## Known limits

- The purchase month is not checked against the caller's words. In the sample full-call run, the model passed a
  purchase month the caller never said, so an out-of-warranty water heater got the in-warranty charge note. The fix is the
  same caller's-words check used for the pincode and purchase place, or using the purchase date from the product on file.
- English only, by design. A caller who asks for another language is logged for a call-back.
- Chat-based evals process edges after the reply, while voice processes them within the turn. The voice smoke test
  covers the main flows, but some routing can still differ between the two.
- The simulated caller sometimes ends a scenario at the first turn; the runner flags that as a caller error, not an
  assistant failure.
- MCP and webhook endpoints are unauthenticated apart from the admin and debug routes. For production, I'd add a shared
  secret header on the Telnyx tool definitions.

## License

MIT. See [LICENSE](LICENSE).
