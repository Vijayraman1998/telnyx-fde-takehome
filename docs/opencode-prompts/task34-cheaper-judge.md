# Task 34: a cheaper correctness judge, validated against the old one

The cost report (README, "Cost: where the credit went") shows the correctness judge on Kimi-K3.1-Pro cost about $4.80
for about 150 judgments, a third of the eval spend. In this project's own usage GLM-5.3 cost about seven times less per
completion token, and it already plays the simulated caller. Switch the judge to GLM-5.3, but only with evidence that it
reaches the same verdicts: every saved run in `evals/runs/*/` already has Kimi verdicts in `correctness.json`, so the
new judge can be compared on the same transcripts without running any new simulated calls.

Relative paths only. Edit only `evals/**`. Do not run any eval or judge that calls the API; the checks below are local.

1. Models from the environment (evals/config.ts). Each model constant reads an environment variable first and falls
   back to a default:
   - `CORRECTNESS_MODEL`: `VGUARD_JUDGE_MODEL`, default `"zai-org/GLM-5.3"`.
   - `ESCALATION_MODEL` (new): `VGUARD_ESCALATION_MODEL`, default `"moonshotai/Kimi-K3.1-Pro"`.
   - `CALLER_MODEL`: `VGUARD_CALLER_MODEL`, default `"zai-org/GLM-5.3"`.
   - `NATURALNESS_MODEL`: `VGUARD_NATURALNESS_MODEL`, default `"MiniMaxAI/MiniMax-M3-MXFP8"`.

2. Escalate only the failures (evals/judge-correctness.ts). Judge each scenario with `CORRECTNESS_MODEL`. If that
   verdict is FAIL, or the judge's output can't be parsed as the expected JSON, judge the same scenario once more with
   `ESCALATION_MODEL`, and keep the escalated verdict as final. Record for each scenario `judge_model` (the model whose
   verdict was kept) and `escalated` (true or false) in `correctness.json`, and print one summary line at the end:
   `judged N scenarios: M by <judge model>, K escalated to <escalation model>`.
   The deterministic checks are unchanged and still run first.

3. A comparison tool (new file evals/compare-judges.ts). Usage:
   `npx tsx evals/compare-judges.ts <run dir> [<run dir> ...] --model <model id>`.
   For each run dir it re-judges every scenario's saved transcript with the given model (no escalation), writes the
   result to `correctness.<model id with "/" replaced by "_">.json` in that run dir (never overwrite `correctness.json`),
   and compares each scenario's PASS or FAIL with the verdict in that run's existing `correctness.json`. At the end it
   prints and writes `evals/judge-agreement.md`: a table per run dir (scenario, old verdict, new verdict, agree) and a
   total line `agreement: X of Y (Z%)`, plus the list of disagreements with the new judge's one-line reason.
   If a run dir has no `correctness.json`, skip it with a message.

4. Tests (evals/test/): with a fake completions function (no network):
   - the env variable overrides the default model, and the defaults are as listed above;
   - a FAIL from the first judge triggers exactly one escalation call, a PASS triggers none, and unparseable output
     triggers one escalation;
   - `escalated` and `judge_model` are recorded;
   - compare-judges computes agreement correctly for a small fixture (3 agree, 1 disagree gives 3 of 4, 75%), writes
     the new file with the model-safe name and never touches `correctness.json`.

Run at the root `npx tsc --noEmit -p .` and `npx tsx --test evals/test/*.test.ts`. Both must pass.

After credit is restored (not part of this task): run
`npx tsx evals/compare-judges.ts evals/runs/20261201-0104 evals/runs/20261201-0950 evals/runs/20261201-1012 --model zai-org/GLM-5.3`
and switch the default only if agreement is at least 90% and no Kimi FAIL becomes a GLM PASS without a good reason.
