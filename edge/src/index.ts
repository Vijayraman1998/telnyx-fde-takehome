export { ServiceDesk } from "./desk";

import { handleAction, type ActionLogDetails } from "./actions";
import { capture } from "./capture";
import { buildDvResponse, dvCaller, dvConversation } from "./dv";
import { handleMcp, type McpLogDetails } from "./mcp";
import { asObject } from "./tools/common";

type LogDetails = McpLogDetails & ActionLogDetails;

async function secret(env: Env, name: "ADMIN_TOKEN" | "DEBUG_TOKEN"): Promise<string> {
  try {
    return await env.SECRETS.get(name);
  } catch {
    return "";
  }
}

async function callerHash(caller: string | null | undefined): Promise<string | null> {
  if (!caller) return null;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(caller));
  return Array.from(new Uint8Array(digest).slice(0, 4), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function capturedResponse(
  env: Env,
  kind: "dv" | "mcp" | "action",
  req: Request,
  rawBody: string,
  response: Response,
  details: LogDetails,
  startedAt: number,
): Promise<Response> {
  const captured = { status: response.status, body: await response.clone().text() };
  const duration_ms = Date.now() - startedAt;
  void capture(env, kind, req, rawBody, captured, {
    conv: details.conv,
    duration_ms,
    conv_resolved_from: details.conv_resolved_from,
  }).catch(() => {});
  return response;
}

async function route(req: Request, env: Env, url: URL, details: LogDetails, startedAt: number): Promise<Response> {
  const action = /^\/actions\/(create_complaint|register_installation|log_call)$/.exec(url.pathname);
  if (req.method === "POST" && action) {
    const rawBody = await req.clone().text();
    const response = await handleAction(action[1] as "create_complaint" | "register_installation" | "log_call", req, env, details);
    return capturedResponse(env, "action", req, rawBody, response, details, startedAt);
  }

  switch (`${req.method} ${url.pathname}`) {
    case "GET /health":
      details.outcome = "ok";
      return Response.json({ ok: true });

    case "GET /spike/debug": {
      const debugToken = await secret(env, "DEBUG_TOKEN");
      if (!debugToken || req.headers.get("x-debug-token") !== debugToken) {
        details.outcome = "unauthorized";
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }

      const requested = Number(url.searchParams.get("n") ?? "50");
      const n = Number.isFinite(requested) ? Math.min(300, Math.max(0, Math.floor(requested))) : 50;
      const conv = url.searchParams.get("conv");
      try {
        const records = await env.DESK.idFromName("desk").getCaptures(conv, n);
        details.outcome = "ok";
        return Response.json({ records });
      } catch (error) {
        details.outcome = "error";
        return Response.json({
          records: [],
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    case "GET /spike/actor": {
      const actor = await env.DESK.idFromName("desk").ping();
      details.outcome = actor;
      return Response.json({ actor });
    }

    case "GET /spike/kv": {
      const wrote = new Date().toISOString();
      await env.KV.put("spike-test", wrote, { expirationTtl: 120 });
      const read = await env.KV.get("spike-test");
      details.outcome = "ok";
      return Response.json({ wrote, read });
    }

    case "POST /spike/dv": {
      const probeTurnTs = new Date().toISOString();
      const rawBody = await req.clone().text();
      const body: unknown = await req.json();
      details.conv = dvConversation(body);
      details.caller = dvCaller(body);
      const channel = asObject(asObject(asObject(body).data).payload).telnyx_conversation_channel;
      const response = Response.json({
        dynamic_variables: {
          spike_var: "hello from edge",
          is_registered: "true",
          probe_turn_ts: probeTurnTs,
          probe_channel: typeof channel === "string" ? channel : "unknown",
        },
      });
      details.outcome = "ok";
      return capturedResponse(env, "dv", req, rawBody, response, details, startedAt);
    }

    case "POST /dv": {
      const rawBody = await req.clone().text();
      const body: unknown = await req.json();
      details.conv = dvConversation(body);
      details.caller = dvCaller(body);
      const response = Response.json(buildDvResponse(body));
      details.outcome = "ok";
      return capturedResponse(env, "dv", req, rawBody, response, details, startedAt);
    }

    case "POST /mcp": {
      const rawBody = await req.clone().text();
      const response = await handleMcp(req, env, details);
      return capturedResponse(env, "mcp", req, rawBody, response, details, startedAt);
    }

    case "POST /admin/reset": {
      const adminToken = await secret(env, "ADMIN_TOKEN");
      if (!adminToken) {
        details.outcome = "reset_disabled";
        return Response.json({ error: "Reset disabled" }, { status: 503 });
      }
      if (req.headers.get("x-admin-token") !== adminToken) {
        details.outcome = "unauthorized";
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      const result = await env.DESK.idFromName("desk").reset();
      details.outcome = "ok";
      return Response.json(result);
    }

    default:
      details.outcome = "not_found";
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
      const response = await route(req, env, url, details, startedAt);
      status = response.status;
      return response;
    } catch {
      details.outcome = "error";
      return Response.json({ error: "Internal server error" }, { status });
    } finally {
      const hashed = await callerHash(details.caller).catch(() => null);
      console.log(JSON.stringify({
        ts: new Date(startedAt).toISOString(),
        route: url.pathname,
        rpc_method: details.rpc_method ?? null,
        tool: details.tool ?? null,
        conv: details.conv ?? "none",
        conv_resolved_from: details.conv_resolved_from ?? null,
        node: details.node ?? null,
        caller_hash: hashed,
        outcome: details.outcome ?? null,
        guard: details.guard ?? null,
        latency_ms: Date.now() - startedAt,
        status,
      }));
    }
  },
};
