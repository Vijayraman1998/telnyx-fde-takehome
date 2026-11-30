import {
  CATALOG,
  CUSTOMERS,
  VISIT_CHARGE_RUPEES,
  type CatalogProduct,
  type Customer,
  type CustomerProduct,
  type Ticket,
} from "../seed";
import { rupeesSpoken, ticketSpoken } from "../spoken";

export type JsonObject = Record<string, unknown>;
export type WarrantyStatus = "active" | "expired" | "unknown";

export interface ValidationIssue {
  path: PropertyKey[];
  keys?: PropertyKey[];
}

const MISSING_FIELD_PHRASES: Record<string, string> = {
  whatsapp: "whether this number has WhatsApp",
  pincode: "the pincode, or pincode_unknown true if the caller does not know it",
  pincode_unknown: "the pincode, or pincode_unknown true if the caller does not know it",
  purchase_date: "when they bought it",
  purchase_channel: "where they bought it",
  area: "the visit address",
  product_type: "the product category",
  product: "the product",
  problem: "the issue",
  model: "the product model",
  purchase_month: "the purchase month",
  first_name: "the caller's first name",
  reason_type: "the reason type for logging the call",
  reason: "a short reason for logging the call",
};

function spokenList(items: string[]): string {
  if (items.length < 2) return items[0] ?? "the required tool details";
  return `${items.slice(0, -1).join(", ")}, and ${items[items.length - 1]}`;
}

export function missingDetailsResult(
  resultField: string,
  toolName: string,
  issues: readonly ValidationIssue[],
): JsonObject {
  const fields = issues.flatMap((issue) => {
    const field = issue.path[0];
    if (typeof field === "string") return [field];
    return (issue.keys ?? []).filter((key): key is string => typeof key === "string");
  });
  const missing = [...new Set(fields)];
  const spoken = spokenList(missing.map((field) => MISSING_FIELD_PHRASES[field] ?? field.replace(/_/g, " ")));
  return {
    [resultField]: "missing_details",
    missing,
    next: `Some details are missing: ${spoken}. If the caller already said them, pass them; otherwise ask only for those, then call ${toolName} again.`,
  };
}

export const SYSTEM_ERROR_NEXT = "Apologise that the service system is unavailable and suggest calling again in a few minutes; offer to log the call.";

export function installationDuplicateResult(ticket: Ticket): JsonObject {
  return {
    installation_result: "duplicate",
    ticket_id: ticket.id,
    ticket_spoken: ticketSpoken(ticket.id),
    status_spoken: ticket.status,
    next: "Tell the caller an installation is already registered for this product, give its ticket number and status, then ask if they need anything else.",
  };
}

export function chargeNoteSpoken(warranty: WarrantyStatus): string {
  const charge = rupeesSpoken(VISIT_CHARGE_RUPEES);
  if (warranty === "active") return "there will be no charges, as the product is under warranty";
  if (warranty === "expired") {
    return `a visit charge of ${charge} applies, and any repair charges will be told by the technician at the visit`;
  }
  return `if the product is out of warranty, a visit charge of ${charge} applies and the technician will tell you any repair charges at the visit; if it is in warranty there are no charges`;
}

export function asObject(value: unknown): JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as JsonObject
    : {};
}

export function withoutNullValues(value: unknown): JsonObject {
  return Object.fromEntries(Object.entries(asObject(value)).filter(([, field]) => field !== null && field !== ""));
}

export function normalise(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

export function areaMatchesOnFile(area: string, customer: Customer | undefined): boolean {
  const supplied = normalise(area);
  const onFile = normalise(customer?.address_short ?? "");
  return supplied.length > 0 && onFile.length > 0 &&
    (supplied.includes(onFile) || onFile.includes(supplied));
}

function matchScore(input: string, aliases: string[]): number {
  let score = 0;
  for (const alias of aliases) {
    const normalised = normalise(alias);
    if (normalised && (input === normalised || input.includes(normalised))) {
      score = Math.max(score, normalised.length);
    }
  }
  return score;
}

export function customerFor(caller: string | null): Customer | undefined {
  return caller ? CUSTOMERS[caller] : undefined;
}

export function findCustomerProduct(product: string, customer: Customer | undefined): CustomerProduct | undefined {
  if (!customer) return undefined;
  const input = normalise(product);
  let best: CustomerProduct | undefined;
  let bestScore = 0;
  for (const candidate of customer.products) {
    const catalog = CATALOG.find((item) => item.type === candidate.type);
    const score = matchScore(input, [candidate.type, candidate.name_spoken, ...(catalog?.aliases ?? [])]);
    if (score > bestScore) {
      best = candidate;
      bestScore = score;
    }
  }
  return best;
}

export function findCatalogProduct(product: string): CatalogProduct | undefined {
  const input = normalise(product);
  let best: CatalogProduct | undefined;
  let bestScore = 0;
  for (const candidate of CATALOG) {
    const score = matchScore(input, [
      candidate.type,
      ...candidate.aliases,
      ...candidate.models.flatMap((model) => [model.name, model.name_spoken ?? model.name]),
    ]);
    if (score > bestScore) {
      best = candidate;
      bestScore = score;
    }
  }
  return best;
}

export function findCatalogModel(
  product: string,
  catalog: CatalogProduct,
): CatalogProduct["models"][number] | undefined {
  const input = normalise(product);
  let best: CatalogProduct["models"][number] | undefined;
  let bestScore = 0;
  for (const candidate of catalog.models) {
    const score = matchScore(input, [candidate.name, candidate.name_spoken ?? candidate.name]);
    if (score > bestScore) {
      best = candidate;
      bestScore = score;
    }
  }
  return best;
}

export function productNameSpoken(
  product: string,
  model: string | undefined,
  catalog: CatalogProduct | undefined,
  onFile?: CustomerProduct,
): string {
  if (onFile) return onFile.name_spoken;
  const selectedModel = catalog
    ? findCatalogModel(model ?? "", catalog) ?? findCatalogModel(product, catalog)
    : undefined;
  const spokenModel = selectedModel?.name_spoken ?? model ?? selectedModel?.name;
  return spokenModel ? `${spokenModel} ${catalog?.type ?? product}` : catalog?.type ?? product;
}

export function warrantyStatus(purchaseMonth: string | undefined, warrantyMonths: number): "active" | "expired" | "unknown" {
  if (!purchaseMonth) return "unknown";
  const match = /^(\d{4})-(\d{2})$/.exec(purchaseMonth);
  if (!match) return "unknown";
  const month = Number(match[2]);
  if (month < 1 || month > 12) return "unknown";
  const expires = Date.UTC(Number(match[1]), month - 1 + warrantyMonths, 1);
  return Date.now() < expires ? "active" : "expired";
}

export function hasSafetyIssue(problem: string): boolean {
  return /\b(spark|sparks|sparking|smoke|smoking|burning smell|shock|shocks|fire|melting|melted|leaking near wiring)\b/i.test(problem);
}

export async function retryState<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch {
    return call();
  }
}

export function desk(env: Env) {
  return env.DESK.idFromName("desk");
}
