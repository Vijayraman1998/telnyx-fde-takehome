import { z } from "zod";
import { PINCODES } from "../seed";
import { pincodeSpoken } from "../spoken";
import { asObject, missingDetailsResult, SYSTEM_ERROR_NEXT, type JsonObject, type ValidationIssue } from "./common";
import type { ToolContext } from "./types";

export const pincodeSchema = z.object({
  pincode: z.string().regex(/^\d{6}$/),
  pincode_words: z.string().min(1),
  first_name: z.string().min(1).optional(),
}).strict();
type Args = z.infer<typeof pincodeSchema>;

const NUMBER_WORDS = new Map([
  ["zero", "0"],
  ["oh", "0"],
  ["o", "0"],
  ["one", "1"],
  ["two", "2"],
  ["three", "3"],
  ["four", "4"],
  ["five", "5"],
  ["six", "6"],
  ["seven", "7"],
  ["eight", "8"],
  ["nine", "9"],
]);

export function pincodeDigitsFromWords(words: string): string {
  const tokens = words.toLowerCase().match(/[a-z]+|\d+/g) ?? [];
  let digits = "";
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token === "double" || token === "triple") {
      const next = tokens[index + 1] ?? "";
      const digit = NUMBER_WORDS.get(next) ?? (/^\d$/.test(next) ? next : "");
      if (digit) {
        digits += digit.repeat(token === "double" ? 2 : 3);
        index += 1;
        continue;
      }
    }
    digits += NUMBER_WORDS.get(token) ?? (/^\d+$/.test(token) ? token : "");
  }
  return digits;
}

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
  if (!pincodeDigitsFromWords(args.pincode_words).includes(args.pincode)) {
    return {
      pincode_serviceable: "missing_details",
      missing: ["pincode_words"],
      pincode_spoken: "",
      area_spoken: "",
      customer_first_name: args.first_name ?? "",
      next: "The caller has not said this pincode in this call. Never work out a pincode from an area or landmark. Ask the caller for the six-digit pincode of the visit address. If they say they do not know it, tell them that is fine, do not call check_pincode, and register the visit with pincode_unknown true and their address or landmark.",
    };
  }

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
