import { z } from "zod";
import { retryState, SYSTEM_ERROR_NEXT, type JsonObject } from "./common";
import type { ToolContext } from "./types";

export const humanSchema = z.object({ reason: z.string().min(1) }).strict();
type Args = z.infer<typeof humanSchema>;

export const humanValidationError = (): JsonObject => ({
  human_route: "error",
  next: "Collect a short reason for the service executive, then retry request_human.",
});
export const humanSystemError = (): JsonObject => ({ human_route: "error", next: SYSTEM_ERROR_NEXT });

export async function requestHuman(_args: Args, context: ToolContext): Promise<JsonObject> {
  const available = await retryState(() => context.env.KV.get("flag-agents-available"));
  const transfer = available === "true";
  return {
    human_route: transfer ? "transfer" : "callback",
    next: transfer
      ? "Tell the caller you are connecting them to an available service executive now, and ask them to stay on the line."
      : "Tell the caller a service executive will call back on this number within four working hours.",
  };
}
