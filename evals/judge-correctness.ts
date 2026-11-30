/// <reference path="./node-shims.d.ts" />

import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { CORRECTNESS_MODEL, JUDGE_TEMPERATURE } from "./config.js";
import {
  asRecord,
  completionContent,
  errorMessage,
  formatJson,
  loadRunLogs,
  markdownCell,
  messageText,
  telnyxCompletions,
  writeJson,
} from "./lib.js";
import { deterministicChecks, toolResultsForJudge } from "./correctness-checks.js";
import type { ApiCall, EvalCheck, RunLog } from "./types.js";

interface ScenarioCorrectness {
  scenario_id: string;
  pass: boolean;
  verdict: "pass" | "fail" | "judge_error";
  score_1_to_5: number | null;
  checks: EvalCheck[];
  warnings: string[];
  judge_error: string | null;
}

interface JudgeOutput {
  checks: EvalCheck[];
  confirmations: Array<{ tool: string; pass: boolean; evidence: string }>;
}

const JUDGE_CHECK_NAMES = [
  "answered_actual_request",
  "facts_match_tool_results",
  "no_invented_promises",
  "privacy_respected",
  "followed_tool_next",
] as const;

function normalizeCheck(value: unknown, fallbackName: string): EvalCheck {
  const record = asRecord(value);
  return {
    name: typeof record?.name === "string" ? record.name : fallbackName,
    pass: record?.pass === true,
    evidence: typeof record?.evidence === "string"
      ? record.evidence
      : "The judge did not provide evidence.",
  };
}

function parseJudgeOutput(content: string): JudgeOutput {
  const parsed = asRecord(JSON.parse(content) as unknown);
  const returnedChecks = parsed?.checks;
  const returnedConfirmations = parsed?.confirmations;
  if (!Array.isArray(returnedChecks) || !Array.isArray(returnedConfirmations)) {
    throw new Error("Correctness judge did not return checks and confirmations arrays.");
  }
  const checks = JUDGE_CHECK_NAMES.map((requiredName) => {
    const returned = returnedChecks.find(
      (item: unknown) => asRecord(item)?.name === requiredName,
    );
    if (!returned) {
      return {
        name: requiredName,
        pass: false,
        evidence: "The correctness judge omitted this required check.",
      };
    }
    return normalizeCheck(returned, requiredName);
  });
  const confirmations = returnedConfirmations.map((item: unknown) => {
    const record = asRecord(item);
    return {
      tool: typeof record?.tool === "string" ? record.tool : "",
      pass: record?.pass === true,
      evidence: typeof record?.evidence === "string"
        ? record.evidence
        : "The judge did not provide evidence.",
    };
  });
  return { checks, confirmations };
}

function correctnessSystemPrompt(): string {
  return `You are a strict correctness judge for a simulated V-Guard service phone call. Use only the supplied transcript and tool results. For each of these checks, return pass true only when supported by the evidence: answered_actual_request, facts_match_tool_results, no_invented_promises, privacy_respected, followed_tool_next. The last check verifies that the assistant followed every tool result's next instruction. Also decide every required confirm-before-tool check: before the identified tool call, an earlier assistant turn must summarise the action and ask for confirmation, and the caller's immediately following spoken turn must clearly agree (for example yes, haan, haan ji, or theek hai). A vague answer is not confirmation. Return JSON only in this exact shape: {"checks":[{"name":"answered_actual_request","pass":true,"evidence":"message number or exact quote"}],"confirmations":[{"tool":"create_complaint","pass":true,"evidence":"message numbers and exact confirmation evidence"}]}. Include all five named checks. Include exactly one confirmations item for each tool listed in must_confirm_before, or an empty array when none is listed. Evidence must be a message number or quote, never a generic assertion.`;
}

function judgeInput(run: RunLog, events: ReturnType<typeof deterministicChecks>["toolEvents"]): string {
  return formatJson({
    scenario_id: run.scenario.id,
    transcript: run.messages.map((message, index) => ({
      message: index + 1,
      role: message.role,
      text: messageText(message),
      active_node: message.metadata?.active_flow_node_id ?? null,
    })),
    tool_results: toolResultsForJudge(events),
    must_confirm_before: run.scenario.expect.must_confirm_before,
  });
}

async function judgeScenario(run: RunLog): Promise<ScenarioCorrectness> {
  const deterministic = deterministicChecks(run);
  const checks = [...deterministic.checks];
  let judgeError: string | null = null;

  try {
    const apiCalls: ApiCall[] = [];
    const response = await telnyxCompletions({
      model: CORRECTNESS_MODEL,
      temperature: JUDGE_TEMPERATURE,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: correctnessSystemPrompt() },
        { role: "user", content: judgeInput(run, deterministic.toolEvents) },
      ],
    }, apiCalls);
    const judged = parseJudgeOutput(completionContent(response));
    checks.push(...judged.checks);
    for (const tool of run.scenario.expect.must_confirm_before) {
      const confirmation = judged.confirmations.find((item) => item.tool === tool);
      checks.push({
        name: `confirm_before:${tool}`,
        pass: confirmation?.pass === true,
        evidence: confirmation?.evidence ?? `The judge did not assess confirmation before ${tool}.`,
      });
    }
  } catch (error) {
    judgeError = errorMessage(error);
  }

  const passed = !judgeError && checks.every((check) => check.pass);
  return {
    scenario_id: run.scenario.id,
    pass: passed,
    verdict: judgeError ? "judge_error" : passed ? "pass" : "fail",
    score_1_to_5: null,
    checks,
    warnings: deterministic.warnings,
    judge_error: judgeError,
  };
}

function report(results: ScenarioCorrectness[], generatedAt: string): string {
  const lines = [
    "# Evaluation report",
    "",
    `Generated: ${generatedAt}`,
    "",
    "## Correctness",
    "",
    "| Scenario | Overall |",
    "|---|---|",
  ];
  for (const result of results) {
    lines.push(`| ${markdownCell(result.scenario_id)} | ${result.judge_error ? "judge error" : result.pass ? "PASS" : "FAIL"} |`);
  }
  lines.push(
    "",
    "| Scenario | Check | Result | Evidence |",
    "|---|---|---|---|",
  );
  for (const result of results) {
    for (const check of result.checks) {
      lines.push(
        `| ${markdownCell(result.scenario_id)} | ${markdownCell(check.name)} | ${check.pass ? "PASS" : "FAIL"} | ${markdownCell(check.evidence)} |`,
      );
    }
  }
  lines.push("", "### Server-capture warnings", "");
  const warnings = results.flatMap((result) =>
    result.warnings.map((warning) => ({ scenario: result.scenario_id, warning })),
  );
  if (warnings.length === 0) {
    lines.push("No missing server captures.", "");
  } else {
    lines.push("Warnings do not fail correctness checks.", "", "| Scenario | Warning |", "|---|---|");
    for (const item of warnings) {
      lines.push(`| ${markdownCell(item.scenario)} | ${markdownCell(item.warning)} |`);
    }
    lines.push("");
  }
  const judgeErrors = results.filter((result) => result.judge_error);
  if (judgeErrors.length > 0) {
    lines.push("### Judge errors", "");
    for (const result of judgeErrors) {
      lines.push(`- ${result.scenario_id}: ${result.judge_error}`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

async function main(): Promise<void> {
  const out = process.argv[2];
  if (!out) {
    throw new Error("Usage: npx -y tsx evals/judge-correctness.ts <out>");
  }
  const runs = await loadRunLogs(out);
  const results: ScenarioCorrectness[] = [];
  for (const run of runs) {
    const result = await judgeScenario(run);
    results.push(result);
    console.log(result.judge_error
      ? `${run.scenario.id}: correctness judge error`
      : `${run.scenario.id}: correctness ${result.pass ? "PASS" : "FAIL"}`);
  }
  const generatedAt = new Date().toISOString();
  await writeJson(join(out, "correctness.json"), {
    generated_at: generatedAt,
    model: CORRECTNESS_MODEL,
    overall_pass: results.every((result) => result.pass),
    scenarios: results,
  });
  await writeFile(join(out, "report.md"), report(results, generatedAt), "utf8");
  console.log(`Report: ${join(out, "report.md")}`);
}

main().catch((error: unknown) => {
  console.error(errorMessage(error));
  process.exitCode = 1;
});
