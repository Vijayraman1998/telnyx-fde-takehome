import type { ZodType } from "zod";
import type { JsonObject } from "./common";
import type { ToolContext, ToolDefinition } from "./types";
import { callerProfileSchema, callerProfileSystemError, callerProfileValidationError, getCallerProfile } from "./profile";
import { checkPincode, pincodeSchema, pincodeSystemError, pincodeValidationError } from "./pincode";
import { lookupProduct, lookupProductSchema, lookupProductSystemError, lookupProductValidationError } from "./lookup";
import { complaintSchema, complaintSystemError, complaintValidationError, createComplaint } from "./complaint";
import { getSlots, slotsSchema, slotsSystemError, slotsValidationError } from "./slots";
import { bookInstallation, bookingSchema, bookingSystemError, bookingValidationError } from "./booking";
import { getTicketStatus, ticketStatusSchema, ticketStatusSystemError, ticketStatusValidationError } from "./tickets";
import { humanSchema, humanSystemError, humanValidationError, requestHuman } from "./human";

function define<Args>(definition: Omit<ToolDefinition, "schema" | "run"> & {
  schema: ZodType<Args>;
  run: (args: Args, context: ToolContext) => Promise<JsonObject>;
}): ToolDefinition {
  return {
    ...definition,
    run: (args, context) => definition.run(args as Args, context),
  };
}

export const TOOLS: ToolDefinition[] = [
  define({
    name: "get_caller_profile",
    description: "Use at the start of every conversation to identify the caller from the number they are calling from. It also returns their products and visit address on file.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    schema: callerProfileSchema,
    resultField: "result",
    run: getCallerProfile,
    validationError: callerProfileValidationError,
    systemError: callerProfileSystemError,
  }),
  define({
    name: "check_pincode",
    description: "Use after a new caller gives their six-digit visit pincode, or when an existing caller gives a different pincode. Call it to check whether technicians cover that area.",
    inputSchema: {
      type: "object",
      properties: { pincode: { type: "string", pattern: "^\\d{6}$" }, first_name: { type: "string" } },
      required: ["pincode"],
      additionalProperties: false,
    },
    schema: pincodeSchema,
    resultField: "pincode_serviceable",
    run: checkPincode,
    validationError: pincodeValidationError,
    systemError: pincodeSystemError,
  }),
  define({
    name: "lookup_product",
    description: "Use once the caller has identified a faulty product and described its problem. It matches products on file before the general catalog, checks warranty, and identifies safety hazards.",
    inputSchema: {
      type: "object",
      properties: {
        product: { type: "string" },
        problem: { type: "string" },
        model: { type: "string" },
        purchase_month: { type: "string", pattern: "^\\d{4}-(0[1-9]|1[0-2])$" },
      },
      required: ["product", "problem"],
      additionalProperties: false,
    },
    schema: lookupProductSchema,
    resultField: "product_route",
    run: lookupProduct,
    validationError: lookupProductValidationError,
    systemError: lookupProductSystemError,
  }),
  define({
    name: "create_complaint",
    description: "Use only after the caller confirms the product, problem and visit details, and accepts any applicable visit charge. It creates the complaint or returns an existing open complaint for the same product.",
    inputSchema: {
      type: "object",
      properties: {
        product: { type: "string" },
        problem: { type: "string" },
        area: { type: "string" },
        pincode: { type: "string", pattern: "^\\d{6}$" },
        pincode_unknown: {
          type: "boolean",
          description: "true when the caller said they do not know the pincode of the visit address",
        },
        charges_accepted: { type: "boolean" },
        caller_confirmed: { type: "boolean" },
        summary: { type: "string" },
      },
      required: ["product", "problem", "charges_accepted", "caller_confirmed", "summary"],
      additionalProperties: false,
    },
    schema: complaintSchema,
    resultField: "complaint_result",
    run: createComplaint,
    validationError: complaintValidationError,
    systemError: complaintSystemError,
  }),
  define({
    name: "get_slots",
    description: "Use when the caller wants a new product installation, after they have told you where the technician should visit and that area is serviceable. Pass visit_place_confirmed true only if the caller said in this conversation where the visit should be. Offer no more than the three slots returned.",
    inputSchema: {
      type: "object",
      properties: {
        product: { type: "string", description: "the product to install, in the caller's words" },
        pincode: { type: "string", pattern: "^\\d{6}$" },
        visit_place_confirmed: { type: "boolean" },
      },
      required: ["product", "visit_place_confirmed"],
      additionalProperties: false,
    },
    schema: slotsSchema,
    resultField: "booking_result",
    run: getSlots,
    validationError: slotsValidationError,
    systemError: slotsSystemError,
  }),
  define({
    name: "book_installation",
    description: "Use only after the caller selects an installation slot and confirms the booking details. It atomically reserves the slot and returns the installation ticket.",
    inputSchema: {
      type: "object",
      properties: {
        slot_id: { type: "string" },
        product: { type: "string" },
        model: { type: "string" },
        area: { type: "string", description: "the visit address or landmark the caller confirmed" },
        pincode: {
          type: "string",
          pattern: "^\\d{6}$",
          description: "the six-digit pincode of the visit address; the caller's pincode on file if they chose that address",
        },
        pincode_unknown: {
          type: "boolean",
          description: "true when the caller said they do not know the pincode of the visit address",
        },
        caller_confirmed: { type: "boolean" },
        summary: { type: "string" },
      },
      required: ["slot_id", "product", "area", "caller_confirmed", "summary"],
      additionalProperties: false,
    },
    schema: bookingSchema,
    resultField: "booking_result",
    run: bookInstallation,
    validationError: bookingValidationError,
    systemError: bookingSystemError,
  }),
  define({
    name: "get_ticket_status",
    description: "Use when the caller asks about an existing complaint or installation. Look up their calling number first, then use a ticket number only if they supply one.",
    inputSchema: {
      type: "object",
      properties: { ticket_number: { type: "string" } },
      additionalProperties: false,
    },
    schema: ticketStatusSchema,
    resultField: "ticket_result",
    run: getTicketStatus,
    validationError: ticketStatusValidationError,
    systemError: ticketStatusSystemError,
  }),
  define({
    name: "request_human",
    description: "Use to log the call with a one-line reason when the caller wants a person or a transfer, asks for another language, cannot be understood, or has a problem this line cannot solve on the call.",
    inputSchema: {
      type: "object",
      properties: { reason: { type: "string" } },
      required: ["reason"],
      additionalProperties: false,
    },
    schema: humanSchema,
    resultField: "human_route",
    run: requestHuman,
    validationError: humanValidationError,
    systemError: humanSystemError,
  }),
];

const READ_TOOL_NAMES = new Set([
  "get_caller_profile",
  "check_pincode",
  "lookup_product",
  "get_slots",
  "get_ticket_status",
]);

export const READ_TOOLS = TOOLS.filter((tool) => READ_TOOL_NAMES.has(tool.name));
