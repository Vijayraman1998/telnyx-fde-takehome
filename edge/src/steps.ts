import type { PurchaseChannel } from "./seed";
import type { JsonObject, WarrantyStatus } from "./tools/common";

export type NextStep =
  | "identify_caller"
  | "ask_need"
  | "identify_product"
  | "installation_details"
  | "ask_purchase_place"
  | "ask_whatsapp"
  | "register_installation"
  | "online_order_close"
  | "give_status"
  | "log_and_close"
  | "wrap_up";

export type ProductRoute =
  | "active"
  | "expired"
  | "unknown"
  | "safety_active"
  | "safety_expired"
  | "safety_unknown";

export interface ProductProgress {
  product_type: string;
  product_spoken: string;
  route: ProductRoute;
  safety: boolean;
  warranty: WarrantyStatus;
}

export interface TicketProgress {
  ticket_id: string;
  ticket_spoken: string;
}

export interface Progress {
  caller: "unknown" | "known" | "new";
  first_name: string;
  pincode_ok: boolean;
  checked_pincode: string;
  area_spoken: string;
  product: ProductProgress | null;
  current_request: "none" | "complaint" | "installation";
  ticket_overdue: boolean;
  purchase_channel: PurchaseChannel | null;
  whatsapp: boolean | null;
  complaint: TicketProgress | null;
  installation: TicketProgress | null;
  call_logged: boolean;
  logged_reason: string;
  updated_at: string;
}

export interface StepGuidance {
  next_step: NextStep;
  next: string;
}

const PRODUCT_ROUTES = new Set<ProductRoute>([
  "active",
  "expired",
  "unknown",
  "safety_active",
  "safety_expired",
  "safety_unknown",
]);
const PURCHASE_CHANNELS = new Set<PurchaseChannel>(["online", "store", "canteen"]);
const WARRANTIES = new Set<WarrantyStatus>(["active", "expired", "unknown"]);

export function emptyProgress(updated_at = new Date().toISOString()): Progress {
  return {
    caller: "unknown",
    first_name: "",
    pincode_ok: false,
    checked_pincode: "",
    area_spoken: "",
    product: null,
    current_request: "none",
    ticket_overdue: false,
    purchase_channel: null,
    whatsapp: null,
    complaint: null,
    installation: null,
    call_logged: false,
    logged_reason: "",
    updated_at,
  };
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function argsObject(rawArgs: unknown): JsonObject {
  return typeof rawArgs === "object" && rawArgs !== null && !Array.isArray(rawArgs)
    ? rawArgs as JsonObject
    : {};
}

function ticketProgress(result: JsonObject): TicketProgress | null {
  const ticket_id = text(result.ticket_id);
  if (!ticket_id) return null;
  return { ticket_id, ticket_spoken: text(result.ticket_spoken) };
}

function keepPurchaseDetails(progress: Progress, rawArgs: unknown): void {
  const args = argsObject(rawArgs);
  const channel = text(args.purchase_channel) as PurchaseChannel;
  if (PURCHASE_CHANNELS.has(channel)) progress.purchase_channel = channel;
  if (typeof args.whatsapp === "boolean") progress.whatsapp = args.whatsapp;
}

export function applyToolResult(
  progress: Progress,
  toolName: string,
  result: JsonObject,
  rawArgs?: unknown,
): Progress {
  const next: Progress = {
    ...progress,
    product: progress.product ? { ...progress.product } : null,
    complaint: progress.complaint ? { ...progress.complaint } : null,
    installation: progress.installation ? { ...progress.installation } : null,
  };

  switch (toolName) {
    case "get_caller_profile":
      if (result.result === "known" || result.result === "new") {
        next.caller = result.result;
        next.first_name = text(result.first_name);
      }
      break;

    case "check_pincode":
      if (result.pincode_serviceable === "true" || result.pincode_serviceable === "false") {
        next.pincode_ok = result.pincode_serviceable === "true";
        next.checked_pincode = next.pincode_ok ? text(argsObject(rawArgs).pincode) : "";
        next.area_spoken = text(result.area_spoken);
        if (text(result.customer_first_name)) next.first_name = text(result.customer_first_name);
      }
      break;

    case "lookup_product": {
      if (progress.current_request === "none") {
        next.purchase_channel = null;
        next.whatsapp = null;
      }
      next.current_request = "complaint";
      const route = text(result.product_route) as ProductRoute;
      if (PRODUCT_ROUTES.has(route)) {
        const routeWarranty = route.replace("safety_", "") as WarrantyStatus;
        const returnedWarranty = text(result.warranty_status) as WarrantyStatus;
        next.product = {
          product_type: text(argsObject(rawArgs).product_type),
          product_spoken: text(result.product_spoken),
          route,
          safety: result.safety_issue === "true",
          warranty: WARRANTIES.has(returnedWarranty) ? returnedWarranty : routeWarranty,
        };
      }
      break;
    }

    case "create_complaint":
      next.current_request = "complaint";
      keepPurchaseDetails(next, rawArgs);
      if (result.complaint_result === "created" || result.complaint_result === "duplicate") {
        next.complaint = ticketProgress(result) ?? next.complaint;
        next.current_request = "none";
        next.purchase_channel = null;
        next.whatsapp = null;
      }
      break;

    case "register_installation":
      if (result.installation_result === "wrong_tool") {
        next.current_request = "complaint";
        break;
      }
      next.current_request = "installation";
      keepPurchaseDetails(next, rawArgs);
      if (result.installation_result === "registered" || result.installation_result === "duplicate") {
        next.installation = ticketProgress(result) ?? next.installation;
        next.current_request = "none";
        next.purchase_channel = null;
        next.whatsapp = null;
      } else if (result.installation_result === "online_order") {
        next.current_request = "none";
        next.purchase_channel = null;
        next.whatsapp = null;
      }
      break;

    case "get_ticket_status":
      if (result.ticket_overdue === "true") next.ticket_overdue = true;
      break;

    case "log_call":
      if (result.call_logged === "true") {
        next.call_logged = true;
        next.logged_reason = text(argsObject(rawArgs).reason);
      }
      break;
  }

  return next;
}

function guidance(next_step: NextStep, next: string): StepGuidance {
  return { next_step, next };
}

function suppliedInstruction(result: JsonObject, fallback: string): string {
  return text(result.next) || fallback;
}

function systemFailure(result: JsonObject): boolean {
  return /service system is unavailable/i.test(text(result.next));
}

function missingDetailsStep(progress: Progress, toolName: string, result: JsonObject): NextStep {
  const fields = Array.isArray(result.missing) ? result.missing : [];
  const first = fields.find((field): field is string => typeof field === "string");
  if (first === "purchase_channel" || first === "purchase_place_words") return "ask_purchase_place";
  if (first === "whatsapp") return "ask_whatsapp";
  if (first === "purchase_date") return "installation_details";
  if (first === "first_name") return "identify_caller";
  if (first === "product_type" || first === "product" || first === "problem") {
    return toolName === "register_installation" ? "installation_details" : "identify_product";
  }
  if (first === "area" || first === "pincode" || first === "pincode_unknown" || first === "pincode_unknown_words") {
    if (toolName === "register_installation" || progress.current_request === "installation") {
      return "installation_details";
    }
    if (toolName === "create_complaint" || toolName === "lookup_product" || progress.current_request === "complaint") {
      return "identify_product";
    }
    return "identify_caller";
  }
  if (toolName === "lookup_product") return "identify_product";
  return fallbackStep(progress);
}

function fallbackStep(progress: Progress): NextStep {
  if (progress.current_request === "installation") {
    if (!progress.purchase_channel) return "ask_purchase_place";
    if (progress.purchase_channel === "online") return "online_order_close";
    if (progress.whatsapp === null) return "ask_whatsapp";
    return "register_installation";
  }
  if (progress.current_request === "complaint") {
    if (!progress.product) return "identify_product";
    if (!progress.purchase_channel) return "ask_purchase_place";
    return "ask_whatsapp";
  }
  if (progress.complaint || progress.installation || progress.call_logged) return "wrap_up";
  if (progress.pincode_ok || progress.caller !== "unknown") return "ask_need";
  return "identify_caller";
}

export function nextStep(progress: Progress, toolName: string, result: JsonObject): StepGuidance {
  if (systemFailure(result)) {
    return guidance("log_and_close", suppliedInstruction(
      result,
      "Apologise that the service system is unavailable and suggest calling again in a few minutes; offer to log the call so someone gets back to the caller.",
    ));
  }

  switch (toolName) {
    case "get_caller_profile":
      if (result.result === "known") {
        return guidance("ask_need", suppliedInstruction(result, "Greet the caller by first name and ask how you can help."));
      }
      return guidance("identify_caller", suppliedInstruction(
        result,
        "Ask for the caller's first name and six-digit pincode, then check whether the area is serviceable.",
      ));

    case "check_pincode":
      if (result.pincode_serviceable === "missing_details") {
        return guidance(missingDetailsStep(progress, toolName, result), suppliedInstruction(
          result,
          "Collect the missing pincode details and retry the check.",
        ));
      }
      if (result.pincode_serviceable === "false") {
        return guidance("ask_need", suppliedInstruction(
          result,
          "Explain that the pincode is not covered and a visit cannot be booked, then ask if the caller needs anything else.",
        ));
      }
      if (result.pincode_serviceable === "true" && progress.current_request === "none") {
        return guidance("ask_need", suppliedInstruction(
          result,
          "Tell the caller the area is covered and ask how you can help.",
        ));
      }
      if (result.pincode_serviceable === "true") {
        return guidance(fallbackStep(progress), suppliedInstruction(
          result,
          "Tell the caller the area is covered and carry on with their request.",
        ));
      }
      return guidance(fallbackStep(progress), suppliedInstruction(
        result,
        "Collect a valid six-digit pincode and retry the check.",
      ));

    case "lookup_product":
      if (result.product_route === "missing_details") {
        return guidance(missingDetailsStep(progress, toolName, result), suppliedInstruction(
          result,
          "Collect the missing product details and retry the product lookup.",
        ));
      }
      if (PRODUCT_ROUTES.has(text(result.product_route) as ProductRoute)) {
        return guidance("ask_purchase_place", suppliedInstruction(
          result,
          "Ask where they bought the product: online, from a store or from a canteen.",
        ));
      }
      return guidance("identify_product", suppliedInstruction(
        result,
        "Collect the product and the caller's description of the problem, then retry the product lookup.",
      ));

    case "create_complaint":
      if (result.complaint_result === "missing_details") {
        return guidance(missingDetailsStep(progress, toolName, result), suppliedInstruction(
          result,
          "Collect the missing complaint details before retrying registration.",
        ));
      }
      if (result.complaint_result === "blocked" && result.reason === "product_lookup_required") {
        return guidance("identify_product", "Look up this product and its problem before registering the complaint.");
      }
      if (result.complaint_result === "created" || result.complaint_result === "duplicate") {
        return guidance("wrap_up", suppliedInstruction(
          result,
          "Give the complaint ticket number and charge note, then ask if the caller needs anything else.",
        ));
      }
      return guidance(progress.product ? "ask_whatsapp" : "identify_product", suppliedInstruction(
        result,
        "Collect the remaining complaint details before retrying registration.",
      ));

    case "register_installation":
      if (result.installation_result === "missing_details") {
        return guidance(missingDetailsStep(progress, toolName, result), suppliedInstruction(
          result,
          "Collect the missing installation details before retrying registration.",
        ));
      }
      if (result.installation_result === "online_order") {
        return guidance("online_order_close", suppliedInstruction(
          result,
          "Tell the caller a technician will visit for the online order, then close the call politely.",
        ));
      }
      if (result.installation_result === "registered" || result.installation_result === "duplicate") {
        return guidance("wrap_up", suppliedInstruction(
          result,
          "Give the installation ticket number, then ask if the caller needs anything else.",
        ));
      }
      if (result.reason === "pincode_not_checked") {
        return guidance("installation_details", suppliedInstruction(
          result,
          "Read the visit pincode back digit by digit and call check_pincode before registering the installation.",
        ));
      }
      return guidance(fallbackStep(progress), suppliedInstruction(
        result,
        "Collect the remaining installation details before retrying registration.",
      ));

    case "get_ticket_status":
      if (result.ticket_result === "not_registered") {
        return guidance("wrap_up", suppliedInstruction(
          result,
          "Tell the caller this phone number is not registered, ask them to call from their registered number, then say goodbye.",
        ));
      }
      if (result.ticket_overdue === "true") {
        return guidance("log_and_close", suppliedInstruction(
          result,
          "Apologise that the ticket is overdue, give the returned status, then say the call is logged and someone from the service team will get back to them.",
        ));
      }
      return guidance("give_status", suppliedInstruction(
        result,
        "Give the caller the returned ticket status and, if supplied, visit window, then ask if they need anything else.",
      ));

    case "log_call":
      if (result.call_logged === "true") {
        return guidance("wrap_up", suppliedInstruction(
          result,
          "Tell the caller what happens next as the step instructions say, then close the conversation.",
        ));
      }
      return guidance("log_and_close", suppliedInstruction(
        result,
        "Collect a short reason so the call can be logged, then retry log_call.",
      ));
  }

  return guidance(fallbackStep(progress), suppliedInstruction(
    result,
    "Continue with the next available step for the caller's request.",
  ));
}
