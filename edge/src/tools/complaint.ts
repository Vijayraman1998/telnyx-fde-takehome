import { z } from "zod";
import { ticketSpoken, visitSpoken } from "../spoken";
import {
  customerFor,
  desk,
  findCatalogProduct,
  findCustomerProduct,
  hasSafetyIssue,
  normalise,
  productNameSpoken,
  retryState,
  SYSTEM_ERROR_NEXT,
  type JsonObject,
} from "./common";
import type { ToolContext } from "./types";

export const complaintSchema = z.object({
  product: z.string().min(1),
  problem: z.string().min(1),
  area: z.string().min(1).optional(),
  pincode: z.string().regex(/^\d{6}$/).optional(),
  pincode_unknown: z.boolean().optional(),
  charges_accepted: z.boolean(),
  caller_confirmed: z.boolean(),
  summary: z.string(),
}).strict().refine((args) => args.pincode_unknown !== true || args.area !== undefined, {
  message: "area is required when pincode_unknown is true",
  path: ["area"],
});
type Args = z.infer<typeof complaintSchema>;

function errorResult(args: unknown, next: string): JsonObject {
  void args;
  return {
    complaint_result: "error",
    ticket_id: "",
    ticket_spoken: "",
    visit_spoken: "",
    priority: "false",
    address_to_confirm: "false",
    next,
  };
}

export const complaintValidationError = (args: unknown): JsonObject =>
  errorResult(args, "Collect the product, problem, visit location, and whether the caller accepts any applicable visit charge, then retry create_complaint.");
export const complaintSystemError = (args: unknown): JsonObject => errorResult(args, SYSTEM_ERROR_NEXT);

export async function createComplaint(args: Args, context: ToolContext): Promise<JsonObject> {
  const customer = customerFor(context.meta.caller);
  const onFile = findCustomerProduct(args.product, customer);
  const catalog = onFile
    ? findCatalogProduct(onFile.type)
    : findCatalogProduct(args.product);
  const product = {
    type: onFile?.type ?? catalog?.type ?? normalise(args.product),
    name_spoken: productNameSpoken(args.product, undefined, catalog, onFile),
  };
  const outcome = await retryState(() => desk(context.env).createComplaint({
    phone: context.meta.caller ?? "",
    conv_id: context.meta.conv,
    product,
    problem: args.problem,
    area: args.area ?? customer?.address_short ?? "",
    pincode: args.pincode_unknown === true ? "" : args.pincode ?? customer?.pincode ?? "",
    pincode_unknown: args.pincode_unknown,
    charges_accepted: args.charges_accepted,
    problem_has_safety_issue: hasSafetyIssue(args.problem),
  }));
  if (!outcome.ticket) throw new Error("The actor did not return a complaint ticket");
  const addressToConfirm = outcome.ticket.address_to_confirm === true;

  return {
    complaint_result: outcome.result,
    ticket_id: outcome.ticket.id,
    ticket_spoken: ticketSpoken(outcome.ticket.id),
    visit_spoken: visitSpoken(outcome.ticket.visit_window.start, outcome.ticket.visit_window.end),
    priority: outcome.priority ? "true" : "false",
    address_to_confirm: addressToConfirm ? "true" : "false",
    next: outcome.result === "duplicate"
      ? "Tell the caller an open complaint already exists for this product, give its ticket number and visit window, then ask if they need anything else."
      : "Confirm that the complaint is registered, give the ticket number and visit window using the supplied spoken forms, and tell the caller that an SMS with the ticket number will be sent to the number they are calling from at the end of the call, where they can change the visit timing if needed. Then ask if they need anything else." +
        (addressToConfirm
          ? " Also tell the caller that someone from the service team will call them before the visit to confirm the exact location."
          : ""),
  };
}
