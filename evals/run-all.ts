/// <reference path="./node-shims.d.ts" />

declare const process: {
  execPath: string;
  exitCode: number;
};

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { defaultRunDirectory, errorMessage } from "./lib.js";

function runStep(args: string[]): boolean {
  const tsxCli = join("node_modules", "tsx", "dist", "cli.mjs");
  const result = existsSync(tsxCli)
    ? spawnSync(process.execPath, [tsxCli, ...args], { stdio: "inherit" })
    : spawnSync(`npx tsx ${args.join(" ")}`, { shell: true, stdio: "inherit" });
  if (result.error) {
    console.error(errorMessage(result.error));
    return false;
  }
  return result.status === 0;
}

function main(): void {
  const out = defaultRunDirectory();
  const steps = [
    ["evals/run-chat.ts", "--all", "--out", out],
    ["evals/judge-correctness.ts", out],
    ["evals/judge-naturalness.ts", out],
  ];
  let succeeded = true;
  for (const step of steps) {
    if (!runStep(step)) {
      succeeded = false;
      console.error(`Step failed (continuing so later reports are still attempted): ${step.join(" ")}`);
    }
  }
  console.log(`Report: ${join(out, "report.md")}`);
  if (!succeeded) {
    process.exitCode = 1;
  }
}

main();
