import { z } from "zod";
import { CATALOG } from "../seed";
import { rupeesSpoken } from "../spoken";
import {
  asObject,
  customerFor,
  findCatalogModel,
  findCatalogProduct,
  findCustomerProduct,
  hasSafetyIssue,
  productNameSpoken,
  retryState,
  desk,
  SYSTEM_ERROR_NEXT,
  warrantyStatus,
  type JsonObject,
} from "./common";
import type { ToolContext } from "./types";

export const lookupProductSchema = z.object({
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
    visit_charge_spoken: "",
    next,
  };
}

export const lookupProductValidationError = (args: unknown): JsonObject =>
  errorResult(args, "Collect the product, the caller's description of the problem, and a valid purchase month in YYYY-MM form if known, then retry lookup_product.");
export const lookupProductSystemError = (args: unknown): JsonObject => errorResult(args, SYSTEM_ERROR_NEXT);

export async function lookupProduct(args: Args, context: ToolContext): Promise<JsonObject> {
  const customer = customerFor(context.meta.caller);
  const onFile = findCustomerProduct(args.product, customer);
  const catalog = onFile
    ? CATALOG.find((item) => item.type === onFile.type)
    : findCatalogProduct(args.product);
  const type = onFile?.type ?? catalog?.type ?? args.product;
  const productSpoken = productNameSpoken(args.product, args.model, catalog, onFile);
  const purchaseMonth = args.purchase_month ?? onFile?.purchase_month;
  const model = catalog
    ? findCatalogModel(args.model ?? "", catalog)
      ?? findCatalogModel(args.product, catalog)
      ?? findCatalogModel(onFile?.name_spoken ?? "", catalog)
    : undefined;
  const warrantyMonths = model?.warranty_months ?? catalog?.warranty_months;
  const warranty = warrantyMonths === undefined ? "unknown" : warrantyStatus(purchaseMonth, warrantyMonths);
  const safety = hasSafetyIssue(args.problem);
  const route = `${safety ? "safety_" : ""}${warranty}`;
  const warrantySpoken = warranty === "active"
    ? "covered by warranty"
    : warranty === "expired"
      ? "warranty has expired"
      : "warranty is unknown";

  await retryState(() => desk(context.env).saveLookup(context.meta.conv, {
    product_type: type,
    product_spoken: productSpoken,
    warranty,
    safety_issue: safety,
  }));

  return {
    product_route: route,
    safety_issue: safety ? "true" : "false",
    product_spoken: productSpoken,
    warranty_spoken: warrantySpoken,
    visit_charge_spoken: catalog ? rupeesSpoken(catalog.visit_charge_rupees) : "",
    next: warranty === "active"
      ? "Tell the caller the visit is covered by warranty, then confirm where the technician should visit. Before registering, sum up the product, the problem and the area and wait for the caller to say yes."
      : `Tell the caller the ${warrantySpoken}, explain the visit charge using the supplied spoken amount, and ask whether they want to proceed. Register the complaint only after the caller agrees and confirms your summary of the product, the problem and the area.`,
  };
}
