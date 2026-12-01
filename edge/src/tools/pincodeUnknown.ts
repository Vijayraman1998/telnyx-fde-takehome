import type { JsonObject } from "./common";

const PINCODE_UNKNOWN_WORDS = [
  "don't know", "dont know", "do not know", "not know", "no idea", "not sure",
  "don't remember", "dont remember", "do not remember", "can't remember", "cant remember",
  "forgot", "forget", "not aware", "unknown", "pata nahi", "pata nahin",
  "maloom nahi", "malum nahi", "yaad nahi",
];

export function pincodeUnknownWordsGuard(args: {
  pincode_unknown?: unknown;
  pincode_unknown_words?: unknown;
}, resultField: "complaint_result" | "installation_result"): JsonObject | null {
  if (args.pincode_unknown !== true) return null;
  const words = typeof args.pincode_unknown_words === "string" ? args.pincode_unknown_words.toLowerCase() : "";
  if (PINCODE_UNKNOWN_WORDS.some((allowed) => words.includes(allowed))) return null;
  const toolName = resultField === "installation_result" ? "register_installation" : "create_complaint";
  return {
    [resultField]: "missing_details",
    missing: ["pincode_unknown_words"],
    next: "The caller has not said they do not know the pincode. Ask them for the six-digit pincode of the visit address. Only if they say they do not know it, call " +
      `${toolName} again with pincode_unknown true and their words in pincode_unknown_words.`,
  };
}
