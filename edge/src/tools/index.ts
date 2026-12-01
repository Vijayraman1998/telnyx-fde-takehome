import type { ZodType } from "zod";
import { PRODUCT_TYPES, PURCHASE_CHANNELS } from "../seed";
import type { JsonObject } from "./common";
import type { ToolContext, ToolDefinition } from "./types";
import { callerProfileSchema, callerProfileSystemError, callerProfileValidationError, getCallerProfile } from "./profile";
import { checkPincode, pincodeSchema, pincodeSystemError, pincodeValidationError } from "./pincode";
import { lookupProduct, lookupProductSchema, lookupProductSystemError, lookupProductValidationError } from "./lookup";
import { complaintSchema, complaintSystemError, complaintValidationError, createComplaint } from "./complaint";
import { installationSchema, installationSystemError, installationValidationError, registerInstallation } from "./booking";
import { getTicketStatus, ticketStatusSchema, ticketStatusSystemError, ticketStatusValidationError } from "./tickets";
import { LOG_CALL_REASON_TYPES, logCall, logCallSchema, logCallSystemError, logCallValidationError } from "./human";

function define<Args>(definition: Omit<ToolDefinition, "schema" | "run"> & {
  schema: ZodType<Args>;
  run: (args: Args, context: ToolContext) => Promise<JsonObject>;
}): ToolDefinition {
  return {
    ...definition,
    run: (args, context) => definition.run(args as Args, context),
  };
}

const productType = {
  type: "string",
  enum: PRODUCT_TYPES,
  description: "the catalog product type",
};
const product = { type: "string", description: "the product in the caller's words" };
const problem = { type: "string", description: "the problem in the caller's own words" };
const model = { type: "string", description: "model name only if the caller said it" };
const purchaseChannel = {
  type: "string",
  enum: PURCHASE_CHANNELS,
  description: "exactly what the caller said when asked where they bought it; never assume online",
};
const purchasePlaceWords = {
  type: "string",
  description: "The caller's own words when asked where they bought it, for example 'from Amazon' or 'the Reliance Digital shop'. Ask the caller; never fill this in yourself.",
};
const whatsapp = { type: "boolean", description: "true if the caller said this number has WhatsApp" };
const area = {
  type: "string",
  description: "the visit address or landmark the caller gave, or the address on file if they chose it",
};
const pincode = {
  type: "string",
  pattern: "^\\d{6}$",
  description: "six digits the caller said, or the pincode on file if they chose that address; never guess",
};
const pincodeWords = {
  type: "string",
  description: "the caller's exact words from this call in which they said the pincode, for example 'five six zero zero three four'. Never fill this from an area name.",
};
const pincodeUnknown = {
  type: "boolean",
  description: "true when the caller said they do not know the pincode of the visit address. Pass the caller's words in pincode_unknown_words.",
};
const pincodeUnknownWords = {
  type: "string",
  description: "required when pincode_unknown is true: the caller's exact words from this call saying they do not know the pincode, for example 'I don't know the pincode'.",
};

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
    description: "Use after a new caller gives their six-digit visit pincode, or when an existing caller gives a different pincode. Call it to check whether technicians cover that area. Only with a pincode the caller said in this conversation; never guess one. If the caller does not know it, do not call this tool. Pass the caller's own words in pincode_words. Never work out a pincode from an area or landmark.",
    inputSchema: {
      type: "object",
      properties: {
        pincode,
        pincode_words: pincodeWords,
        first_name: { type: "string", description: "the caller's first name if they said it" },
      },
      required: ["pincode", "pincode_words"],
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
        product_type: productType,
        product,
        problem,
        model,
        purchase_month: {
          type: "string",
          pattern: "^\\d{4}-(0[1-9]|1[0-2])$",
          description: "the purchase month as YYYY-MM, only if the caller said it",
        },
      },
      required: ["product_type", "product", "problem"],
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
    description: "Use only to register a problem with a product the caller owns.",
    inputSchema: {
      type: "object",
      properties: {
        product_type: productType,
        product,
        problem,
        purchase_channel: purchaseChannel,
        purchase_place_words: purchasePlaceWords,
        whatsapp,
        area,
        pincode,
        pincode_unknown: pincodeUnknown,
        pincode_unknown_words: pincodeUnknownWords,
      },
      required: ["product_type", "product", "problem", "purchase_channel", "purchase_place_words", "whatsapp", "area"],
      additionalProperties: false,
    },
    schema: complaintSchema,
    resultField: "complaint_result",
    run: createComplaint,
    validationError: complaintValidationError,
    systemError: complaintSystemError,
  }),
  define({
    name: "register_installation",
    description: "Use only when the caller asks for a NEW product to be installed. Not for questions about an existing installation or visit (use get_ticket_status) and not for a faulty product (use create_complaint).",
    inputSchema: {
      type: "object",
      properties: {
        product_type: productType,
        product,
        model,
        purchase_channel: purchaseChannel,
        purchase_place_words: purchasePlaceWords,
        purchase_date: {
          type: "string",
          description: "required for store or canteen purchases: when the caller said they bought it, as YYYY-MM-DD or YYYY-MM, or their words if only rough",
        },
        whatsapp: { ...whatsapp, description: "required for store or canteen purchases: true if the caller said this number has WhatsApp" },
        area: { ...area, description: "required for store or canteen purchases: the visit address or landmark the caller gave, or the address on file if they chose it" },
        pincode: { ...pincode, description: "required for store or canteen purchases unless pincode_unknown is true: six digits the caller said, or the pincode on file if they chose that address; never guess" },
        pincode_unknown: { ...pincodeUnknown, description: "for store or canteen purchases, true when the caller said they do not know the pincode of the visit address. Pass the caller's words in pincode_unknown_words." },
        pincode_unknown_words: pincodeUnknownWords,
      },
      required: ["product_type", "product", "purchase_channel", "purchase_place_words"],
      additionalProperties: false,
    },
    schema: installationSchema,
    resultField: "installation_result",
    run: registerInstallation,
    validationError: installationValidationError,
    systemError: installationSystemError,
  }),
  define({
    name: "get_ticket_status",
    description: "Use when the caller asks about an existing complaint or installation. Look up their calling number first, then use a ticket number only if they supply one.",
    inputSchema: {
      type: "object",
      properties: {
        ticket_number: { type: "string", description: "a ticket number the caller said, like VG-123456" },
      },
      additionalProperties: false,
    },
    schema: ticketStatusSchema,
    resultField: "ticket_result",
    run: getTicketStatus,
    validationError: ticketStatusValidationError,
    systemError: ticketStatusSystemError,
  }),
  define({
    name: "log_call",
    description: "Use to log the call with a reason type and one-line reason when the caller wants a person or a transfer, asks for another language, cannot be understood, or has a problem this line cannot solve on the call.",
    inputSchema: {
      type: "object",
      properties: {
        reason_type: {
          type: "string",
          enum: LOG_CALL_REASON_TYPES,
          description: "the category of the reason for logging the call",
        },
        reason: { type: "string", description: "one line on why the call is being logged" },
      },
      required: ["reason_type", "reason"],
      additionalProperties: false,
    },
    schema: logCallSchema,
    resultField: "call_logged",
    run: logCall,
    validationError: logCallValidationError,
    systemError: logCallSystemError,
  }),
];

const READ_TOOL_NAMES = new Set([
  "get_caller_profile",
  "check_pincode",
  "lookup_product",
  "get_ticket_status",
]);

export const READ_TOOLS = TOOLS.filter((tool) => READ_TOOL_NAMES.has(tool.name));
