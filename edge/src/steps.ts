import type { JsonObject } from "./tools/common";

export type NextStep =
  | "identify_caller"
  | "ask_need"
  | "identify_product"
  | "safety_warning"
  | "explain_charges"
  | "confirm_and_register"
  | "installation_details"
  | "confirm_place"
  | "offer_slots"
  | "confirm_and_book"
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
  product_spoken: string;
  route: ProductRoute;
  safety: boolean;
  warranty: "active" | "expired" | "unknown";
  visit_charge_spoken: string;
}

export interface TicketProgress {
  ticket_id: string;
  ticket_spoken: string;
  visit_spoken: string;
}

export interface Progress {
  caller: "unknown" | "known" | "new";
  first_name: string;
  pincode_ok: boolean;
  checked_pincode: string;
  area_spoken: string;
  product: ProductProgress | null;
  current_request: "none" | "complaint" | "installation";
  slots_offered: string[];
  complaint: TicketProgress | null;
  booking: TicketProgress | null;
  human_route: null | "logged";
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

export function emptyProgress(updated_at = new Date().toISOString()): Progress {
  return {
    caller: "unknown",
    first_name: "",
    pincode_ok: false,
    checked_pincode: "",
    area_spoken: "",
    product: null,
    current_request: "none",
    slots_offered: [],
    complaint: null,
    booking: null,
    human_route: null,
    logged_reason: "",
    updated_at,
  };
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function ticketProgress(result: JsonObject): TicketProgress | null {
  const ticket_id = text(result.ticket_id);
  if (!ticket_id) return null;
  return {
    ticket_id,
    ticket_spoken: text(result.ticket_spoken),
    visit_spoken: text(result.visit_spoken),
  };
}

export function applyToolResult(progress: Progress, toolName: string, result: JsonObject, rawArgs?: unknown): Progress {
  const next: Progress = {
    ...progress,
    product: progress.product ? { ...progress.product } : null,
    slots_offered: [...progress.slots_offered],
    complaint: progress.complaint ? { ...progress.complaint } : null,
    booking: progress.booking ? { ...progress.booking } : null,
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
        const args = typeof rawArgs === "object" && rawArgs !== null && !Array.isArray(rawArgs)
          ? rawArgs as JsonObject
          : {};
        next.checked_pincode = next.pincode_ok ? text(args.pincode) : "";
        next.area_spoken = text(result.area_spoken);
        if (text(result.customer_first_name)) next.first_name = text(result.customer_first_name);
      }
      break;

    case "lookup_product": {
      next.current_request = "complaint";
      const route = text(result.product_route) as ProductRoute;
      if (PRODUCT_ROUTES.has(route)) {
        next.product = {
          product_spoken: text(result.product_spoken),
          route,
          safety: result.safety_issue === "true",
          warranty: route.replace("safety_", "") as ProductProgress["warranty"],
          visit_charge_spoken: text(result.visit_charge_spoken),
        };
      }
      break;
    }

    case "get_slots":
      next.current_request = "installation";
      if (Array.isArray(result.slots) && result.booking_result !== "error") {
        next.slots_offered = result.slots.flatMap((slot) => {
          const slotId = typeof slot === "object" && slot !== null && !Array.isArray(slot)
            ? text((slot as JsonObject).slot_id)
            : "";
          return slotId ? [slotId] : [];
        });
      }
      break;

    case "create_complaint":
      if (result.complaint_result === "created" || result.complaint_result === "duplicate") {
        next.complaint = ticketProgress(result) ?? next.complaint;
        next.current_request = "none";
      }
      break;

    case "book_installation":
      if (result.booking_result === "booked") {
        next.booking = ticketProgress(result) ?? next.booking;
        next.current_request = "none";
      }
      break;

    case "request_human":
      if (result.human_route === "logged") {
        next.human_route = "logged";
        const args = typeof rawArgs === "object" && rawArgs !== null && !Array.isArray(rawArgs)
          ? rawArgs as JsonObject
          : {};
        next.logged_reason = text(args.reason);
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

function fallbackStep(progress: Progress): NextStep {
  if (progress.current_request === "installation") {
    return progress.slots_offered.length > 0 ? "confirm_and_book" : "offer_slots";
  }
  if (progress.current_request === "complaint") {
    if (!progress.product) return "identify_product";
    if (progress.product.safety) return "safety_warning";
    return progress.product.warranty === "active" ? "confirm_and_register" : "explain_charges";
  }
  if (progress.complaint || progress.booking || progress.human_route) return "wrap_up";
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
      if (result.pincode_serviceable === "false") {
        return guidance("ask_need", suppliedInstruction(
          result,
          "Explain that the pincode is not covered and a visit cannot be booked, then ask if the caller needs anything else.",
        ));
      }
      if (result.pincode_serviceable === "true" && progress.current_request === "complaint") {
        return guidance(
          "confirm_and_register",
          "Confirm where the technician should visit, sum up the product, problem and area, and wait for a clear yes.",
        );
      }
      if (result.pincode_serviceable === "true" && progress.current_request === "installation") {
        return guidance(
          "offer_slots",
          "Tell the caller the area is covered, then call get_slots with visit_place_confirmed true and the product.",
        );
      }
      if (result.pincode_serviceable === "true") {
        return guidance("ask_need", suppliedInstruction(result, "Tell the caller the area is covered and ask how you can help."));
      }
      return guidance(fallbackStep(progress), suppliedInstruction(
        result,
        "Collect a valid six-digit pincode and retry the check.",
      ));

    case "lookup_product":
      if (text(result.product_route).startsWith("safety_")) {
        return guidance(
          "safety_warning",
          "Tell the caller, in your own words, to switch the product off at the wall socket and not touch it until a technician has checked it. Then explain the visit charge if there is one, and confirm the visit area before registering the complaint.",
        );
      }
      if (result.product_route === "active") {
        return guidance(
          "confirm_and_register",
          "Tell the caller the visit is covered by warranty, confirm where the technician should visit, sum up product, problem and area, and wait for a clear yes.",
        );
      }
      if (result.product_route === "expired" || result.product_route === "unknown") {
        return guidance("explain_charges", suppliedInstruction(
          result,
          "Explain the warranty status and visit charge, then ask whether the caller wants to proceed.",
        ));
      }
      return guidance("identify_product", suppliedInstruction(
        result,
        "Collect the product and the caller's description of the problem, then retry the product lookup.",
      ));

    case "get_slots":
      if (result.booking_result === "duplicate") {
        return guidance("wrap_up", suppliedInstruction(result, "Tell the caller about the existing installation and ask if they need anything else."));
      }
      if (result.booking_result === "place_not_confirmed") {
        return guidance("confirm_place", suppliedInstruction(
          result,
          "Ask where the technician should visit before offering installation slots.",
        ));
      }
      if (Array.isArray(result.slots) && result.slots.length > 0 && result.booking_result !== "error") {
        return guidance("confirm_and_book", suppliedInstruction(
          result,
          "Offer up to three slots, ask which one the caller prefers, then confirm the booking details and wait for a clear yes.",
        ));
      }
      return guidance(result.booking_result === "error" ? "installation_details" : "log_and_close", suppliedInstruction(
        result,
        "Collect valid installation details and retry the slot lookup.",
      ));

    case "create_complaint":
      if (result.complaint_result === "blocked") {
        if (result.reason === "product_lookup_required") {
          return guidance("identify_product", "Look up the product and its problem before registering the complaint.");
        }
        if (result.reason === "charges_not_accepted") {
          return guidance("explain_charges", "Explain the visit charge and ask whether the caller accepts it before registering the complaint.");
        }
        return guidance("confirm_and_register", "Read the product, problem and visit details back to the caller and wait for a clear yes before registering the complaint.");
      }
      if (result.complaint_result === "created" || result.complaint_result === "duplicate") {
        return guidance("wrap_up", suppliedInstruction(
          result,
          "Give the complaint ticket number and visit window, then ask if the caller needs anything else.",
        ));
      }
      return guidance(progress.product ? "confirm_and_register" : "identify_product", suppliedInstruction(
        result,
        "Collect and confirm the complaint details before retrying registration.",
      ));

    case "book_installation":
      if (result.booking_result === "duplicate") {
        return guidance("wrap_up", suppliedInstruction(result, "Tell the caller about the existing installation and ask if they need anything else."));
      }
      if (result.booking_result === "pincode_not_checked") {
        return guidance("confirm_place", suppliedInstruction(
          result,
          "Read the visit pincode back digit by digit and call check_pincode before booking.",
        ));
      }
      if (result.booking_result === "blocked") {
        if (result.reason === "slot_not_offered") {
          return guidance("offer_slots", "Call get_slots and offer the returned slots before asking the caller to choose one.");
        }
        return guidance("confirm_and_book", "Read the selected product, slot and visit details back to the caller and wait for a clear yes before booking.");
      }
      if (result.booking_result === "booked") {
        return guidance("wrap_up", suppliedInstruction(
          result,
          "Give the installation ticket number and visit window, then ask if the caller needs anything else.",
        ));
      }
      if (result.booking_result === "slot_taken" && Array.isArray(result.other_slots) && result.other_slots.length > 0) {
        return guidance(
          "offer_slots",
          "Explain that the selected slot was just taken, call get_slots again, and offer only the newly returned slots before asking the caller to choose and confirm one.",
        );
      }
      if (result.booking_result === "slot_taken") {
        return guidance("log_and_close", suppliedInstruction(
          result,
          "Explain that no installation slots are available and offer to log the call so someone gets back to the caller.",
        ));
      }
      return guidance(progress.slots_offered.length > 0 ? "confirm_and_book" : "offer_slots", suppliedInstruction(
        result,
        "Offer an available slot and collect confirmation before retrying the booking.",
      ));

    case "get_ticket_status":
      if (result.ticket_overdue === "true") {
        return guidance("log_and_close", suppliedInstruction(
          result,
          "Apologise that the ticket is overdue, give the returned status and visit window, and tell the caller you will log the call so someone gets back to them.",
        ));
      }
      return guidance("give_status", suppliedInstruction(
        result,
        "Give the caller the returned ticket status and visit window, then ask if they need anything else.",
      ));

    case "request_human":
      if (result.human_route === "logged") {
        return guidance("wrap_up", suppliedInstruction(
          result,
          "Tell the caller the call has been logged so someone gets back to them, then close the conversation.",
        ));
      }
      return guidance("log_and_close", suppliedInstruction(
        result,
        "Collect a short reason so the call can be logged and someone gets back to the caller, then retry request_human.",
      ));
  }

  return guidance(fallbackStep(progress), suppliedInstruction(
    result,
    "Continue with the next available step for the caller's request.",
  ));
}
