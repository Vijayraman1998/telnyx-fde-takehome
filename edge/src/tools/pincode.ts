import { z } from "zod";
import { PINCODES } from "../seed";
import { pincodeSpoken } from "../spoken";
import { asObject, missingDetailsResult, SYSTEM_ERROR_NEXT, type JsonObject, type ValidationIssue } from "./common";
import type { ToolContext } from "./types";

export const pincodeSchema = z.object({
  pincode: z.string().regex(/^\d{6}$/),
  first_name: z.string().min(1).optional(),
}).strict();
type Args = z.infer<typeof pincodeSchema>;

function errorResult(args: unknown, next: string): JsonObject {
  const input = asObject(args);
  return {
    pincode_serviceable: "error",
    pincode_spoken: "",
    area_spoken: "",
    customer_first_name: typeof input.first_name === "string" ? input.first_name : "",
    next,
  };
}

export const pincodeValidationError = (args: unknown, issues: readonly ValidationIssue[] = []): JsonObject => ({
  ...errorResult(args, ""),
  ...missingDetailsResult("pincode_serviceable", "check_pincode", issues),
});
export const pincodeSystemError = (args: unknown): JsonObject => errorResult(args, SYSTEM_ERROR_NEXT);

export async function checkPincode(args: Args, _context: ToolContext): Promise<JsonObject> {
  const area = PINCODES[args.pincode];
  const serviceable = area !== undefined;
  return {
    pincode_serviceable: serviceable ? "true" : "false",
    pincode_spoken: pincodeSpoken(args.pincode),
    area_spoken: area ?? "",
    customer_first_name: args.first_name ?? "",
    next: serviceable
      ? `Tell the caller that ${area} is covered, then carry on with what you were doing before this check.`
      : "Explain that technicians do not cover this pincode yet and that a visit cannot be booked on this call, then ask if they need anything else.",
  };
}
