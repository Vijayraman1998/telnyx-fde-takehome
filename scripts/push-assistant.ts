import { readFile, writeFile } from "node:fs/promises";

const EDGE = "https://vguard-service-5b4caf94-e.telnyxcompute.com";
const API = "https://api.telnyx.com/v2";
const ASSISTANT_NAME = "V-Guard Service Line (unofficial demo)";
const MCP_NAME = "vguard-service";
const MODEL = "openai/gpt-5.4-mini";
const HUMAN_EDGE = "The caller has asked to speak with a person, an agent or customer care, or has agreed to be connected to one.";

const PROMPTS_PATH = "assistant/prompts.md";
const ASSISTANT_PATH = "assistant/assistant.json";
const MCP_PATH = "assistant/mcp-server.json";
const DEPLOYED_PATH = "assistant/deployed.json";
const DRY_RUN_MCP_ID = "__MCP_SERVER_ID__";

const STORE_FIELD_MAPPINGS = [
  { tool_name: "check_pincode", fields: ["pincode_serviceable", "customer_first_name"] },
  { tool_name: "lookup_product", fields: ["product_route", "safety_issue"] },
  { tool_name: "create_complaint", fields: ["complaint_result"] },
  { tool_name: "book_installation", fields: ["booking_result"] },
  { tool_name: "get_ticket_status", fields: ["ticket_result", "ticket_overdue"] },
  { tool_name: "request_human", fields: ["human_route"] },
] as const;

const DYNAMIC_VARIABLE_DEFAULTS = {
  is_registered: "false",
  customer_first_name: "",
  products_on_file_spoken: "",
  address_short: "",
  visit_pincode: "",
  trace_id: "",
  pincode_serviceable: "pending",
  product_route: "pending",
  complaint_result: "pending",
  booking_result: "pending",
  ticket_result: "pending",
  human_route: "pending",
  ticket_overdue: "false",
  safety_issue: "false",
} as const;

type NodeKind = "prompt" | "speak";

interface RawGlobal {
  kind: "global";
  line: number;
  textBlocks: string[];
  edgeBlocks: EdgeBlock[];
}

interface RawNode {
  kind: "node";
  line: number;
  id: string;
  nodeKind: NodeKind;
  title: string;
  mode?: "replace";
  textBlocks: string[];
  edgeBlocks: EdgeBlock[];
}

type RawSection = RawGlobal | RawNode;

interface EdgeBlock {
  content: string;
  line: number;
}

interface Position {
  x: number;
  y: number;
}

interface PromptNode {
  type: "prompt";
  id: string;
  name: string;
  instructions: string;
  instructions_mode: "append" | "replace";
  position: Position;
}

interface SpeakNode {
  type: "speak";
  id: string;
  name: string;
  message: string;
  position: Position;
}

type FlowNode = PromptNode | SpeakNode;

type EdgeCondition =
  | { type: "llm"; prompt: string }
  | { type: "default" }
  | {
      type: "expression";
      expression: {
        type: "comparison";
        op: "==" | ">=";
        left: { type: "variable"; name: string };
        right:
          | { type: "string_literal"; value: string }
          | { type: "number_literal"; value: number };
      };
    };

interface FlowEdge {
  id: string;
  start_node_id: string;
  target: { type: "node"; node_id: string };
  condition: EdgeCondition;
}

interface EdgeSpec {
  target: string;
  line: number;
  condition: EdgeCondition;
}

interface ParsedPrompts {
  instructions: string;
  rawNodes: RawNode[];
}

interface ParsedFlow {
  instructions: string;
  nodes: FlowNode[];
  edges: FlowEdge[];
  startNodeId: string;
}

interface ApiResource {
  id: string;
  name: string;
}

class ReportedApiError extends Error {}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function writeJson(path: string, value: unknown): Promise<void> {
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function parseMarkdown(markdown: string): ParsedPrompts {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const sections: RawSection[] = [];
  let current: RawSection | undefined;
  let fence: { language: string; line: number; lines: string[] } | undefined;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const trimmed = line.trim();
    const lineNumber = index + 1;

    if (fence) {
      if (trimmed === "```") {
        if (current && fence.language === "text") {
          current.textBlocks.push(fence.lines.join("\n").trim());
        } else if (current && fence.language === "edges") {
          current.edgeBlocks.push({ content: fence.lines.join("\n"), line: fence.line });
        }
        fence = undefined;
      } else {
        fence.lines.push(line);
      }
      continue;
    }

    const openingFence = trimmed.match(/^```([A-Za-z0-9_-]*)$/);
    if (openingFence) {
      fence = { language: openingFence[1], line: lineNumber, lines: [] };
      continue;
    }

    if (trimmed === "## GLOBAL") {
      current = { kind: "global", line: lineNumber, textBlocks: [], edgeBlocks: [] };
      sections.push(current);
      continue;
    }

    if (trimmed.startsWith("## ")) {
      const header = trimmed.match(/^## (\S+) \[(prompt|speak)\] (.+?)(?: \| mode: (replace))?$/);
      if (!header) {
        throw new Error(`Invalid node header at ${PROMPTS_PATH}:${lineNumber}: ${trimmed}`);
      }
      current = {
        kind: "node",
        line: lineNumber,
        id: header[1],
        nodeKind: header[2] as NodeKind,
        title: header[3].trim(),
        mode: header[4] as "replace" | undefined,
        textBlocks: [],
        edgeBlocks: [],
      };
      sections.push(current);
    }
  }

  if (fence) {
    throw new Error(`Unclosed \`\`\`${fence.language} block at ${PROMPTS_PATH}:${fence.line}`);
  }

  const globals = sections.filter((section): section is RawGlobal => section.kind === "global");
  if (globals.length !== 1) {
    throw new Error(`Expected exactly one ## GLOBAL section; found ${globals.length}`);
  }
  if (globals[0].textBlocks.length !== 1) {
    throw new Error(`GLOBAL at line ${globals[0].line} must have exactly one text block`);
  }

  const rawNodes = sections.filter((section): section is RawNode => section.kind === "node");
  if (rawNodes.length === 0) {
    throw new Error("No assistant nodes found");
  }

  const ids = new Set<string>();
  for (const node of rawNodes) {
    if (ids.has(node.id)) {
      throw new Error(`Duplicate node id ${node.id} at ${PROMPTS_PATH}:${node.line}`);
    }
    ids.add(node.id);
  }

  return { instructions: globals[0].textBlocks[0], rawNodes };
}

function expressionEdge(
  variable: string,
  op: "==" | ">=",
  value: string | number,
  target: string,
  line: number,
): EdgeSpec {
  return {
    target,
    line,
    condition: {
      type: "expression",
      expression: {
        type: "comparison",
        op,
        left: { type: "variable", name: variable },
        right: typeof value === "number"
          ? { type: "number_literal", value }
          : { type: "string_literal", value },
      },
    },
  };
}

function parseEdges(node: RawNode): EdgeSpec[] {
  if (node.edgeBlocks.length !== 1) {
    throw new Error(`Node ${node.id} must have exactly one edges block`);
  }

  const block = node.edgeBlocks[0];
  const specs: EdgeSpec[] = [];
  const lines = block.content.split("\n");

  for (let index = 0; index < lines.length; index += 1) {
    const text = lines[index].trim();
    if (!text) continue;
    const line = block.line + index + 1;

    if (text === "human") {
      specs.push({ target: "N7", line, condition: { type: "llm", prompt: HUMAN_EDGE } });
      continue;
    }
    if (text === "duration") {
      specs.push(expressionEdge("telnyx_conversation_duration_secs", ">=", 420, "N7", line));
      continue;
    }

    const defaultMatch = text.match(/^default\s*->\s*(\S+)$/);
    if (defaultMatch) {
      specs.push({ target: defaultMatch[1], line, condition: { type: "default" } });
      continue;
    }

    const expressionMatch = text.match(/^expr:\s*([A-Za-z_][A-Za-z0-9_]*)\s*==\s*"([^"]*)"\s*->\s*(\S+)$/);
    if (expressionMatch) {
      specs.push(expressionEdge(expressionMatch[1], "==", expressionMatch[2], expressionMatch[3], line));
      continue;
    }

    const llmMatch = text.match(/^llm:\s*(.+?)\s*->\s*(\S+)$/);
    if (llmMatch) {
      specs.push({ target: llmMatch[2], line, condition: { type: "llm", prompt: llmMatch[1].trim() } });
      continue;
    }

    throw new Error(`Invalid edge for ${node.id} at ${PROMPTS_PATH}:${line}: ${text}`);
  }

  return specs;
}

function positionFor(id: string, index: number): Position {
  let y = 240;
  if (id.startsWith("N4")) y = 0;
  else if (id.startsWith("N5")) y = 240;
  else if (id === "N6") y = 480;
  else if (["N7", "N9", "N10"].includes(id)) y = 720;
  return { x: index * 320, y };
}

function buildFlow(parsed: ParsedPrompts): ParsedFlow {
  const ids = new Set(parsed.rawNodes.map((node) => node.id));
  const nodes: FlowNode[] = [];
  const edges: FlowEdge[] = [];

  for (const [index, raw] of parsed.rawNodes.entries()) {
    if (raw.textBlocks.length !== 1) {
      throw new Error(`Node ${raw.id} at ${PROMPTS_PATH}:${raw.line} must have exactly one text block`);
    }

    const position = positionFor(raw.id, index);
    if (raw.nodeKind === "prompt") {
      nodes.push({
        type: "prompt",
        id: raw.id,
        name: raw.title,
        instructions: raw.textBlocks[0],
        instructions_mode: raw.mode === "replace" ? "replace" : "append",
        position,
      });
    } else {
      if (raw.mode) {
        throw new Error(`Speak node ${raw.id} cannot set instructions_mode`);
      }
      nodes.push({ type: "speak", id: raw.id, name: raw.title, message: raw.textBlocks[0], position });
    }

    const specs = parseEdges(raw);
    const defaultCount = specs.filter((spec) => spec.condition.type === "default").length;
    if (raw.nodeKind === "prompt" && defaultCount > 0) {
      throw new Error(`Prompt node ${raw.id} cannot have a default edge`);
    }
    if (raw.nodeKind === "speak" && (defaultCount !== 1 || specs.length !== 1)) {
      throw new Error(`Speak node ${raw.id} must have exactly one default edge and no other edges`);
    }

    for (const [edgeIndex, spec] of specs.entries()) {
      if (!ids.has(spec.target)) {
        throw new Error(`Edge from ${raw.id} at ${PROMPTS_PATH}:${spec.line} targets unknown node ${spec.target}`);
      }
      edges.push({
        id: `e_${raw.id}_${edgeIndex + 1}`,
        start_node_id: raw.id,
        target: { type: "node", node_id: spec.target },
        condition: spec.condition,
      });
    }
  }

  return { instructions: parsed.instructions, nodes, edges, startNodeId: nodes[0].id };
}

function buildMcpBody() {
  return {
    name: MCP_NAME,
    type: "http",
    url: `${EDGE}/mcp`,
    extra_meta: {
      conv: "{{telnyx_conversation_id}}",
      caller: "{{telnyx_end_user_target}}",
      node: "{{active_flow_node_id}}",
    },
    store_fields_as_variables: STORE_FIELD_MAPPINGS.flatMap(({ tool_name, fields }) =>
      fields.map((name) => ({ tool_name, name, value_path: name })),
    ),
  };
}

function buildAssistantBody(flow: ParsedFlow, mcpServerId: string) {
  return {
    model: MODEL,
    name: ASSISTANT_NAME,
    instructions: flow.instructions,
    mcp_servers: [{ id: mcpServerId }],
    dynamic_variables_webhook_url: `${EDGE}/dv`,
    dynamic_variables_webhook_timeout_ms: 1500,
    dynamic_variables: { ...DYNAMIC_VARIABLE_DEFAULTS },
    conversation_flow: {
      start_node_id: flow.startNodeId,
      nodes: flow.nodes,
      edges: flow.edges,
    },
  };
}

function edgeCounts(edges: FlowEdge[]): { expression: number; llm: number; default: number } {
  const counts = { expression: 0, llm: 0, default: 0 };
  for (const edge of edges) counts[edge.condition.type] += 1;
  return counts;
}

function printSummary(assistantId: string, flow: ParsedFlow): void {
  const counts = edgeCounts(flow.edges);
  console.log(
    `assistant=${assistantId} nodes=${flow.nodes.length} edges=${flow.edges.length} ` +
      `expression=${counts.expression} llm=${counts.llm} default=${counts.default}`,
  );
}

async function apiRequest(apiKey: string, method: string, path: string, body?: unknown): Promise<unknown> {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = text;
    }
  }

  if (!response.ok) {
    const errors = isRecord(payload) && "errors" in payload ? payload.errors : payload;
    console.error(`${method} ${path} failed with HTTP ${response.status}`);
    console.error(`errors: ${JSON.stringify(errors, null, 2)}`);
    throw new ReportedApiError("Telnyx API request failed");
  }
  return payload;
}

function listResources(payload: unknown, path: string): ApiResource[] {
  if (!isRecord(payload) || !Array.isArray(payload.data)) {
    throw new Error(`Unexpected response from ${path}: expected a data array`);
  }
  return payload.data.map((item, index) => {
    if (!isRecord(item) || typeof item.id !== "string" || typeof item.name !== "string") {
      throw new Error(`Unexpected response from ${path}: invalid resource at data[${index}]`);
    }
    return { id: item.id, name: item.name };
  });
}

function createdResourceId(payload: unknown, path: string): string {
  if (isRecord(payload)) {
    if (typeof payload.id === "string") {
      return payload.id;
    }
    if (isRecord(payload.data) && typeof payload.data.id === "string") {
      return payload.data.id;
    }
  }
  throw new Error(`Unexpected response from ${path}: expected id or data.id`);
}

async function pushMcpServer(apiKey: string, body: ReturnType<typeof buildMcpBody>): Promise<string> {
  const listPath = "/ai/mcp_servers";
  const existing = listResources(await apiRequest(apiKey, "GET", listPath), listPath)
    .find((server) => server.name === MCP_NAME);
  const path = existing ? `${listPath}/${existing.id}` : listPath;
  const payload = await apiRequest(apiKey, existing ? "PUT" : "POST", path, body);
  const id = createdResourceId(payload, path);
  await writeJson(MCP_PATH, body);
  return id;
}

async function pushAssistant(apiKey: string, body: ReturnType<typeof buildAssistantBody>): Promise<string> {
  await writeJson(ASSISTANT_PATH, body);
  const listPath = "/ai/assistants";
  const existing = listResources(await apiRequest(apiKey, "GET", listPath), listPath)
    .find((assistant) => assistant.name === ASSISTANT_NAME);
  const path = existing ? `${listPath}/${existing.id}` : listPath;
  const payload = await apiRequest(apiKey, "POST", path, body);
  return createdResourceId(payload, path);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length === 1 && args[0] !== "--dry-run")) {
    throw new Error("Usage: npx tsx scripts/push-assistant.ts [--dry-run]");
  }
  const dryRun = args[0] === "--dry-run";
  const flow = buildFlow(parseMarkdown(await readFile(PROMPTS_PATH, "utf8")));

  if (dryRun) {
    await writeJson(ASSISTANT_PATH, buildAssistantBody(flow, DRY_RUN_MCP_ID));
    printSummary("dry-run", flow);
    return;
  }

  const apiKey = process.env.TELNYX_API_KEY;
  if (!apiKey) {
    throw new Error("TELNYX_API_KEY is required (load .env before running this script)");
  }

  const mcpBody = buildMcpBody();
  const mcpServerId = await pushMcpServer(apiKey, mcpBody);
  const assistantId = await pushAssistant(apiKey, buildAssistantBody(flow, mcpServerId));
  await writeJson(DEPLOYED_PATH, {
    assistant_id: assistantId,
    mcp_server_id: mcpServerId,
    pushed_at: new Date().toISOString(),
  });
  printSummary(assistantId, flow);
}

main().catch((error: unknown) => {
  if (!(error instanceof ReportedApiError)) {
    console.error(error instanceof Error ? error.message : String(error));
  }
  process.exitCode = 1;
});
