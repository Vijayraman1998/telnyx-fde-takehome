// Re-export the actor class from the entry point so it is bundled and shipped
// with the function (the runtime resolves the [[actors]] type here; the
// exported class name must equal the type).
export { Counter } from "./counter";

import { capture } from "./capture";

type LogDetails = Record<string, unknown>;
type JsonObject = Record<string, unknown>;
type RpcId = string | number | null;

interface RpcReply {
  jsonrpc: "2.0";
  id: RpcId;
  result?: unknown;
  error?: { code: number; message: string };
}

interface McpLogEntry {
  method: string | null;
  tool_name: string | null;
  tool_arguments: unknown;
  params_meta: unknown;
}

function asObject(value: unknown): JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as JsonObject)
    : {};
}

function rpcResult(id: RpcId, result: unknown): RpcReply {
  return { jsonrpc: "2.0", id, result };
}

function handleRpcMessage(message: unknown): {
  response?: RpcReply;
  log: McpLogEntry;
} {
  const request = asObject(message);
  const method = typeof request.method === "string" ? request.method : null;
  const params = asObject(request.params);
  const log: McpLogEntry = {
    method,
    tool_name:
      method === "tools/call" && typeof params.name === "string"
        ? params.name
        : null,
    tool_arguments: method === "tools/call" ? params.arguments : undefined,
    params_meta: params._meta,
  };

  if (!("id" in request) || method === "notifications/initialized") {
    return { log };
  }

  const id: RpcId =
    typeof request.id === "string" ||
    typeof request.id === "number" ||
    request.id === null
      ? request.id
      : null;

  switch (method) {
    case "initialize":
      return {
        log,
        response: rpcResult(id, {
          protocolVersion:
            typeof params.protocolVersion === "string"
              ? params.protocolVersion
              : "2025-06-18",
          capabilities: { tools: {} },
          serverInfo: { name: "vguard-spike", version: "0.0.1" },
        }),
      };

    case "tools/list":
      return {
        log,
        response: rpcResult(id, {
          tools: [
            {
              name: "echo",
              inputSchema: {
                type: "object",
                properties: { text: { type: "string" } },
                required: ["text"],
              },
            },
            {
              name: "fail",
              inputSchema: { type: "object", properties: {} },
            },
          ],
        }),
      };

    case "tools/call": {
      const args = asObject(params.arguments);
      let result: unknown;

      if (params.name === "echo" && typeof args.text === "string") {
        result = {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                result: "ok",
                echoed: args.text,
                say: `You said ${args.text}.`,
              }),
            },
          ],
        };
      } else if (params.name === "fail") {
        result = {
          isError: true,
          content: [
            {
              type: "text",
              text: JSON.stringify({
                result: "error",
                say: "I couldn't reach our service system just now.",
              }),
            },
          ],
        };
      } else {
        const message =
          params.name === "echo"
            ? "Missing or invalid required argument: text"
            : `Unknown tool: ${String(params.name ?? "")}`;
        result = {
          isError: true,
          content: [{ type: "text", text: message }],
        };
      }

      return { log, response: rpcResult(id, result) };
    }

    default:
      return {
        log,
        response: {
          jsonrpc: "2.0",
          id,
          error: { code: -32601, message: "Method not found" },
        },
      };
  }
}

async function handleMcp(req: Request, details: LogDetails): Promise<Response> {
  const authorization = req.headers.get("authorization");
  details.auth_present = authorization !== null;
  details.auth_len = authorization?.length ?? 0;

  const body: unknown = await req.json();
  const isBatch = Array.isArray(body);
  const replies = (isBatch ? body : [body]).map(handleRpcMessage);
  const logs = replies.map((reply) => reply.log);

  details.rpc_method = isBatch ? logs.map((log) => log.method) : logs[0].method;
  details.tool_name = isBatch
    ? logs.map((log) => log.tool_name)
    : logs[0].tool_name;
  details.tool_arguments = isBatch
    ? logs.map((log) => log.tool_arguments)
    : logs[0].tool_arguments;
  details.params_meta = isBatch
    ? logs.map((log) => log.params_meta)
    : logs[0].params_meta;

  const responses = replies.flatMap((reply) =>
    reply.response ? [reply.response] : [],
  );

  if (responses.length === 0) {
    return new Response(null, { status: 202 });
  }

  return Response.json(isBatch ? responses : responses[0]);
}

async function route(
  req: Request,
  env: Env,
  url: URL,
  details: LogDetails,
): Promise<Response> {
  switch (`${req.method} ${url.pathname}`) {
    case "GET /health":
      return Response.json({ ok: true });

    case "GET /spike/debug": {
      const debugToken = (env as Env & { DEBUG_TOKEN?: string }).DEBUG_TOKEN;
      if (
        debugToken !== undefined &&
        req.headers.get("x-debug-token") !== debugToken
      ) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }

      const requested = Number(url.searchParams.get("n") ?? "10");
      const n = Number.isFinite(requested)
        ? Math.min(30, Math.max(0, Math.floor(requested)))
        : 10;
      const kind = url.searchParams.get("kind");
      const current = await env.KV.get<unknown>("dbg-index", { type: "json" });
      const index = Array.isArray(current)
        ? current.filter((value): value is string => typeof value === "string")
        : [];
      const keys = (
        kind === "dv" || kind === "mcp"
          ? index.filter((key) => key.startsWith(`dbg-${kind}-`))
          : index
      ).slice(0, n);
      const records = await Promise.all(
        keys.map((key) => env.KV.get<unknown>(key, { type: "json" })),
      );
      return Response.json({
        records: records.filter((record) => record !== null),
      });
    }

    case "GET /spike/actor": {
      const actor = await env.COUNTER.idFromName("demo").ping();
      return Response.json({ actor });
    }

    case "GET /spike/kv": {
      const wrote = new Date().toISOString();
      await env.KV.put("spike-test", wrote, { expirationTtl: 120 });
      const read = await env.KV.get("spike-test");
      return Response.json({ wrote, read });
    }

    case "POST /spike/dv": {
      const probeTurnTs = new Date().toISOString();
      const rawBody = await req.clone().text();
      await capture(env, "dv", req, rawBody);
      const body: unknown = await req.json();
      details.body = body;
      details.body_keys = Object.keys(asObject(body));

      const data = asObject(asObject(body).data);
      if ("payload" in data) {
        details.data_payload = data.payload;
      }
      const channel = asObject(data.payload).telnyx_conversation_channel;

      return Response.json({
        dynamic_variables: {
          spike_var: "hello from edge",
          is_registered: "true",
          probe_turn_ts: probeTurnTs,
          probe_channel: typeof channel === "string" ? channel : "unknown",
        },
      });
    }

    case "POST /mcp": {
      const rawBody = await req.clone().text();
      await capture(env, "mcp", req, rawBody);
      return handleMcp(req, details);
    }

    default:
      return new Response("Not found", { status: 404 });
  }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const startedAt = Date.now();
    const url = new URL(req.url);
    const details: LogDetails = {};
    let status = 500;

    try {
      const response = await route(req, env, url, details);
      status = response.status;
      return response;
    } catch {
      return Response.json({ error: "Internal server error" }, { status });
    } finally {
      console.log(
        JSON.stringify({
          ts: new Date(startedAt).toISOString(),
          route: url.pathname,
          method: req.method,
          status,
          latency_ms: Date.now() - startedAt,
          ...details,
        }),
      );
    }
  },
};
