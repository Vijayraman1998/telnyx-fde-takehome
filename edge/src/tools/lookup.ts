import { z } from "zod";
import { CATALOG, PRODUCT_TYPES } from "../seed";
import {
  asObject,
  customerFor,
  findCatalogModel,
  findCatalogProduct,
  findCustomerProduct,
  hasSafetyIssue,
  productNameSpoken,
  SYSTEM_ERROR_NEXT,
  warrantyStatus,
  type JsonObject,
  type WarrantyStatus,
} from "./common";
import type { ToolContext } from "./types";

export const lookupProductSchema = z.object({
  product_type: z.enum(PRODUCT_TYPES),
  product: z.string().min(1),
  problem: z.string().min(1),
  model: z.string().min(1).optional(),
  purchase_month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(),
}).strict();
type Args = z.infer<typeof lookupProductSchema>;

function errorResult(args: unknown, next: string): JsonObject {
  const input = asObject(args);
  const product = typeof input.product === "string" ? input.product : "";
  const model = typeof input.model === "string" ? input.model : undefined;
  const catalog = findCatalogProduct(product);
  return {
    product_route: "error",
    safety_issue: "false",
    product_spoken: productNameSpoken(product, model, catalog),
    warranty_spoken: "",
    warranty_status: "unknown",
    next,
  };
}

export const lookupProductValidationError = (args: unknown): JsonObject =>
  errorResult(args, "Collect the catalog product type, the product and the caller's description of the problem, with a valid purchase month in YYYY-MM form only if the caller said it, then retry lookup_product.");
export const lookupProductSystemError = (args: unknown): JsonObject => errorResult(args, SYSTEM_ERROR_NEXT);

export async function lookupProduct(args: Args, context: ToolContext): Promise<JsonObject> {
  const customer = customerFor(context.meta.caller);
  const matchedOnFile = findCustomerProduct(args.product, customer);
  const onFile = matchedOnFile?.type === args.product_type ? matchedOnFile : undefined;
  const catalog = CATALOG.find((item) => item.type === args.product_type);
  const productSpoken = productNameSpoken(args.product, args.model, catalog, onFile);
  const purchaseMonth = args.purchase_month ?? onFile?.purchase_month;
  const model = catalog
    ? findCatalogModel(args.model ?? "", catalog)
      ?? findCatalogModel(args.product, catalog)
      ?? findCatalogModel(onFile?.name_spoken ?? "", catalog)
    : undefined;
  const warrantyMonths = model?.warranty_months ?? catalog?.warranty_months;
  const warranty: WarrantyStatus = warrantyMonths === undefined
    ? "unknown"
    : warrantyStatus(purchaseMonth, warrantyMonths);
  const safety = hasSafetyIssue(args.problem);
  const route = `${safety ? "safety_" : ""}${warranty}`;
  const warrantySpoken = warranty === "active"
    ? "covered by warranty"
    : warranty === "expired"
      ? "warranty has expired"
      : "warranty is unknown";
  const purchaseNext = context.progress?.current_request === "complaint" && context.progress.purchase_channel
    ? "Then ask whether this number has WhatsApp."
    : "Then ask where they bought it: online, from a store or from a canteen.";

  return {
    product_route: route,
    safety_issue: safety ? "true" : "false",
    product_spoken: productSpoken,
    warranty_spoken: warrantySpoken,
    warranty_status: warranty,
    next: (safety
      ? "Tell the caller, in your own words, to switch the product off at the wall socket and not touch it until a technician has checked it. "
      : "") + purchaseNext,
  };
}
