# OpenCode + Telnyx Inference log

Every code change in this repo is written by OpenCode using Telnyx-hosted models. Each entry: date, task, model, prompt, outcome, review notes.

## Setup (27 Nov 2026)
- OpenCode 1.19.6 (`npm i -g opencode-ai`), plugin `@telnyx/opencode` 0.1.5 (`opencode plugin @telnyx/opencode` -> `.opencode/opencode.json`, `.opencode/tui.json`; root `opencode.json` also lists it).
- Auth: `TELNYX_API_KEY` from local `.env` (gitignored).
- Enabled models (`~/.config/opencode/telnyx-models.json`): Kimi-K3.1-Pro, Kimi-K3, GLM-5.3, Kimi-K2.6, GLM-5.2, DeepSeek-V4.1-Flash.
- Blocker: on the Pretrial account level, chat completions return 403 code 10038 ("not permitted at this account level"), so no model run is possible until the account is upgraded. Model comparison (Kimi-K3.1-Pro vs GLM-5.3) pending.

## 30 Nov 2026: account upgraded, model check
- Same one-sentence TypeScript question to each model via `opencode run`: Kimi-K3.1-Pro 22 s, GLM-5.3 13 s, Kimi-K2.6 16 s;
  all three answers correct. Default coder: Kimi-K3.1-Pro (strongest on multi-file agentic edits); GLM-5.3 as the fast
  second model for review prompts.

## 30 Nov 2026: Task 1 platform spike
- Model: `telnyx/moonshotai/Kimi-K3.1-Pro`. Prompt: `docs/opencode-prompts/task1-spike.md`.
- Wrote: `edge/telnyx.toml` KV binding, `edge/telnyx-env.d.ts`, `Counter.ping()`, `edge/src/index.ts` router with
  `/health`, `/spike/actor`, `/spike/kv`, `/spike/dv`, `/mcp` (hand-rolled stateless JSON-RPC, batch support, redacted
  auth logging).
- It verified its own work with throwaway Node harnesses (mock env, 12 ordered echo calls, batch + notification-only
  batch, auth value never logged), then `tsc --noEmit` clean.
- Outcome: accepted unchanged after review. Note: the run hit my 15-minute wrapper timeout while it was re-reading
  files after finishing; no work was lost. Next runs get a 25-minute cap.

## 30 Nov 2026: Task 1b probe capture
- Prompt: `docs/opencode-prompts/task1b-probe-capture.md`.
- Run 1, `telnyx/zai-org/GLM-5.3`: read the runtime typings, then stopped without editing (exit 0, no diff).
- Run 2, `telnyx/moonshotai/Kimi-K3.1-Pro`: wrote `edge/src/capture.ts` and the `/spike/debug` route, `tsc` clean.
  Accepted unchanged.
- Run 3, Kimi-K3.1-Pro, follow-up "capture our responses too": hit the 25-minute cap with no edit. Deferred to the main
  build; responses are read from Telnyx's conversation messages for now.

## 30 Nov 2026: Tasks 2-4 (service tools, push script, chat evals) and fixes
All with `telnyx/moonshotai/Kimi-K3.1-Pro` unless noted. Prompts in `docs/opencode-prompts/task2..4-*.md`.
- Task 2 (edge: seed, 8 MCP tools, DV, ServiceDesk actor, capture, tests): one run, 13 tests. Accepted.
- Task 3 (`scripts/push-assistant.ts` parsing `assistant/prompts.md`): one run. Follow-up with `zai-org/GLM-5.3` fixed
  MCP-server response parsing (`id` is top-level on POST/PUT). Accepted.
- Task 4 (evals): first run failed on a mangled absolute path ("C:\Users Vijay"), second stopped after planning; finished
  after one `--session` resume.
- Fixes: tool `next` texts made step-neutral (GLM-5.3 made no edit; Kimi did); eval parsing of Telnyx tool results
  (JSON array), judge errors no longer scored, Windows spawn, final-node re-check; real V-Guard product names from
  `docs/products.md` (checked on vguard.in).
- Pattern seen all day: OpenCode runs often end mid-task (exit 0, no edits). Workaround: `opencode run --session <id>`
  resume loop until a file check passes.

## 30 Nov 2026: Tasks 5-7 (server-controlled steps, action tools, English only)
All with `telnyx/moonshotai/Kimi-K3.1-Pro`. Prompts in `docs/opencode-prompts/task5..7-*.md`.
- Task 5 (step control): every tool result gained a `next` field and a server-side `next_step`. Writes moved off MCP
  onto webhook action tools, and MCP kept only reads. It took one long run with two resumes and was accepted after
  review (commit 54c70b0).
- Task 6 (push-assistant creates and attaches the webhook tools): one run, accepted.
- Task 7 (English only; no live agents, so log and close; conversation-id fallback; message pagination): accepted in
  ac68e8c.

## 30 Nov 2026: Tasks 8-15 (address, status list, duplicates, actions on every step)
All with Kimi-K3.1-Pro, run through a resume loop (`opencode run --continue` until the listed checks pass).
- Task 8 (SMS line after a ticket) and task 9 (ask where the visit is before slots): one run each. Both were later
  removed by the v4 flows in task 16.
- Tasks 10-12, in one prompt (visit address on tickets, status lists all tickets, no duplicate installations, action
  tools on every step with server guards): one run and two resumes (42d043d). The Telnyx platform cannot scope MCP
  tools to a step, so ordering is enforced in `edge/src/run.ts` instead.
- Task 13 (review fixes: per-product tickets in one call, required install pincode, route by current request, eval
  reset, `--dry-run` no longer overwrites `deployed.json`): Kimi wrote the change, and one GLM-5.3 resume fixed a failing
  test (fe515d5).
- Task 14 (caller does not know the pincode): one run (a13f7c9).
- Task 15 (fixed visit charge, stricter arguments): the run read the code and stopped without editing. Task 16 replaced
  it, so it was not retried.

## 1 Dec 2026: Tasks 16-23 (v4 flows and run fixes)
All with Kimi-K3.1-Pro. From task 21 on, each run went through a watchdog wrapper. The wrapper kills and restarts any
run that shows no model output and no file change for 240 s, after a stale `index.lock` in OpenCode's snapshot folder
hung two runs.
- Task 16 (v4 flows: address first, purchase place, WhatsApp, no read-back, `register_installation`, `log_call`, 279
  charge note, 111111 for an unknown pincode): one run and one resume (2d04ebe).
- Task 17 (fixes from the v4 compliance review: name-only new caller, per-request purchase answers, online orders go
  through the tool, typed call logs, no invented visit windows, dead slot code removed, compliance tests): one run
  (4946e75).
- Tasks 18-22 (fixes found in the eval runs `evals/runs/20261201-*`):
  - 18: duplicate is checked before online, plus guards against the wrong tool and an overdue escalation logged
    without a status check.
  - 19: missing details are not system errors.
  - 20: an overdue ticket must call `log_call`.
  - 21: a new address needs its own pincode.
  - 22: the charge notes are said word for word.

  Each took one run. In task 21 the completion check grepped the wrong folder, so the resume loop kept going after the
  work was already done. It was stopped once the listed checks were confirmed by hand.
- Task 23 (other-language wording, KV idempotency for webhook retries, admin and debug tokens moved to secrets, wider
  phone redaction): one run. After shipping, the reset route returned 503: Telnyx Edge does not put secrets on `env`
  directly, and the spec had assumed it did.
- Task 24 (read the tokens through `env.SECRETS.get`, with the `[[secrets]]` blocks in `telnyx.toml` and the env types
  regenerated by `telnyx-edge types`): one run. A post-ship check confirmed that reset and debug are closed without a
  token and that debug works with one.
- Task 25 (online installs need the caller's own words): in the eval runs, the model kept calling
  `register_installation` with `purchase_channel` "online" before asking. Online needs the fewest fields, so it was a
  shortcut. A stronger prompt did not stop it. The server now requires `purchase_place_words` and accepts online only
  when those words say online. One run; the rerun then passed the online, store and full-call scenarios.
- Task 26 (the caller's words must match the channel): after task 25 the model filled `purchase_place_words` itself,
  for example "store" for a caller who never said where. The server now checks the words against keyword lists for
  online, store and canteen. One run.
- Task 27 (`check_pincode` needs the caller's own words): in run 20261201-1012 the caller gave only "Indiranagar,
  behind the 100 Feet Road metro" and the model passed 560038, a real pincode it knew from the area name. That pincode
  is not in the demo coverage list, so the visit was refused and the caller got no ticket. The server now requires
  `pincode_words` and checks that the six digits, spoken or written, appear in them. The prompt also asks for the
  pincode as its own question. One run.
- Task 28 (`pincode_unknown` needs the caller's own words, such as "I don't know" or "pata nahi"): this closes the
  opposite shortcut, a model skipping the pincode question by claiming the caller did not know it. One run, watched by
  a read-only monitor agent. A rerun of the five pincode scenarios passed 5 of 5.
- Task 29 (the goodbye step hangs up): the live assistant had no hang-up tool, so on a phone call the line stayed open
  after goodbye. The push script now finds the account's hang-up tool and attaches it to N13 only. One run.
- Task 30 (speech recognition on Azure, `azure/fast` with `en-IN` in `centralindia`): the setting was first applied by
  hand, then moved into the push script so every deploy sets it. One run.
- Task 31 (the mock customer on +919800000001 renamed from Priya to Kavya, because the assistant is now called Priya to
  match its female voice): one run.
- Task 32 (an unregistered number asking for a ticket status): the server returns `not_registered` when the calling
  number has no customer record and no tickets, and the bot asks the caller to call again from their registered number,
  then says goodbye. One run. A rerun also showed the request had been routed to the new-complaint step, which was fixed
  in the prompt edges.
- Task 33 (the eval check for "registered" claims): the check counted "this number is not registered" as a claim that a
  ticket was created. It now ignores "not registered", "registered number" and similar phrases, and any message after a
  `not_registered` status result. One run.

Each task was reviewed by Claude against its prompt before commit. A change was accepted only when the prompt's own
checks passed (`tsc`, `node:test` in `edge/` and `evals/`, and the push-assistant dry run).
