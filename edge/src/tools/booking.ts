import { z } from "zod";
import { ticketSpoken, visitSpoken } from "../spoken";
import {
  customerFor,
  desk,
  findCatalogProduct,
  findCustomerProduct,
  installationDuplicateResult,
  normalise,
  productNameSpoken,
  retryState,
  SYSTEM_ERROR_NEXT,
  type JsonObject,
} from "./common";
import { spokenSlots } from "./slots";
import type { ToolContext } from "./types";

export const bookingSchema = z.object({
  slot_id: z.string().min(1),
  product: z.string().min(1),
  model: z.string().min(1).optional(),
  area: z.string().min(1),
  pincode: z.string().regex(/^\d{6}$/).optional(),
  pincode_unknown: z.boolean().optional(),
  caller_confirmed: z.boolean(),
  summary: z.string(),
}).strict().refine((args) => args.pincode !== undefined || args.pincode_unknown === true, {
  message: "pincode is required unless pincode_unknown is true",
  path: ["pincode"],
});
type Args = z.infer<typeof bookingSchema>;

function errorResult(args: unknown, next: string): JsonObject {
  void args;
  return {
    booking_result: "error",
    ticket_id: "",
    ticket_spoken: "",
    visit_spoken: "",
    other_slots: [],
    address_to_confirm: "false",
    next,
  };
}

export const bookingValidationError = (args: unknown): JsonObject =>
  errorResult(args, "Collect the product and the identifier of the installation slot the caller selected, then retry book_installation.");
export const bookingSystemError = (args: unknown): JsonObject => errorResult(args, SYSTEM_ERROR_NEXT);

export async function bookInstallation(args: Args, context: ToolContext): Promise<JsonObject> {
  const customer = customerFor(context.meta.caller);
  const onFile = findCustomerProduct(args.product, customer);
  const catalog = onFile ? findCatalogProduct(onFile.type) : findCatalogProduct(args.product);
  const product = {
    type: onFile?.type ?? catalog?.type ?? normalise(args.product),
    name_spoken: productNameSpoken(args.product, args.model, catalog, onFile),
  };
  const outcome = await retryState(() => desk(context.env).bookInstallation({
    slot_id: args.slot_id,
    phone: context.meta.caller ?? "",
    conv_id: context.meta.conv,
    product,
    area: args.area,
    pincode: args.pincode ?? "",
    pincode_unknown: args.pincode_unknown,
  }));
  const addressToConfirm = outcome.ticket?.address_to_confirm === true;

  if (outcome.duplicate && outcome.ticket) {
    return {
      ...installationDuplicateResult(outcome.ticket),
      other_slots: [],
      address_to_confirm: addressToConfirm ? "true" : "false",
    };
  }

  return {
    booking_result: outcome.ok ? "booked" : "slot_taken",
    ticket_id: outcome.ticket?.id ?? "",
    ticket_spoken: outcome.ticket ? ticketSpoken(outcome.ticket.id) : "",
    visit_spoken: outcome.ticket
      ? visitSpoken(outcome.ticket.visit_window.start, outcome.ticket.visit_window.end)
      : "",
    other_slots: spokenSlots(outcome.other_slots),
    address_to_confirm: addressToConfirm ? "true" : "false",
    next: outcome.ok
      ? "Confirm the installation booking, give the ticket number and visit window using the supplied spoken forms, and tell the caller that an SMS with the ticket number will be sent to the number they are calling from at the end of the call, where they can change the visit timing if needed. Then ask if they need anything else." +
        (addressToConfirm
          ? " Also tell the caller that someone from the service team will call them before the visit to confirm the exact location."
          : "")
      : outcome.other_slots.length > 0
        ? "Explain that the selected slot was just taken and offer the other available slots using their spoken forms."
        : "Explain that the selected slot and the other installation slots are no longer available, then offer to log the call so someone gets back to the caller.",
  };
}
