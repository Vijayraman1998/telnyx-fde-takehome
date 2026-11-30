/// <reference path="./node-shims.d.ts" />

import { join } from "node:path";
import { readFile, writeFile } from "node:fs/promises";
import { JUDGE_TEMPERATURE, NATURALNESS_MODEL } from "./config.js";
import {
  asRecord,
  completionContent,
  errorMessage,
  formatJson,
  loadRunLogs,
  markdownCell,
  spokenTranscript,
  telnyxCompletions,
  writeJson,
} from "./lib.js";
import type { ApiCall, RunLog } from "./types.js";

interface TurnNaturalness {
  turn: number;
  score_1_to_5: number | null;
  robotic_flags: string[];
}

interface RewriteExample {
  turn: number;
  original: string;
  more_natural: string;
}

interface OverallNaturalness {
  score_1_to_5: number | null;
  verdict: "natural" | "mostly natural" | "robotic" | "judge_error";
  top_issues: string[];
  rewrite_examples: RewriteExample[];
}

interface ScenarioNaturalness {
  scenario_id: string;
  turns: TurnNaturalness[];
  overall: OverallNaturalness;
  judge_error: string | null;
}

function score(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 5) {
    throw new Error("Naturalness judge returned an invalid score_1_to_5 value.");
  }
  return value;
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function fallbackResult(run: RunLog, error: string): ScenarioNaturalness {
  return {
    scenario_id: run.scenario.id,
    turns: spokenTranscript(run)
      .filter((item) => item.role === "assistant")
      .map((item) => ({
        turn: item.turn,
        score_1_to_5: null,
        robotic_flags: ["judge_error"],
      })),
    overall: {
      score_1_to_5: null,
      verdict: "judge_error",
      top_issues: [],
      rewrite_examples: [],
    },
    judge_error: error,
  };
}

async function judgeScenario(run: RunLog): Promise<ScenarioNaturalness> {
  const transcript = spokenTranscript(run);
  const assistantTurns = transcript.filter((item) => item.role === "assistant");
  const apiCalls: ApiCall[] = [];
  try {
    const response = await telnyxCompletions({
      model: NATURALNESS_MODEL,
      temperature: JUDGE_TEMPERATURE,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content: `You are judging only the sound of a phone call between a caller and a service-desk assistant. You receive caller and assistant speech only, with no tool information. Score every numbered assistant turn from 1 to 5 and list robotic_flags. Apply the whole rubric: sounds like a real friendly service-desk person rather than a robot; uses short spoken turns; varies wording and avoids repeated stock phrases; acknowledges what the caller said; uses the caller's name naturally rather than every turn; asks one question at a time; avoids list-like or written-text phrasing; says numbers and ticket ids in a form that works aloud; and shows empathy when the caller is upset. Consider context and do not penalise the assistant for facts you cannot see. Return JSON only: {"turns":[{"turn":1,"score_1_to_5":4,"robotic_flags":[]}],"overall":{"score_1_to_5":4,"verdict":"natural|mostly natural|robotic","top_issues":[],"rewrite_examples":[{"turn":1,"original":"exact original assistant text","more_natural":"a more natural rewrite"}]}}. Include every supplied assistant turn exactly once. Use an empty rewrite_examples array if no rewrite is needed.`,
        },
        {
          role: "user",
          content: formatJson({ transcript }),
        },
      ],
    }, apiCalls);
    const parsed = asRecord(JSON.parse(completionContent(response)) as unknown);
    const returnedTurns = parsed?.turns;
    if (!Array.isArray(returnedTurns)) {
      throw new Error("Naturalness judge response does not contain a turns array.");
    }
    const overallRecord = asRecord(parsed?.overall);
    if (!overallRecord) {
      throw new Error("Naturalness judge response does not contain overall.");
    }

    const turns = assistantTurns.map((expected) => {
      const returned = returnedTurns.find(
        (item: unknown) => asRecord(item)?.turn === expected.turn,
      );
      const record = asRecord(returned);
      return {
        turn: expected.turn,
        score_1_to_5: score(record?.score_1_to_5),
        robotic_flags: returned
          ? stringArray(record?.robotic_flags)
          : ["judge_missing_turn"],
      };
    });
    const verdict = overallRecord.verdict === "natural"
      || overallRecord.verdict === "mostly natural"
      || overallRecord.verdict === "robotic"
      ? overallRecord.verdict
      : "robotic";
    const rewrites: RewriteExample[] = [];
    if (Array.isArray(overallRecord.rewrite_examples)) {
      for (const item of overallRecord.rewrite_examples) {
        const record = asRecord(item);
        const original = assistantTurns.find((turn) => turn.turn === record?.turn)?.text;
        if (original && typeof record?.more_natural === "string") {
          rewrites.push({
            turn: record.turn as number,
            original,
            more_natural: record.more_natural,
          });
        }
      }
    }
    return {
      scenario_id: run.scenario.id,
      turns,
      overall: {
        score_1_to_5: score(overallRecord.score_1_to_5),
        verdict,
        top_issues: stringArray(overallRecord.top_issues),
        rewrite_examples: rewrites,
      },
      judge_error: null,
    };
  } catch (error) {
    return fallbackResult(run, errorMessage(error));
  }
}

function naturalnessReport(results: ScenarioNaturalness[]): string {
  const lines = [
    "## Naturalness",
    "",
    "| Scenario | Score | Verdict | Top issues |",
    "|---|---:|---|---|",
  ];
  for (const result of results) {
    lines.push(
      `| ${markdownCell(result.scenario_id)} | ${result.judge_error ? "judge error" : `${result.overall.score_1_to_5}/5`} | ${result.overall.verdict} | ${markdownCell(result.overall.top_issues.join("; ") || "None")} |`,
    );
  }
  lines.push(
    "",
    "| Scenario | Assistant turn | Score | Robotic flags |",
    "|---|---:|---:|---|",
  );
  for (const result of results) {
    for (const turn of result.turns) {
      lines.push(
        `| ${markdownCell(result.scenario_id)} | ${turn.turn} | ${turn.score_1_to_5 === null ? "judge error" : `${turn.score_1_to_5}/5`} | ${markdownCell(turn.robotic_flags.join("; ") || "None")} |`,
      );
    }
  }
  lines.push("", "### Rewrite examples", "");
  const rewrites = results.flatMap((result) => result.overall.rewrite_examples.map((rewrite) => ({
    scenario: result.scenario_id,
    rewrite,
  })));
  if (rewrites.length === 0) {
    lines.push("No rewrite examples.", "");
  } else {
    for (const { scenario, rewrite } of rewrites) {
      lines.push(
        `#### ${scenario}, assistant turn ${rewrite.turn}`,
        "",
        `Original: ${rewrite.original}`,
        "",
        `More natural: ${rewrite.more_natural}`,
        "",
      );
    }
  }
  const errors = results.filter((result) => result.judge_error);
  if (errors.length > 0) {
    lines.push("### Naturalness judge errors", "");
    for (const result of errors) {
      lines.push(`- ${result.scenario_id}: ${result.judge_error}`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

async function main(): Promise<void> {
  const out = process.argv[2];
  if (!out) {
    throw new Error("Usage: npx -y tsx evals/judge-naturalness.ts <out>");
  }
  const runs = await loadRunLogs(out);
  const results: ScenarioNaturalness[] = [];
  for (const run of runs) {
    const result = await judgeScenario(run);
    results.push(result);
    console.log(result.judge_error
      ? `${run.scenario.id}: naturalness judge error`
      : `${run.scenario.id}: naturalness ${result.overall.score_1_to_5}/5 (${result.overall.verdict})`);
  }
  const generatedAt = new Date().toISOString();
  await writeJson(join(out, "naturalness.json"), {
    generated_at: generatedAt,
    model: NATURALNESS_MODEL,
    scenarios: results,
  });
  const reportPath = join(out, "report.md");
  let existing = "# Evaluation report\n\n";
  try {
    existing = await readFile(reportPath, "utf8");
  } catch {
    // Keep naturalness available even if the correctness report was not produced.
  }
  const separator = existing.endsWith("\n") ? "\n" : "\n\n";
  await writeFile(reportPath, `${existing}${separator}${naturalnessReport(results)}\n`, "utf8");
  console.log(`Report: ${reportPath}`);
}

main().catch((error: unknown) => {
  console.error(errorMessage(error));
  process.exitCode = 1;
});
