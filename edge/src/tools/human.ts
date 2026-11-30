import { z } from "zod";
import { SYSTEM_ERROR_NEXT, type JsonObject } from "./common";

export const humanSchema = z.object({ reason: z.string().min(1) }).strict();
type Args = z.infer<typeof humanSchema>;

export const humanValidationError = (): JsonObject => ({
  human_route: "error",
  next: "Collect a short reason for logging the call, then retry request_human.",
});
export const humanSystemError = (): JsonObject => ({ human_route: "error", next: SYSTEM_ERROR_NEXT });

export async function requestHuman(_args: Args): Promise<JsonObject> {
  return {
    human_route: "logged",
    next: "The call is logged. Tell the caller what happens next as your step instructions say, then close the call.",
  };
}
