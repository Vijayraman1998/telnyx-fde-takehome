import { z } from "zod";
import { visitSpoken } from "../spoken";
import { desk, retryState, SYSTEM_ERROR_NEXT, type JsonObject } from "./common";
import type { ToolContext } from "./types";

export const slotsSchema = z.object({ pincode: z.string().regex(/^\d{6}$/).optional() }).strict();
type Args = z.infer<typeof slotsSchema>;

export const slotsValidationError = (): JsonObject => ({
  slots: [],
  booking_result: "error",
  next: "Collect a valid six-digit visit pincode if the caller is providing one, then retry get_slots.",
});
export const slotsSystemError = (): JsonObject => ({
  slots: [],
  booking_result: "error",
  next: SYSTEM_ERROR_NEXT,
});

export function spokenSlots(slots: Array<{ slot_id: string; start: string; end: string }>): JsonObject[] {
  return slots.slice(0, 3).map((slot) => ({
    slot_id: slot.slot_id,
    spoken: visitSpoken(slot.start, slot.end),
  }));
}

export async function getSlots(_args: Args, context: ToolContext): Promise<JsonObject> {
  const slots = await retryState(() => desk(context.env).slots());
  return {
    slots: spokenSlots(slots),
    next: slots.length === 0
      ? "Explain that no installation slots are currently available and offer to log the call so someone gets back to the caller."
      : "Offer up to three slots in their spoken form, ask which one the caller prefers, then confirm the booking details before calling book_installation.",
  };
}
