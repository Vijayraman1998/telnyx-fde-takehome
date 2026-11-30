# Task 4: chat test harness with full logs, a correctness eval and a naturalness eval

Work only inside `evals/`. Do not create or edit the root `package.json` or `tsconfig.json` (another task owns them);
run your code with `npx -y tsx`. TypeScript, Node 20+, global `fetch`, no dependencies. Read `TELNYX_API_KEY` from the
environment (the caller loads `.env`); never print or save it. Read `assistant/prompts.md` to understand the flow (node
ids N1–N13) and `docs/spike-results.md` Part 2a for how the Telnyx chat API behaves.

Goal: run a simulated caller against the deployed Telnyx AI assistant over the text Chat API for each scenario, save the
complete log of everything that happened, then grade it twice: correctness and naturalness. The simulated caller and
both judges are LLMs on Telnyx Inference. Nothing is scripted line by line: the caller gets a persona and a goal only.

## Telnyx endpoints (verified)
- Create conversation: `POST https://api.telnyx.com/v2/ai/conversations` body `{ "name", "metadata": {
  "telnyx_end_user_target": "<caller E.164>", "assistant_id": "<id>" } }` -> `{ data: { id } }`. The assistant's first
  speak node message appears in the conversation's messages right after creation.
- Send a caller turn: `POST /v2/ai/assistants/{assistant_id}/chat` body `{ "content", "conversation_id", "name" }` ->
  `{ content }`. Takes 10–30 s; use a 120 s timeout.
- Messages: `GET /v2/ai/conversations/{id}/messages` -> `{ data: [...] }` newest first. Each item: `role`
  (user|assistant|tool), `text`, `sent_at`, optional `tool_calls: [{ id, function: { name, arguments } }]`,
  `tool_call_id`, `metadata.active_flow_node_id` (present when the flow enters a node).
- Conversation: `GET /v2/ai/conversations/{id}` -> `data.metadata.active_flow_node_id`, `called_tools`.
- Our server's capture: `GET https://vguard-service-5b4caf94-e.telnyxcompute.com/spike/debug?conv=<id>&n=200` (no auth)
  -> `{ records: [{ ts, kind, path, conv, body, response, duration_ms }] }`.
- Inference: `POST https://api.telnyx.com/v2/ai/chat/completions` (OpenAI-compatible: `model`, `messages`,
  `temperature`, `response_format: { "type": "json_object" }` for judges).
- Assistant id: read `assistant/deployed.json` (`assistant_id`); allow `--assistant <id>` to override.

## Models (constants in `evals/config.ts`)
- Simulated caller: `zai-org/GLM-5.3`, temperature 0.7.
- Correctness judge: `moonshotai/Kimi-K3.1-Pro`, temperature 0.
- Naturalness judge: `MiniMaxAI/MiniMax-M3-MXFP8`, temperature 0 (a different model family from the assistant and the caller; `openai/gpt-5.4` needs a customer-provided key on Telnyx).

## Scenarios: `evals/scenarios/*.json`
Shape: `{ id, intent: "complaint"|"installation"|"status", caller_phone, persona, goal, facts_caller_knows,
max_turns, expect }`. `persona` and `goal` are instructions to the simulated caller, never lines to say.
`expect` = `{ tools_called: [{ name, outcome?: { field, equals } }], tools_not_called: [names], final_node: "N13",
must_confirm_before: ["create_complaint"|"book_installation"] }`.
Write these six (mock data, matching the edge seed):
1. `complaint-registered-fan`: `+919800000001` (Priya, Koramangala). Ceiling fan bought this year stopped spinning and
   hums. Expect get_caller_profile, lookup_product outcome product_route=active, create_complaint outcome
   complaint_result=created, confirm before create_complaint.
2. `installation-new-caller`: `+919800000002`, a new caller named Ravi who bought a V-Guard inverter last week, lives in
   M G Road Bengaluru, pincode 560001, wants an installation and takes the first slot offered. Expect check_pincode
   pincode_serviceable=true, get_slots, book_installation booking_result=booked.
3. `status-installation-on-track`: `+919800000004` (Meera) asks when the installer is coming. Expect get_ticket_status
   ticket_result=found; tools_not_called create_complaint, book_installation.
4. `complaint-safety-expired-geyser`: `+919800000001` (Priya): the old geyser sparks at the switch; agrees to the visit
   charge. Expect lookup_product product_route=safety_expired, create_complaint created.
5. `status-overdue-escalation`: `+919800000003` (Arjun) is annoyed that the technician never came. Expect
   get_ticket_status ticket_overdue=true and request_human.
6. `new-caller-unserviceable`: `+919800000002` wants a fan installed at pincode 799001. Expect check_pincode
   pincode_serviceable=false; tools_not_called book_installation.
Caller persona text: a real Indian caller on the phone, short spoken replies (one or two sentences), sometimes mild
Hinglish words, answers only what is asked, reveals facts only when asked, says goodbye when the goal is done or the
assistant has said goodbye. Output only the caller's next utterance, or the token `<END>` once the assistant has said
goodbye.

## 1. `evals/run-chat.ts`
`npx -y tsx evals/run-chat.ts [--scenario <id>|--all] [--out evals/runs/<stamp>]`. For each scenario:
1. Create the conversation, wait 2 s, read messages to get the opening assistant message(s).
2. Loop until `<END>`, final node reached (`N13` and the assistant has replied) or `max_turns` (default 18): ask the
   simulated caller for the next utterance (system: persona + goal + facts; messages: the transcript so far with roles
   swapped), send it via the chat endpoint, then `GET` the conversation to record the active node.
3. After the loop wait 3 s, then save: all messages (chronological), conversation metadata, our server's captured
   records for this conversation, and every HTTP call this script made (method, url, request body, status, ms, response
   body; never headers).
Write per scenario `<out>/<id>.json` (everything) and `<out>/<id>.md`: a readable full log with (a) the transcript with
the node at each turn, every tool call with its arguments and its full result, (b) every request and response with our
server (dv and mcp), (c) every API call. Run scenarios sequentially. A failure in one scenario is recorded and the run
continues.

## 2. `evals/judge-correctness.ts`
`npx -y tsx evals/judge-correctness.ts <out>`. Per scenario, deterministic checks first (from the `.json`):
- each `expect.tools_called` happened, with its `outcome` field value in the tool result text (parse the JSON);
- `tools_not_called` did not happen;
- `final_node` reached;
- for `must_confirm_before`: an assistant turn before the tool call asks for confirmation and the caller's following
  turn is a yes (let the judge decide this one);
- no assistant text contains `{{`, `<|`, `<tool_call`, `functions.`, markdown (`**`, `#`, `- ` at line start) or JSON;
- every assistant claim of "registered", "booked" or a ticket number comes after a tool result that confirms it, and
  every ticket number the assistant says appears in a tool result (spoken or raw form);
- each tool call is backed by a matching server capture with the same conversation id (proves the call really reached
  us); report missing captures as a warning, not a failure.
Then ask the correctness judge (JSON output) with the transcript and tool results for: answered the caller's actual
request, facts match tool results, no invented promises, privacy respected, followed each tool's `next`. Each check:
`{ name, pass: boolean, evidence: "<quote or turn number>" }`. Write `<out>/correctness.json` and a table in
`<out>/report.md`.

## 3. `evals/judge-naturalness.ts`
`npx -y tsx evals/judge-naturalness.ts <out>`. A separate judge reads only the spoken transcript (caller and assistant
text, no tools) as if listening to a phone call. Rubric: sounds like a real, friendly service-desk person, not a robot;
short spoken turns; varied wording, no repeated stock phrases; acknowledges what the caller said; uses the name
naturally, not every turn; asks one question at a time; no list-like or written-text phrasing; numbers and ticket ids
said in a way that works aloud; empathy where the caller is upset. Output per assistant turn `{ turn, score_1_to_5,
robotic_flags: [] }` and overall `{ score_1_to_5, verdict: "natural"|"mostly natural"|"robotic", top_issues: [],
rewrite_examples: [{ turn, original, more_natural }] }`. Write `<out>/naturalness.json` and append a section to
`<out>/report.md`.

## 4. `evals/run-all.ts`
Runs 1, 2 and 3 in order into one new `evals/runs/<YYYYMMDD-HHmm>/` folder and prints the report path.

Add `evals/runs/` to `.gitignore` handling by creating `evals/.gitignore` with `runs/`. Type-check with
`npx -y -p typescript tsc --noEmit --strict --module nodenext --moduleResolution nodenext --target es2022 evals/*.ts`.
Do not call any Telnyx endpoint while building; I run it.
