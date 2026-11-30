import { TOOLS } from "./tools";
import { asObject, type JsonObject } from "./tools/common";
import type { CallerMeta } from "./tools/types";

type RpcId = string | number | null;

interface RpcReply {
  jsonrpc: "2.0";
  id: RpcId;
  result?: unknown;
  error?: { code: number; message: string };
}

export interface McpLogDetails {
  rpc_method?: unknown;
  tool?: unknown;
  conv?: string;
  node?: string | null;
  caller?: string | null;
  outcome?: unknown;
}

interface RpcOutcome {
  response?: RpcReply;
  method: string | null;
  tool: string | null;
  meta: CallerMeta;
  outcome: unknown;
}

function rpcResult(id: RpcId, result: unknown): RpcReply {
  return { jsonrpc: "2.0", id, result };
}

function callerMeta(value: unknown): CallerMeta {
  const meta = asObject(value);
  return {
    caller: typeof meta.caller === "string" && meta.caller.length > 0 ? meta.caller : null,
    conv: typeof meta.conv === "string" && meta.conv.length > 0 ? meta.conv : "none",
    node: typeof meta.node === "string" ? meta.node : null,
  };
}

function toolContent(payload: JsonObject): { content: [{ type: "text"; text: string }] } {
  return { content: [{ type: "text", text: JSON.stringify(payload) }] };
}

async function executeTool(name: string, rawArgs: unknown, env: Env, meta: CallerMeta): Promise<{ result: unknown; payload: JsonObject; outcome: unknown }> {
  const definition = TOOLS.find((tool) => tool.name === name);
  if (!definition) {
    const payload = { result: "error", next: "Use one of the available service tools with its required details." };
    return { result: toolContent(payload), payload, outcome: "error" };
  }

  const parsed = definition.schema.safeParse(rawArgs);
  let payload: JsonObject;
  if (!parsed.success) {
    payload = definition.validationError(rawArgs);
  } else {
    try {
      payload = await definition.run(parsed.data, { env, meta });
    } catch {
      payload = definition.systemError(rawArgs);
    }
  }

  return {
    result: toolContent(payload),
    payload,
    outcome: payload[definition.resultField] ?? (name === "get_slots" && !("booking_result" in payload) ? "ok" : "error"),
  };
}

async function handleRpcMessage(message: unknown, env: Env): Promise<RpcOutcome> {
  const request = asObject(message);
  const method = typeof request.method === "string" ? request.method : null;
  const params = asObject(request.params);
  const tool = method === "tools/call" && typeof params.name === "string" ? params.name : null;
  const meta = callerMeta(params._meta);

  if (!("id" in request) || method === "notifications/initialized") {
    return { method, tool, meta, outcome: null };
  }

  const id: RpcId = typeof request.id === "string" || typeof request.id === "number" || request.id === null
    ? request.id
    : null;

  switch (method) {
    case "initialize":
      return {
        method,
        tool,
        meta,
        outcome: "ok",
        response: rpcResult(id, {
          protocolVersion: typeof params.protocolVersion === "string" ? params.protocolVersion : "2025-06-18",
          capabilities: { tools: {} },
          serverInfo: { name: "vguard-spike", version: "0.0.1" },
        }),
      };

    case "tools/list":
      return {
        method,
        tool,
        meta,
        outcome: "ok",
        response: rpcResult(id, {
          tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
        }),
      };

    case "tools/call": {
      const call = await executeTool(tool ?? "", asObject(params.arguments), env, meta);
      return { method, tool, meta, outcome: call.outcome, response: rpcResult(id, call.result) };
    }

    default:
      return {
        method,
        tool,
        meta,
        outcome: "error",
        response: { jsonrpc: "2.0", id, error: { code: -32601, message: "Method not found" } },
      };
  }
}

export async function handleMcp(req: Request, env: Env, details: McpLogDetails = {}): Promise<Response> {
  const body: unknown = await req.json();
  const isBatch = Array.isArray(body);
  const outcomes = await Promise.all((isBatch ? body : [body]).map((message) => handleRpcMessage(message, env)));
  const replies = outcomes.flatMap((outcome) => outcome.response ? [outcome.response] : []);

  details.rpc_method = isBatch ? outcomes.map((outcome) => outcome.method) : outcomes[0].method;
  details.tool = isBatch ? outcomes.map((outcome) => outcome.tool) : outcomes[0].tool;
  details.outcome = isBatch ? outcomes.map((outcome) => outcome.outcome) : outcomes[0].outcome;
  details.conv = outcomes[0]?.meta.conv ?? "none";
  details.node = outcomes[0]?.meta.node ?? null;
  details.caller = outcomes[0]?.meta.caller ?? null;

  if (replies.length === 0) return new Response(null, { status: 202 });
  return Response.json(isBatch ? replies : replies[0]);
}
