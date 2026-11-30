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
