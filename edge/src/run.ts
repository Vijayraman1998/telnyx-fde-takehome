import { nextStep, type Progress } from "./steps";
import { TOOLS } from "./tools";
import { asObject, customerFor, desk, type JsonObject } from "./tools/common";
import type { CallerMeta } from "./tools/types";

export type ToolMode = "mcp" | "action";

export interface ToolExecution {
  payload: JsonObject;
  outcome: unknown;
  conv_resolved_from?: "caller";
}

const ACTION_NAMES = new Set(["create_complaint", "book_installation", "request_human"]);

function realConversationId(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && value !== "none" && !value.includes("{{");
}

export function callerMeta(value: unknown): CallerMeta {
  const meta = asObject(value);
  return {
    caller: typeof meta.caller === "string" && meta.caller.length > 0 ? meta.caller : null,
    conv: realConversationId(meta.conv) ? meta.conv : "none",
    node: typeof meta.node === "string" ? meta.node : null,
  };
}

function complaintGuard(args: JsonObject, progress: Progress): JsonObject | null {
  if (!progress.product) {
    return { complaint_result: "blocked", reason: "product_lookup_required" };
  }
  if (progress.product.warranty !== "active" && args.charges_accepted !== true) {
    return { complaint_result: "blocked", reason: "charges_not_accepted" };
  }
  if (args.caller_confirmed !== true || typeof args.summary !== "string" || args.summary.trim().length === 0) {
    return { complaint_result: "blocked", reason: "caller_confirmation_required" };
  }
  return null;
}

function bookingGuard(args: JsonObject, progress: Progress, caller: string | null): JsonObject | null {
  if (typeof args.slot_id !== "string" || !progress.slots_offered.includes(args.slot_id)) {
    return { booking_result: "blocked", reason: "slot_not_offered" };
  }
  if (args.caller_confirmed !== true || typeof args.summary !== "string" || args.summary.trim().length === 0) {
    return { booking_result: "blocked", reason: "caller_confirmation_required" };
  }
  const onFilePincode = customerFor(caller)?.pincode ?? "";
  const suppliedPincode = typeof args.pincode === "string" ? args.pincode : "";
  const pincode = suppliedPincode || onFilePincode;
  const needsCheck = !onFilePincode || (suppliedPincode.length > 0 && suppliedPincode !== onFilePincode);
  if (needsCheck && (!progress.pincode_ok || progress.checked_pincode !== pincode)) {
    return {
      booking_result: "pincode_not_checked",
      next: "Read the visit pincode back digit by digit and call check_pincode before booking.",
    };
  }
  return null;
}

function actionPrerequisite(
  name: string,
  rawArgs: unknown,
  progress: Progress,
  caller: string | null,
): JsonObject | null {
  const args = asObject(rawArgs);
  if (name === "create_complaint") {
    if (progress.complaint) {
      return {
        complaint_result: "created",
        ...progress.complaint,
        priority: progress.product?.safety ? "true" : "false",
      };
    }
    return complaintGuard(args, progress);
  }
  if (name === "book_installation") {
    if (progress.booking) {
      return {
        booking_result: "booked",
        ...progress.booking,
        other_slots: [],
      };
    }
    return bookingGuard(args, progress, caller);
  }
  return null;
}

function outcomeFor(name: string, resultField: string | undefined, payload: JsonObject): unknown {
  if (resultField && payload[resultField] !== undefined) return payload[resultField];
  if (name === "get_slots" && payload.booking_result !== "error") return "ok";
  return payload.result ?? "error";
}

export async function executeTool(
  name: string,
  rawArgs: unknown,
  env: Env,
  meta: CallerMeta,
  mode: ToolMode,
): Promise<ToolExecution> {
  const actor = desk(env);
  if (!realConversationId(meta.conv)) meta.conv = "none";

  let convResolvedFrom: "caller" | undefined;
  if (mode === "action" && meta.conv === "none" && meta.caller) {
    const resolved = await actor.latestConversationForCaller(meta.caller);
    if (realConversationId(resolved)) {
      meta.conv = resolved;
      convResolvedFrom = "caller";
    }
  }
  if (mode === "mcp" && meta.caller && realConversationId(meta.conv)) {
    await actor.noteCallerConversation(meta.caller, meta.conv);
  }

  const definition = TOOLS.find((tool) => tool.name === name);
  const isAction = ACTION_NAMES.has(name);
  const progress = await actor.session(meta.conv);
  let payload: JsonObject;

  if (!definition) {
    payload = {
      result: "error",
      next: "Use one of the available service tools with its required details.",
    };
  } else if (mode === "mcp" && isAction) {
    payload = {
      result: "error",
      next: `${name} is not available in this step through MCP. Continue with the available read-only tools and use the scoped action only when its step offers it.`,
    };
  } else {
    const prerequisite = mode === "action" ? actionPrerequisite(name, rawArgs, progress, meta.caller) : null;
    if (prerequisite) {
      payload = prerequisite;
    } else {
      const parsed = definition.schema.safeParse(rawArgs);
      if (!parsed.success) {
        payload = definition.validationError(rawArgs);
      } else {
        try {
          payload = await definition.run(parsed.data, { env, meta });
        } catch {
          payload = definition.systemError(rawArgs);
        }
      }
    }
  }

  const saved = await actor.saveProgress(meta.conv, progress, name, payload, rawArgs);
  if (mode === "action" && name === "create_complaint" && !progress.complaint && saved.complaint &&
      payload.complaint_result !== "created" && payload.complaint_result !== "duplicate") {
    payload = {
      complaint_result: "created",
      ...saved.complaint,
      priority: saved.product?.safety ? "true" : "false",
    };
  }
  if (mode === "action" && name === "book_installation" && !progress.booking && saved.booking &&
      payload.booking_result !== "booked") {
    payload = {
      booking_result: "booked",
      ...saved.booking,
      other_slots: [],
    };
  }

  const step = nextStep(progress, name, payload);
  payload = { ...payload, next_step: step.next_step, next: step.next };
  return {
    payload,
    outcome: outcomeFor(name, definition?.resultField, payload),
    ...(convResolvedFrom ? { conv_resolved_from: convResolvedFrom } : {}),
  };
}
