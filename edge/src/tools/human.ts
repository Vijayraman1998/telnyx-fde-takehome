import { z } from "zod";
import { SYSTEM_ERROR_NEXT, type JsonObject } from "./common";

export const logCallSchema = z.object({ reason: z.string().min(1) }).strict();
type Args = z.infer<typeof logCallSchema>;

export const logCallValidationError = (): JsonObject => ({
  call_logged: "error",
  next: "Collect a short reason for logging the call, then retry log_call.",
});
export const logCallSystemError = (): JsonObject => ({ call_logged: "error", next: SYSTEM_ERROR_NEXT });

export async function logCall(_args: Args): Promise<JsonObject> {
  return {
    call_logged: "true",
    next: "The call is logged. Tell the caller what happens next as your step instructions say, then close the call.",
  };
}
