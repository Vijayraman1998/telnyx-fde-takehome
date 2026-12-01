import { readFile, writeFile } from "node:fs/promises";
import { PRODUCT_TYPES, PURCHASE_CHANNELS } from "../edge/src/seed.js";

const EDGE = "https://vguard-service-5b4caf94-e.telnyxcompute.com";
const API = "https://api.telnyx.com/v2";
const ASSISTANT_NAME = "V-Guard Service Line (unofficial demo)";
const MCP_NAME = "vguard-service";
const MODEL = "openai/gpt-5.4-mini";
const TRANSCRIPTION = { model: "azure/fast", language: "en-IN", region: "centralindia" } as const;
const HUMAN_EDGE = "The caller has asked to speak with a person, an agent or customer care, asked to be transferred, asked to talk in a language other than English, or could not be understood after two tries.";

const PROMPTS_PATH = "assistant/prompts.md";
const ASSISTANT_PATH = "assistant/assistant.json";
const MCP_PATH = "assistant/mcp-server.json";
const DEPLOYED_PATH = "assistant/deployed.json";
const TOOLS_PATH = "assistant/tools.json";
const DRY_RUN_MCP_ID = "__MCP_SERVER_ID__";

const ACTION_TOOL_NAMES = ["create_complaint", "register_installation", "log_call"] as const;
type ActionToolName = (typeof ACTION_TOOL_NAMES)[number];
type ToolIds = Record<ActionToolName | "hangup", string>;

interface BodyParameter {
  type: "string" | "boolean";
  description: string;
  enum?: readonly string[];
  pattern?: string;
}

interface ActionToolSpec {
  description: string;
  properties: Record<string, BodyParameter>;
  required: string[];
  resultVariable: string;
}

const productType: BodyParameter = {
  type: "string",
  enum: PRODUCT_TYPES,
  description: "the catalog product type",
};
const product: BodyParameter = { type: "string", description: "the product in the caller's words" };
const problem: BodyParameter = { type: "string", description: "the problem in the caller's own words" };
const model: BodyParameter = { type: "string", description: "model name only if the caller said it" };
const purchaseChannel: BodyParameter = {
  type: "string",
  enum: PURCHASE_CHANNELS,
  description: "exactly what the caller said when asked where they bought it; never assume online",
};
const purchasePlaceWords: BodyParameter = {
  type: "string",
  description: "The caller's own words when asked where they bought it, for example 'from Amazon' or 'the Reliance Digital shop'. Ask the caller; never fill this in yourself.",
};
const whatsapp: BodyParameter = { type: "boolean", description: "true if the caller said this number has WhatsApp" };
const area: BodyParameter = {
  type: "string",
  description: "the visit address or landmark the caller gave, or the address on file if they chose it",
};
const pincode: BodyParameter = {
  type: "string",
  pattern: "^\\d{6}$",
  description: "six digits the caller said, or the pincode on file if they chose that address; never guess",
};
const pincodeUnknown: BodyParameter = {
  type: "boolean",
  description: "true when the caller said they do not know the pincode of the visit address. Pass the caller's words in pincode_unknown_words.",
};
const pincodeUnknownWords: BodyParameter = {
  type: "string",
  description: "required when pincode_unknown is true: the caller's exact words from this call saying they do not know the pincode, for example 'I don't know the pincode'.",
};

const ACTION_TOOL_SPECS: Record<ActionToolName, ActionToolSpec> = {
  create_complaint: {
    description: "Use only to register a problem with a product the caller owns.",
    properties: {
      product_type: productType,
      product,
      problem,
      purchase_channel: purchaseChannel,
      purchase_place_words: purchasePlaceWords,
      whatsapp,
      area,
      pincode,
      pincode_unknown: pincodeUnknown,
      pincode_unknown_words: pincodeUnknownWords,
    },
    required: ["product_type", "product", "problem", "purchase_channel", "purchase_place_words", "whatsapp", "area"],
    resultVariable: "complaint_result",
  },
  register_installation: {
    description: "Use only when the caller asks for a NEW product to be installed. Not for questions about an existing installation or visit (use get_ticket_status) and not for a faulty product (use create_complaint).",
    properties: {
      product_type: productType,
      product,
      model,
      purchase_channel: purchaseChannel,
      purchase_place_words: purchasePlaceWords,
      purchase_date: {
        type: "string",
        description: "required for store or canteen purchases: when the caller said they bought it, as YYYY-MM-DD or YYYY-MM, or their words if only rough",
      },
      whatsapp: { ...whatsapp, description: "required for store or canteen purchases: true if the caller said this number has WhatsApp" },
      area: { ...area, description: "required for store or canteen purchases: the visit address or landmark the caller gave, or the address on file if they chose it" },
      pincode: { ...pincode, description: "required for store or canteen purchases unless pincode_unknown is true: six digits the caller said, or the pincode on file if they chose that address; never guess" },
      pincode_unknown: { ...pincodeUnknown, description: "for store or canteen purchases, true when the caller said they do not know the pincode of the visit address. Pass the caller's words in pincode_unknown_words." },
      pincode_unknown_words: pincodeUnknownWords,
    },
    required: ["product_type", "product", "purchase_channel", "purchase_place_words"],
    resultVariable: "installation_result",
  },
  log_call: {
    description: "Use to log the call with a reason type and one-line reason when the caller wants a person or a transfer, asks for another language, cannot be understood, or has a problem this line cannot solve on the call.",
    properties: {
      reason_type: {
        type: "string",
        enum: ["agent_request", "other_language", "not_understood", "overdue_ticket", "other"],
        description: "the category of the reason for logging the call",
      },
      reason: { type: "string", description: "one line on why the call is being logged" },
    },
    required: ["reason_type", "reason"],
    resultVariable: "call_logged",
  },
};

const STORE_FIELD_MAPPINGS = [
  { tool_name: "check_pincode", fields: ["pincode_serviceable", "customer_first_name"] },
  { tool_name: "lookup_product", fields: ["product_route", "safety_issue"] },
  { tool_name: "get_ticket_status", fields: ["ticket_result", "ticket_overdue"] },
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
  installation_result: "pending",
  ticket_result: "pending",
  call_logged: "pending",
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
  actions?: ActionToolName[];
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
  shared_tool_ids?: string[];
  tools_mode?: "append";
}

interface SpeakNode {
  type: "speak";
  id: string;
  name: string;
  message: string;
  position: Position;
  shared_tool_ids?: string[];
  tools_mode?: "append";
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

interface ApiToolResource {
  id: string;
  display_name: string;
  type: string;
}

class ReportedApiError extends Error {
  constructor(readonly status: number) {
    super("Telnyx API request failed");
  }
}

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
      const header = trimmed.match(/^## (\S+) \[(prompt|speak)\] (.+)$/);
      if (!header) {
        throw new Error(`Invalid node header at ${PROMPTS_PATH}:${lineNumber}: ${trimmed}`);
      }

      const [rawTitle, ...options] = header[3].split(" | ");
      const title = rawTitle.trim();
      let mode: "replace" | undefined;
      let actions: ActionToolName[] | undefined;
      for (const option of options) {
        if (option === "mode: replace" && mode === undefined) {
          mode = "replace";
          continue;
        }
        if (option.startsWith("actions: ") && actions === undefined) {
          const names = option.slice("actions: ".length).split(",").map((name) => name.trim());
          if (names.every((name): name is ActionToolName => ACTION_TOOL_NAMES.some((toolName) => toolName === name))) {
            actions = names;
            continue;
          }
        }
        throw new Error(`Invalid node header at ${PROMPTS_PATH}:${lineNumber}: ${trimmed}`);
      }
      if (!title) {
        throw new Error(`Invalid node header at ${PROMPTS_PATH}:${lineNumber}: ${trimmed}`);
      }

      current = {
        kind: "node",
        line: lineNumber,
        id: header[1],
        nodeKind: header[2] as NodeKind,
        title,
        mode,
        actions,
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

function buildFlow(parsed: ParsedPrompts, toolIds: ToolIds): ParsedFlow {
  const ids = new Set(parsed.rawNodes.map((node) => node.id));
  const nodes: FlowNode[] = [];
  const edges: FlowEdge[] = [];

  for (const [index, raw] of parsed.rawNodes.entries()) {
    if (raw.textBlocks.length !== 1) {
      throw new Error(`Node ${raw.id} at ${PROMPTS_PATH}:${raw.line} must have exactly one text block`);
    }

    const position = positionFor(raw.id, index);
    const actionFields = raw.nodeKind !== "prompt"
      ? {}
      : raw.id === "N13"
        ? {
            shared_tool_ids: [toolIds.hangup],
            tools_mode: "append" as const,
          }
        : {
            shared_tool_ids: ACTION_TOOL_NAMES.map((name) => toolIds[name]),
            tools_mode: "append" as const,
          };
    if (raw.nodeKind === "prompt") {
      nodes.push({
        type: "prompt",
        id: raw.id,
        name: raw.title,
        instructions: raw.textBlocks[0],
        instructions_mode: raw.mode === "replace" ? "replace" : "append",
        position,
        ...actionFields,
      });
    } else {
      if (raw.mode) {
        throw new Error(`Speak node ${raw.id} cannot set instructions_mode`);
      }
      nodes.push({ type: "speak", id: raw.id, name: raw.title, message: raw.textBlocks[0], position, ...actionFields });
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

function buildToolBody(name: ActionToolName) {
  const spec = ACTION_TOOL_SPECS[name];
  return {
    type: "webhook",
    display_name: name,
    timeout_ms: 8000,
    webhook: {
      name,
      description: spec.description,
      url: `${EDGE}/actions/${name}`,
      method: "POST",
      body_parameters: {
        type: "object",
        properties: spec.properties,
        required: spec.required,
        additionalProperties: false,
      },
      preset_body_fields: {
        conv: "{{telnyx_conversation_id}}",
        caller: "{{telnyx_end_user_target}}",
        node: "{{active_flow_node_id}}",
      },
      store_fields_as_variables: [
        { name: spec.resultVariable, value_path: spec.resultVariable },
      ],
    },
  };
}

function buildToolBodies(): Record<ActionToolName, ReturnType<typeof buildToolBody>> {
  return Object.fromEntries(ACTION_TOOL_NAMES.map((name) => [name, buildToolBody(name)])) as Record<
    ActionToolName,
    ReturnType<typeof buildToolBody>
  >;
}

function dryRunToolIds(): ToolIds {
  return {
    create_complaint: "__CREATE_COMPLAINT_TOOL_ID__",
    register_installation: "__REGISTER_INSTALLATION_TOOL_ID__",
    log_call: "__LOG_CALL_TOOL_ID__",
    hangup: "tool-hangup-dry-run",
  };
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
    transcription: TRANSCRIPTION,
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

function printSummary(assistantId: string, flow: ParsedFlow, hangupId: string): void {
  const counts = edgeCounts(flow.edges);
  console.log(
    `assistant=${assistantId} nodes=${flow.nodes.length} edges=${flow.edges.length} ` +
      `expression=${counts.expression} llm=${counts.llm} default=${counts.default} actions=every-step`,
  );
  console.log(`hangup=${hangupId} on N13`);
  console.log(`transcription=${TRANSCRIPTION.model} ${TRANSCRIPTION.language} ${TRANSCRIPTION.region}`);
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
    throw new ReportedApiError(response.status);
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

function listTools(payload: unknown, path: string): ApiToolResource[] {
  if (!isRecord(payload) || !Array.isArray(payload.data)) {
    throw new Error(`Unexpected response from ${path}: expected a data array`);
  }
  return payload.data.map((item, index) => {
    if (
      !isRecord(item) || typeof item.id !== "string" || typeof item.display_name !== "string" ||
      typeof item.type !== "string"
    ) {
      throw new Error(`Unexpected response from ${path}: invalid tool at data[${index}]`);
    }
    return { id: item.id, display_name: item.display_name, type: item.type };
  });
}

async function listAllTools(apiKey: string): Promise<ApiToolResource[]> {
  const listPath = "/ai/tools";
  const tools: ApiToolResource[] = [];
  let path = listPath;

  while (true) {
    const payload = await apiRequest(apiKey, "GET", path);
    tools.push(...listTools(payload, path));
    if (!isRecord(payload) || !isRecord(payload.meta)) return tools;

    const { page_number: pageNumber, total_pages: totalPages } = payload.meta;
    if (typeof pageNumber !== "number" || typeof totalPages !== "number" || pageNumber >= totalPages) {
      return tools;
    }
    path = `${listPath}?page[number]=${pageNumber + 1}`;
  }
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

async function pushTools(
  apiKey: string,
  bodies: ReturnType<typeof buildToolBodies>,
): Promise<ToolIds> {
  const listPath = "/ai/tools";
  const existingTools = await listAllTools(apiKey);
  const toolIds = {} as ToolIds;

  for (const name of ACTION_TOOL_NAMES) {
    const body = bodies[name];
    const existing = existingTools.find((tool) => tool.display_name === name);
    if (!existing) {
      const payload = await apiRequest(apiKey, "POST", listPath, body);
      toolIds[name] = createdResourceId(payload, listPath);
      console.log(`${name}: created via POST ${listPath}`);
      continue;
    }

    const path = `${listPath}/${existing.id}`;
    try {
      await apiRequest(apiKey, "PATCH", path, body);
      toolIds[name] = existing.id;
      console.log(`${name}: updated via PATCH ${path}`);
    } catch (error: unknown) {
      if (!(error instanceof ReportedApiError) || (error.status !== 404 && error.status !== 405)) {
        throw error;
      }
      await apiRequest(apiKey, "DELETE", path);
      const payload = await apiRequest(apiKey, "POST", listPath, body);
      toolIds[name] = createdResourceId(payload, listPath);
      console.log(`${name}: recreated via DELETE ${path} and POST ${listPath}`);
    }
  }

  const hangup = existingTools.find((tool) => tool.type === "hangup");
  if (hangup) {
    toolIds.hangup = hangup.id;
  } else {
    const payload = await apiRequest(apiKey, "POST", listPath, {
      type: "hangup",
      display_name: "Default hangup",
      tool_definition: {
        description: "To be used whenever the conversation has ended and it would be appropriate to hangup the call.",
      },
    });
    toolIds.hangup = createdResourceId(payload, listPath);
    console.log(`Default hangup: created via POST ${listPath}`);
  }

  const probe = existingTools.find((tool) => tool.display_name === "probe_wh2");
  if (probe) {
    const path = `${listPath}/${probe.id}`;
    await apiRequest(apiKey, "DELETE", path);
    console.log(`probe_wh2: deleted via DELETE ${path}`);
  }

  return toolIds;
}

async function deleteLegacyTools(apiKey: string): Promise<void> {
  const listPath = "/ai/tools";
  const existingTools = listTools(await apiRequest(apiKey, "GET", listPath), listPath);
  const legacyTools = existingTools.filter((tool) =>
    tool.display_name === "book_installation" || tool.display_name === "request_human"
  );
  for (const tool of legacyTools) {
    const path = `${listPath}/${tool.id}`;
    await apiRequest(apiKey, "DELETE", path);
    console.log(`${tool.display_name}: deleted via DELETE ${path}`);
  }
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
  const parsed = parseMarkdown(await readFile(PROMPTS_PATH, "utf8"));
  const placeholderToolIds = dryRunToolIds();
  const validatedFlow = buildFlow(parsed, placeholderToolIds);
  const toolBodies = buildToolBodies();
  await writeJson(TOOLS_PATH, toolBodies);

  if (dryRun) {
    await writeJson(MCP_PATH, buildMcpBody());
    await writeJson(ASSISTANT_PATH, buildAssistantBody(validatedFlow, DRY_RUN_MCP_ID));
    printSummary("dry-run", validatedFlow, placeholderToolIds.hangup);
    return;
  }

  const apiKey = process.env.TELNYX_API_KEY;
  if (!apiKey) {
    throw new Error("TELNYX_API_KEY is required (load .env before running this script)");
  }

  const toolIds = await pushTools(apiKey, toolBodies);
  const flow = buildFlow(parsed, toolIds);
  const mcpBody = buildMcpBody();
  const mcpServerId = await pushMcpServer(apiKey, mcpBody);
  const assistantId = await pushAssistant(apiKey, buildAssistantBody(flow, mcpServerId));
  await deleteLegacyTools(apiKey);
  await writeJson(DEPLOYED_PATH, {
    assistant_id: assistantId,
    mcp_server_id: mcpServerId,
    tool_ids: toolIds,
    pushed_at: new Date().toISOString(),
  });
  printSummary(assistantId, flow, toolIds.hangup);
}

main().catch((error: unknown) => {
  if (!(error instanceof ReportedApiError)) {
    console.error(error instanceof Error ? error.message : String(error));
  }
  process.exitCode = 1;
});
