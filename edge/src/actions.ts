import { executeTool } from "./run";
import { asObject, type JsonObject } from "./tools/common";

export interface ActionLogDetails {
  tool?: unknown;
  conv?: string;
  node?: string | null;
  caller?: string | null;
  outcome?: unknown;
  guard?: unknown;
}

export async function handleAction(
  name: "create_complaint" | "book_installation" | "request_human",
  req: Request,
  env: Env,
  details: ActionLogDetails,
): Promise<Response> {
  const body = asObject(await req.json());
  const missingConversation = typeof body.conv !== "string" || body.conv.trim().length === 0;
  const meta = {
    caller: typeof body.caller === "string" && body.caller.length > 0 ? body.caller : null,
    conv: missingConversation ? "none" : body.conv as string,
    node: typeof body.node === "string" ? body.node : null,
  };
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
  details.guard = (payload.complaint_result === "blocked" || payload.booking_result === "blocked")
    ? payload.reason ?? "blocked"
    : null;

  return Response.json(payload);
}
