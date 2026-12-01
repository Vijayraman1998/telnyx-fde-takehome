import { z } from "zod";
import { desk, missingDetailsResult, retryState, SYSTEM_ERROR_NEXT, type JsonObject, type ValidationIssue } from "./common";
import type { LogCallReasonType, ToolContext } from "./types";

export const LOG_CALL_REASON_TYPES = ["agent_request", "other_language", "not_understood", "overdue_ticket", "other"] as const;

export const logCallSchema = z.object({
  reason_type: z.enum(LOG_CALL_REASON_TYPES),
  reason: z.string().min(1),
}).strict();
type Args = z.infer<typeof logCallSchema>;

const NEXT_BY_REASON: Record<LogCallReasonType, string> = {
  agent_request: "Tell the caller no agent is available right now, that the call is logged and someone from the service team will get back to them, then say goodbye.",
  other_language: "Say sorry, you can only understand English and cannot help in Hindi or any other language. Tell the caller someone from the service team will call them back, then say goodbye.",
  not_understood: "Tell the caller you are having trouble understanding them and that the call is logged, then say goodbye.",
  overdue_ticket: "Apologise briefly, tell the caller the call is logged and someone from the service team will get back to them soon, then say goodbye.",
  other: "Apologise briefly, tell the caller the call is logged and someone from the service team will get back to them soon, then say goodbye.",
};

export const logCallValidationError = (_args: unknown, issues: readonly ValidationIssue[] = []): JsonObject =>
  missingDetailsResult("call_logged", "log_call", issues);
export const logCallSystemError = (): JsonObject => ({ call_logged: "error", next: SYSTEM_ERROR_NEXT });

export async function logCall(args: Args, context: ToolContext): Promise<JsonObject> {
  await retryState(() => desk(context.env).logCall({
    phone: context.meta.caller ?? "",
    conv_id: context.meta.conv,
    reason_type: args.reason_type,
    reason: args.reason,
  }));
  return {
    call_logged: "true",
    next: NEXT_BY_REASON[args.reason_type],
  };
}
