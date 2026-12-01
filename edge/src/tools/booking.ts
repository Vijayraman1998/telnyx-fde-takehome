import { z } from "zod";
import { PRODUCT_TYPES, PURCHASE_CHANNELS } from "../seed";
import { ticketSpoken } from "../spoken";
import {
  areaMatchesOnFile,
  customerFor,
  desk,
  findCatalogProduct,
  findCustomerProduct,
  installationDuplicateResult,
  missingDetailsResult,
  productNameSpoken,
  retryState,
  SYSTEM_ERROR_NEXT,
  type JsonObject,
  type ValidationIssue,
} from "./common";
import { pincodeUnknownWordsGuard } from "./pincodeUnknown";
import type { ToolContext } from "./types";

export const installationSchema = z.object({
  product_type: z.enum(PRODUCT_TYPES),
  product: z.string().min(1),
  model: z.string().min(1).optional(),
  purchase_channel: z.enum(PURCHASE_CHANNELS),
  purchase_place_words: z.string().trim().min(1),
  purchase_date: z.string().min(1).optional(),
  whatsapp: z.boolean().optional(),
  area: z.string().min(1).optional(),
  pincode: z.string().regex(/^\d{6}$/).optional(),
  pincode_unknown: z.boolean().optional(),
  pincode_unknown_words: z.string().optional(),
}).strict()
  .refine((args) => args.purchase_channel === "online" || args.purchase_date !== undefined, {
    message: "purchase_date is required for store and canteen purchases",
    path: ["purchase_date"],
  })
  .refine((args) => args.purchase_channel === "online" || args.whatsapp !== undefined, {
    message: "whatsapp is required for store and canteen purchases",
    path: ["whatsapp"],
  })
  .refine((args) => args.purchase_channel === "online" || args.area !== undefined, {
    message: "area is required for store and canteen purchases",
    path: ["area"],
  })
  .refine((args) => args.purchase_channel === "online" || args.pincode !== undefined || args.pincode_unknown === true, {
    message: "pincode is required for store and canteen purchases unless pincode_unknown is true",
    path: ["pincode"],
  });
type Args = z.infer<typeof installationSchema>;

const ONLINE_PURCHASE_PLACE_WORDS = [
  "online", "amazon", "flipkart", "website", "app", "internet", "ecommerce", "e-commerce",
  "meesho", "jiomart", "tata cliq", "tatacliq", "ordered",
];
const STORE_PURCHASE_PLACE_WORDS = [
  "store", "shop", "showroom", "dealer", "mall", "market", "outlet", "retailer", "electronics",
  "reliance", "croma", "vijay sales", "girias", "sangeetha", "poorvika", "big bazaar", "more", "dmart", "local",
];
const CANTEEN_PURCHASE_PLACE_WORDS = [
  "canteen", "csd", "military", "army", "navy", "air force", "defence", "defense",
];

function missingPurchasePlaceWordsResult(
  resultField: "installation_result" | "complaint_result",
): JsonObject {
  const toolName = resultField === "installation_result" ? "register_installation" : "create_complaint";
  return {
    [resultField]: "missing_details",
    missing: ["purchase_place_words"],
    next: "You have not asked where the product was bought. Ask the caller whether they bought it online, from a store or from a canteen, wait for the answer, then call " +
      `${toolName} again with their own words in purchase_place_words.`,
  };
}

export function purchasePlaceWordsGuard(args: {
  purchase_channel?: unknown;
  purchase_place_words?: unknown;
}, resultField: "installation_result" | "complaint_result" = "installation_result"): JsonObject | null {
  const words = typeof args.purchase_place_words === "string" ? args.purchase_place_words.trim().toLowerCase() : "";
  if (words.length === 0) return missingPurchasePlaceWordsResult(resultField);
  const allowedWords = args.purchase_channel === "online"
    ? ONLINE_PURCHASE_PLACE_WORDS
    : args.purchase_channel === "store"
      ? STORE_PURCHASE_PLACE_WORDS
      : args.purchase_channel === "canteen"
        ? CANTEEN_PURCHASE_PLACE_WORDS
        : undefined;
  if (!allowedWords || allowedWords.some((allowed) => words.includes(allowed))) return null;
  return missingPurchasePlaceWordsResult(resultField);
}

function errorResult(next: string): JsonObject {
  return {
    installation_result: "error",
    ticket_id: "",
    ticket_spoken: "",
    address_to_confirm: "false",
    next,
  };
}

export const installationValidationError = (_args: unknown, issues: readonly ValidationIssue[] = []): JsonObject => ({
  ...errorResult(""),
  ...missingDetailsResult("installation_result", "register_installation", issues),
});
export const installationSystemError = (): JsonObject => errorResult(SYSTEM_ERROR_NEXT);

export async function registerInstallation(args: Args, context: ToolContext): Promise<JsonObject> {
  const purchasePlaceWordsError = purchasePlaceWordsGuard(args);
  if (purchasePlaceWordsError) return purchasePlaceWordsError;

  const customer = customerFor(context.meta.caller);
  if (args.purchase_channel !== "online" && !areaMatchesOnFile(args.area ?? "", customer)) {
    const pincodeUnknownWordsError = pincodeUnknownWordsGuard(args, "installation_result");
    if (pincodeUnknownWordsError) return pincodeUnknownWordsError;
  }

  const existing = await retryState(() => desk(context.env).openInstallation(
    context.meta.caller ?? "",
    args.product_type,
  ));
  if (existing && (args.purchase_channel === "online" || existing.id !== context.progress?.installation?.ticket_id)) {
    return {
      ...installationDuplicateResult(existing),
      address_to_confirm: existing.address_to_confirm === true ? "true" : "false",
    };
  }

  if (context.progress?.current_request === "complaint") {
    return {
      installation_result: "wrong_tool",
      ticket_id: "",
      ticket_spoken: "",
      address_to_confirm: "false",
      next: "The caller is reporting a problem with this product, not a new installation. Call create_complaint instead with the details you collected.",
    };
  }

  if (args.purchase_channel === "online") {
    return {
      installation_result: "online_order",
      ticket_id: "",
      ticket_spoken: "",
      address_to_confirm: "false",
      next: "Tell the caller a technician will visit them for their online order, then close the call politely.",
    };
  }

  const matchedOnFile = findCustomerProduct(args.product, customer);
  const onFile = matchedOnFile?.type === args.product_type ? matchedOnFile : undefined;
  const catalog = findCatalogProduct(args.product_type);
  const product = {
    type: args.product_type,
    name_spoken: productNameSpoken(args.product, args.model, catalog, onFile),
  };
  const useOnFilePincode = areaMatchesOnFile(args.area ?? "", customer) &&
    (args.pincode_unknown === true || args.pincode === undefined);
  const pincodeUnknown = useOnFilePincode ? false : args.pincode_unknown;
  const pincode = useOnFilePincode
    ? customer?.pincode ?? ""
    : pincodeUnknown === true
      ? "111111"
      : args.pincode ?? customer?.pincode ?? "";
  const outcome = await retryState(() => desk(context.env).registerInstallation({
    phone: context.meta.caller ?? "",
    conv_id: context.meta.conv,
    product,
    purchase_channel: args.purchase_channel,
    purchase_date: args.purchase_date ?? "",
    whatsapp: args.whatsapp!,
    area: args.area!,
    pincode,
    pincode_unknown: pincodeUnknown,
  }));

  if (outcome.result === "duplicate" && outcome.ticket) {
    return {
      ...installationDuplicateResult(outcome.ticket),
      address_to_confirm: outcome.ticket.address_to_confirm === true ? "true" : "false",
    };
  }
  if (!outcome.ticket) throw new Error("The actor did not return an installation ticket");
  const addressToConfirm = outcome.ticket.address_to_confirm === true;

  return {
    installation_result: "registered",
    ticket_id: outcome.ticket.id,
    ticket_spoken: ticketSpoken(outcome.ticket.id),
    address_to_confirm: addressToConfirm ? "true" : "false",
    next: "Tell the caller the installation is registered and give the ticket number using its spoken form" +
      (addressToConfirm ? ", and that someone from the service team will call to confirm the exact location" : "") +
      ". Then ask if they need anything else.",
  };
}
