import { z } from "zod";
import { visitSpoken } from "../spoken";
import {
  asObject,
  customerFor,
  desk,
  findCatalogProduct,
  findCustomerProduct,
  installationDuplicateResult,
  normalise,
  retryState,
  SYSTEM_ERROR_NEXT,
  type JsonObject,
} from "./common";
import type { ToolContext } from "./types";

export const slotsSchema = z.object({
  product: z.string().min(1),
  pincode: z.string().regex(/^\d{6}$/).optional(),
  visit_place_confirmed: z.boolean(),
}).strict();
type Args = z.infer<typeof slotsSchema>;

const PLACE_NOT_CONFIRMED_NEXT = "Before offering slots, ask the caller where the technician should visit: the address on file, if there is one, or somewhere else. If somewhere else, ask for the six-digit pincode and a nearby landmark, read the pincode back digit by digit and call check_pincode. Then call get_slots again.";

export const placeNotConfirmed = (): JsonObject => ({
  slots: [],
  booking_result: "place_not_confirmed",
  next: PLACE_NOT_CONFIRMED_NEXT,
});

export const slotsValidationError = (args?: unknown): JsonObject => {
  const input = asObject(args);
  if (input.visit_place_confirmed !== true) return placeNotConfirmed();
  if (typeof input.product !== "string" || input.product.trim().length === 0) {
    return {
      slots: [],
      booking_result: "error",
      next: "Ask which product needs installing, then retry get_slots.",
    };
  }
  return {
    slots: [],
    booking_result: "error",
    next: "Collect a valid six-digit visit pincode if the caller is providing one, then retry get_slots.",
  };
};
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

export async function getSlots(args: Args, context: ToolContext): Promise<JsonObject> {
  if (args.visit_place_confirmed !== true) return placeNotConfirmed();
  const customer = customerFor(context.meta.caller);
  const onFile = findCustomerProduct(args.product, customer);
  const catalog = onFile ? findCatalogProduct(onFile.type) : findCatalogProduct(args.product);
  const productType = onFile?.type ?? catalog?.type ?? normalise(args.product);
  const duplicate = await retryState(() => desk(context.env).openInstallation(context.meta.caller ?? "", productType));
  if (duplicate) return { ...installationDuplicateResult(duplicate), slots: [] };

  const slots = await retryState(() => desk(context.env).slots());
  return {
    slots: spokenSlots(slots),
    next: slots.length === 0
      ? "Explain that no installation slots are currently available and offer to log the call so someone gets back to the caller."
      : "Offer up to three slots in their spoken form, ask which one the caller prefers, then confirm the booking details before calling book_installation.",
  };
}
