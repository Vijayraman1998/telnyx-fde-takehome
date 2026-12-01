import { z } from "zod";
import { PRODUCT_TYPES, PURCHASE_CHANNELS } from "../seed";
import { ticketSpoken } from "../spoken";
import { purchasePlaceWordsGuard } from "./booking";
import { pincodeUnknownWordsGuard } from "./pincodeUnknown";
import {
  areaMatchesOnFile,
  chargeNoteSpoken,
  customerFor,
  desk,
  findCatalogProduct,
  findCustomerProduct,
  hasSafetyIssue,
  missingDetailsResult,
  productNameSpoken,
  retryState,
  SYSTEM_ERROR_NEXT,
  warrantyStatus,
  type JsonObject,
  type ValidationIssue,
  type WarrantyStatus,
} from "./common";
import type { ToolContext } from "./types";

export const complaintSchema = z.object({
  product_type: z.enum(PRODUCT_TYPES),
  product: z.string().min(1),
  problem: z.string().min(1),
  purchase_channel: z.enum(PURCHASE_CHANNELS),
  purchase_place_words: z.string().trim().min(1).optional(),
  whatsapp: z.boolean().optional(),
  area: z.string().min(1),
  pincode: z.string().regex(/^\d{6}$/).optional(),
  pincode_unknown: z.boolean().optional(),
  pincode_unknown_words: z.string().optional(),
}).strict().refine((args) => args.purchase_channel === undefined || args.purchase_place_words !== undefined, {
  message: "purchase_place_words is required when purchase_channel is given",
  path: ["purchase_place_words"],
}).refine((args) => args.whatsapp !== undefined, {
  message: "whatsapp is required",
  path: ["whatsapp"],
}).refine((args) => args.pincode !== undefined || args.pincode_unknown === true, {
  message: "pincode is required unless pincode_unknown is true",
  path: ["pincode"],
});
type Args = z.infer<typeof complaintSchema>;

function errorResult(next: string): JsonObject {
  return {
    complaint_result: "error",
    ticket_id: "",
    ticket_spoken: "",
    priority: "false",
    warranty_status: "unknown",
    charge_note_spoken: "",
    address_to_confirm: "false",
    next,
  };
}

export const complaintValidationError = (_args: unknown, issues: readonly ValidationIssue[] = []): JsonObject => ({
  ...errorResult(""),
  ...missingDetailsResult("complaint_result", "create_complaint", issues),
});
export const complaintSystemError = (): JsonObject => errorResult(SYSTEM_ERROR_NEXT);

export async function createComplaint(args: Args, context: ToolContext): Promise<JsonObject> {
  const purchasePlaceWordsError = purchasePlaceWordsGuard(args, "complaint_result");
  if (purchasePlaceWordsError) return purchasePlaceWordsError;

  const customer = customerFor(context.meta.caller);
  if (!areaMatchesOnFile(args.area, customer)) {
    const pincodeUnknownWordsError = pincodeUnknownWordsGuard(args, "complaint_result");
    if (pincodeUnknownWordsError) return pincodeUnknownWordsError;
  }

  const matchedOnFile = findCustomerProduct(args.product, customer);
  const onFile = matchedOnFile?.type === args.product_type ? matchedOnFile : undefined;
  const catalog = findCatalogProduct(args.product_type);
  const product = {
    type: args.product_type,
    name_spoken: productNameSpoken(args.product, undefined, catalog, onFile),
  };
  const lookedUp = context.progress?.product?.product_type === args.product_type
    ? context.progress.product
    : undefined;
  const warranty: WarrantyStatus = lookedUp?.warranty ?? (catalog
    ? warrantyStatus(onFile?.purchase_month, catalog.warranty_months)
    : "unknown");
  const useOnFilePincode = areaMatchesOnFile(args.area, customer) &&
    (args.pincode_unknown === true || args.pincode === undefined);
  const pincodeUnknown = useOnFilePincode ? false : args.pincode_unknown;
  const pincode = useOnFilePincode
    ? customer?.pincode ?? ""
    : pincodeUnknown === true
      ? "111111"
      : args.pincode ?? customer?.pincode ?? "";
  const outcome = await retryState(() => desk(context.env).createComplaint({
    phone: context.meta.caller ?? "",
    conv_id: context.meta.conv,
    product,
    problem: args.problem,
    purchase_channel: args.purchase_channel,
    whatsapp: args.whatsapp!,
    area: args.area,
    pincode,
    pincode_unknown: pincodeUnknown,
    problem_has_safety_issue: hasSafetyIssue(args.problem),
  }));
  if (!outcome.ticket) throw new Error("The actor did not return a complaint ticket");
  const addressToConfirm = outcome.ticket.address_to_confirm === true;

  return {
    complaint_result: outcome.result,
    ticket_id: outcome.ticket.id,
    ticket_spoken: ticketSpoken(outcome.ticket.id),
    status_spoken: outcome.ticket.status,
    priority: outcome.priority ? "true" : "false",
    warranty_status: warranty,
    charge_note_spoken: chargeNoteSpoken(warranty),
    address_to_confirm: addressToConfirm ? "true" : "false",
    next: outcome.result === "duplicate"
      ? "Tell the caller a complaint is already open for this product, give its ticket number and status, then ask if they need anything else."
      : "Tell the caller the complaint is registered and give the ticket number using its spoken form. Then say the charge note word for word" +
        (addressToConfirm ? ", then tell them someone from the service team will call to confirm the exact location" : "") +
        ". Then ask if they need anything else.",
  };
}
