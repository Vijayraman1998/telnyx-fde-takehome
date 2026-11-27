# OpenCode + Telnyx Inference log

Every code change in this repo is written by OpenCode using Telnyx-hosted models. Each entry: date, task, model, prompt, outcome, review notes.

## Setup (27 Nov 2026)
- OpenCode 1.19.6 (`npm i -g opencode-ai`), plugin `@telnyx/opencode` 0.1.5 (`opencode plugin @telnyx/opencode` -> `.opencode/opencode.json`, `.opencode/tui.json`; root `opencode.json` also lists it).
- Auth: `TELNYX_API_KEY` from local `.env` (gitignored).
- Enabled models (`~/.config/opencode/telnyx-models.json`): Kimi-K3.1-Pro, Kimi-K3, GLM-5.3, Kimi-K2.6, GLM-5.2, DeepSeek-V4.1-Flash.
- Blocker: on the Pretrial account level, chat completions return 403 code 10038 ("not permitted at this account level"), so no model run is possible until the account is upgraded. Model comparison (Kimi-K3.1-Pro vs GLM-5.3) pending.
