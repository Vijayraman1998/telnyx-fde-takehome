import { callerMeta, executeTool } from "./run";
import { asObject, type JsonObject } from "./tools/common";

export interface ActionLogDetails {
  tool?: unknown;
  conv?: string;
  node?: string | null;
  caller?: string | null;
  outcome?: unknown;
  guard?: unknown;
  conv_resolved_from?: "caller";
}

export async function handleAction(
  name: "create_complaint" | "book_installation" | "request_human",
  req: Request,
  env: Env,
  details: ActionLogDetails,
): Promise<Response> {
  const body = asObject(await req.json());
  const missingConversation = typeof body.conv !== "string" || body.conv.trim().length === 0;
  const meta = callerMeta(body);
  const args = Object.fromEntries(Object.entries(body).filter(([key]) => !["conv", "caller", "node"].includes(key)));
  const execution = await executeTool(name, args, env, meta, "action");
  const payload: JsonObject = {
    ...execution.payload,
    ...(missingConversation ? { warning: "no conversation id" } : {}),
  };

  details.tool = name;
  details.conv = meta.conv;
  details.node = meta.node;
  details.caller = meta.caller;
  details.outcome = execution.outcome;
  details.conv_resolved_from = execution.conv_resolved_from;
  details.guard = (payload.complaint_result === "blocked" || payload.booking_result === "blocked")
    ? payload.reason ?? "blocked"
    : null;

  return Response.json(payload);
}
