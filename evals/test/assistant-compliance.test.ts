import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import test from "node:test";

interface EdgeTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

interface AssistantDocument {
  transcription: {
    model: string;
    language: string;
    region: string;
  };
  conversation_flow: {
    nodes: Array<Record<string, unknown>>;
  };
}

type ToolDocuments = Record<string, {
  webhook: {
    description: string;
    body_parameters: Record<string, unknown>;
  };
}>;

const FORBIDDEN_TEXT = /SMS|slot|service executive|book_installation|request_human|get_slots|http|POST|https?:\/\/|www\./i;

const prompts = await readFile("assistant/prompts.md", "utf8");
execFileSync("npx", ["tsx", "scripts/push-assistant.ts", "--dry-run"], {
  cwd: ".",
  encoding: "utf8",
  shell: true,
  stdio: ["ignore", "pipe", "pipe"],
});
const assistant = JSON.parse(await readFile("assistant/assistant.json", "utf8")) as AssistantDocument;
const toolDocuments = JSON.parse(await readFile("assistant/tools.json", "utf8")) as ToolDocuments;
const edgeToolsModulePath = "../../edge/src/tools/index.ts";
const { TOOLS } = await import(edgeToolsModulePath) as { TOOLS: EdgeTool[] };

test("the dry-run assistant has the exact Azure Indian English transcription", () => {
  assert.deepEqual(assistant.transcription, {
    model: "azure/fast",
    language: "en-IN",
    region: "centralindia",
  });
});

test("the dry-run N1 message is the exact greeting in prompts.md", () => {
  const match = /## N1 \[speak\][^\n]*\r?\n\s*```text\r?\n([^\n]+)\r?\n```/.exec(prompts);
  assert.ok(match, "N1 greeting text block exists");
  const greeting = match[1].trim();
  const node = assistant.conversation_flow.nodes.find((candidate) => candidate.id === "N1");
  assert.equal(node?.message, greeting);
});

test("the dry run attaches the hangup tool to N13 only", () => {
  const hangupId = "tool-hangup-dry-run";
  for (const node of assistant.conversation_flow.nodes) {
    if (node.id === "N13") {
      assert.deepEqual(node.shared_tool_ids, [hangupId]);
    } else {
      assert.ok(!Array.isArray(node.shared_tool_ids) || !node.shared_tool_ids.includes(hangupId));
    }
  }
});

test("prompts and tool descriptions contain no removed or technical language", () => {
  assert.doesNotMatch(prompts, FORBIDDEN_TEXT, "assistant/prompts.md");
  for (const tool of TOOLS) {
    assert.doesNotMatch(tool.description, FORBIDDEN_TEXT, `${tool.name} description`);
    const properties = tool.inputSchema.properties as Record<string, { description?: unknown }>;
    for (const [name, property] of Object.entries(properties)) {
      assert.equal(typeof property.description, "string", `${tool.name}.${name} description`);
      assert.doesNotMatch(property.description as string, FORBIDDEN_TEXT, `${tool.name}.${name} description`);
    }
  }
  for (const [name, document] of Object.entries(toolDocuments)) {
    assert.doesNotMatch(document.webhook.description, FORBIDDEN_TEXT, `${name} webhook description`);
  }
});

test("webhook body parameters exactly match the edge input schemas", () => {
  for (const name of ["create_complaint", "register_installation", "log_call"] as const) {
    const edgeTool = TOOLS.find((tool) => tool.name === name);
    assert.ok(edgeTool, `${name} edge tool exists`);
    assert.deepEqual(toolDocuments[name].webhook.body_parameters, edgeTool.inputSchema, name);
  }
});
