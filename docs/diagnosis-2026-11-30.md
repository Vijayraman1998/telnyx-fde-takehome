# Diagnosis of chat runs 1 and 2 (30 Nov 2026)

Evidence: `evals/runs/20261130-run1/`, `evals/runs/20261130-run2/` (Telnyx conversation messages, our server
captures with `_meta.node`), `telnyx-edge metrics`, and targeted reproductions listed per problem.

## P1. Actions run one step early, so step rules are skipped (root cause of the geyser and fan bugs)
**Symptoms.** Run 2 geyser: no complaint was registered although the caller agreed. Run 1 fan: complaint registered
without a read-back and confirmation.

**Evidence.** `_meta.node` (the active step, filled in by Telnyx on every MCP call) at each write or lookup:

| Tool | Designed step | Active step when called |
|---|---|---|
| lookup_product | N4a | N3 (run 1 fan, run 1 geyser, run 2 geyser) |
| create_complaint | N4e (holds the confirm rule) | N4b (run 1 fan), N4a (run 1 geyser) |
| book_installation | N5b (holds the confirm rule) | N5a (run 1) |
| request_human | N7 (holds the apology rule) | N6 (run 1) |

Run 2 geyser message log: the confirmation question came at 11:55:58 while the step was still N4a; the safety speak
node (N4s) fired at 11:55:59, after that reply, and its text "I'm marking your complaint as a priority" sounded final.
The caller said goodbye; the next step (N4b) had no instruction to register, so `create_complaint` never ran.

**Root cause.** MCP tools are attached to the whole assistant and cannot be scoped to a step. Reproduced on the
probe assistant: a step saved with `shared_tool_ids: []` and `tools_mode: "replace"` still called the MCP tool
`get_caller_profile`. Node scoping applies only to shared (org) tools; there is no MCP type among shared tools. So the
model can call any tool from any step and does the next step's work before the flow moves.
**Made worse on chat** because Telnyx evaluates chat edges after the reply (documented in the FlowEdge schema), so the
step label trails the conversation by one turn. On voice, LLM edges are transition tools inside the turn, but the
model can still call an MCP tool directly without transitioning, so P1 is not chat-only.
**Contributing.** The safety line "I'm marking your complaint as a priority" implies the complaint exists.

## P2. Our debug log loses records and once returned HTTP 500
**Symptoms.** Run 2 captured 0 of 3 tool calls for installation, 0 of 2 for status; run 2 fan transcript was dropped.

**Evidence.** Reproduced: 10 concurrent `/dv` requests -> 1 record captured; 5 requests 4 s apart -> 5 of 5.
`metrics`: 1 errored request in 24 h (the 500); the 500 did not reproduce afterwards.

**Root cause.** Each capture rewrites one shared KV key (`dbg-index`) by read-then-write, which takes about 2 s; any
two requests in that window overwrite each other. The debug endpoint also reads up to 200 KV keys in parallel, which
failed once. Separately, the eval runner treated a failed capture fetch as a failed scenario and dropped the messages
(a harness bug).

## P3. Naturalness judge called `openai/gpt-5.4` (HTTP 400)
**Evidence.** `oc-fix-products.log` line 224-225: the product-update OpenCode run edited `evals/config.ts` from MiniMax
back to `openai/gpt-5.4` and reported "Corrected NATURALNESS_MODEL to the required openai/gpt-5.4".

**Root cause.** The Task 4 spec (`docs/opencode-prompts/task4-chat-evals.md`) still names `openai/gpt-5.4`, and that
run treated the spec as truth and edited a file outside its task. Telnyx serves `openai/gpt-5.4` only with a
customer-provided key.

## P4. Overdue-status chat timed out (120 s)
**Evidence.** Turn 2 POST to `/chat` returned nothing in 120 s; no assistant or tool message recorded for that turn.
Our server side: every tool call in all captured runs finished in under 0.8 s (pre-call webhook about 1 ms), and
`metrics` shows no errors besides the one debug 500. The portal showed "Degraded performance" at the time.

**Root cause.** Not on our side as far as the evidence goes; most likely Telnyx-side. Not proven, because the
captures for that turn were lost (P2).

## P5. "Final step not reached" failures
**Root cause.** Same as P1 (the step label trails) plus a too-strict check that looks at the step label rather than
the outcome. In run 2 installation the booking and ticket are correct while the label is N5a.

## P6. Bot asks "how can I help" after the caller already said why they called
**Evidence.** Run 2 status (Meera, message 5) after the caller's request in message 2.

**Root cause.** Conflicting instructions: N2 says "If it finds the caller, greet them by first name and ask how you can
help", while the tool's `next` now says to acknowledge an already-stated request. The step instruction wins.

## P7. Model names read digit by digit ("Prime one two five zero")
**Root cause.** Tools return `name_spoken: "Prime 1250 inverter"`; there is no spoken form for model numbers, so the
model improvises.

## P8. Simulated caller used a wrong name ("Kiran" instead of Arjun)
**Root cause.** Caller-simulator model (GLM-5.3) error; the persona says Arjun. Low impact; noted.

## Not problems
- Tool results, ticket numbers, visit times and charges in replies matched tool results in every conversation.
- No URLs, HTTP methods or endpoints appear in anything the model sees.
- Server latency per tool: 1 ms to 0.8 s.

## P9. First webhook action call carried an unfilled conversation id (found in the run 3 geyser chat)
**Symptom.** `create_complaint` was blocked with `product_lookup_required` although `lookup_product` had run twice.
**Evidence.** Our capture of that request (13:23:17) shows `"conv": "{{telnyx_conversation_id}}"` (the raw template)
while `caller` and `node` in the same body were filled in. The next `create_complaint` (13:23:31) carried the real id
and succeeded. Every MCP call carried the real id via `extra_meta`. Direct calls in any order and delay do not reproduce
the block.
**Root cause.** Telnyx did not fill `{{telnyx_conversation_id}}` in the webhook tool's `preset_body_fields` on that
call; the server then used the template text as a new conversation with no progress. The guard behaved as designed.

## P10. Safety warning said twice (run 4 geyser)
**Evidence.** The bot warned after `lookup_product` (its `next` asks for the warning), then the N4s speak node played the
same warning a turn later.
**Root cause.** Two owners for one message: the tool's `next` and the N4s speak node. On chat N4s fires after the edge,
so it always lands after the bot's own warning.

## P11. Caller asked to confirm twice (run 4 geyser)
**Evidence.** The caller said yes at 14:51:32; the next MCP call carried `_meta.node: "N4b"`. The bot re-ran
`lookup_product` (N4b said "use the latest lookup_product result") and said the complaint was "not registered yet".
`create_complaint` ran one turn later, at N4e.
**Root cause.** Tool `next` texts carry the bot from lookup to confirm in two turns, but the flow needed three hops
(N4a, N4s, N4b, N4e) to reach the only step that has `create_complaint`.
**Fix for P10 and P11.** N4s and N4b removed; N4a routes straight to N4e, which now handles the visit charge and a
decline. The tool `next` is the only source of the safety line. Run 5 geyser: one warning, one yes, complaint
registered at N4e on the first try.
