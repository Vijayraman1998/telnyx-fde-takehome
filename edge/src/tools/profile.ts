import { z } from "zod";
import { CATALOG, productsSpoken } from "../seed";
import { customerFor, warrantyStatus } from "./common";
import type { JsonObject } from "./common";
import type { ToolContext } from "./types";

export const callerProfileSchema = z.object({}).strict();
type Args = z.infer<typeof callerProfileSchema>;

function result(next: string, outcome = "error", args?: Partial<Args>): JsonObject {
  return {
    result: outcome,
    first_name: args && "first_name" in args ? args.first_name : "",
    products_on_file: [],
    products_on_file_spoken: "",
    address_short: "",
    visit_pincode: "",
    next,
  };
}

export const callerProfileValidationError = (): JsonObject =>
  result("Ask the caller to repeat any missing identity detail, then call get_caller_profile with no arguments.");

export const callerProfileSystemError = (): JsonObject =>
  result("Apologise that the service system is unavailable and suggest calling again in a few minutes; offer to log the call.");

export async function getCallerProfile(_args: Args, context: ToolContext): Promise<JsonObject> {
  const customer = customerFor(context.meta.caller);
  if (!customer) {
    return {
      result: "new",
      first_name: "",
      products_on_file: [],
      products_on_file_spoken: "",
      address_short: "",
      visit_pincode: "",
      next: "Ask for the caller's first name, then collect the six-digit pincode where the product is and call check_pincode.",
    };
  }

  return {
    result: "known",
    first_name: customer.first_name,
    products_on_file: customer.products.map((product) => ({
      product_id: product.product_id,
      type: product.type,
      name_spoken: product.name_spoken,
      warranty: warrantyStatus(
        product.purchase_month,
        CATALOG.find((item) => item.type === product.type)?.warranty_months ?? 0,
      ),
    })),
    products_on_file_spoken: productsSpoken(customer),
    address_short: customer.address_short,
    visit_pincode: customer.pincode,
    next: `Greet ${customer.first_name} by first name. If the caller has already said what they need, acknowledge it briefly and carry on with that; otherwise ask how you can help today. If a technician visit is needed, do not assume the address on file: ask whether to visit there or somewhere else.`,
  };
}
