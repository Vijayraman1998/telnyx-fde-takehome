import { nextStep, type Progress } from "./steps";
import { TOOLS } from "./tools";
import { purchasePlaceWordsGuard } from "./tools/booking";
import { pincodeUnknownWordsGuard } from "./tools/pincodeUnknown";
import {
  areaMatchesOnFile,
  asObject,
  chargeNoteSpoken,
  customerFor,
  desk,
  withoutNullValues,
  type JsonObject,
} from "./tools/common";
import type { CallerMeta } from "./tools/types";

export type ToolMode = "mcp" | "action";

export interface ToolExecution {
  payload: JsonObject;
  outcome: unknown;
  conv_resolved_from?: "caller";
}

const ACTION_NAMES = new Set(["create_complaint", "register_installation", "log_call"]);

function sortedJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortedJson);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([, field]) => field !== null && field !== "")
    .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
    .map(([key, field]) => [key, sortedJson(field)]));
}

async function actionIdempotencyKey(conv: string, name: string, args: JsonObject): Promise<string> {
  const json = JSON.stringify(sortedJson(args));
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(json));
  const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `idem:${conv}:${name}:${hash}`;
}

async function cachedActionResult(env: Env, key: string): Promise<JsonObject | null> {
  try {
    const cached = await env.KV.get(key);
    return cached ? JSON.parse(cached) as JsonObject : null;
  } catch {
    return null;
  }
}

function shouldStoreActionResult(name: string, result: JsonObject): boolean {
  return (name === "create_complaint" && result.complaint_result === "created") ||
    (name === "register_installation" &&
      (result.installation_result === "registered" || result.installation_result === "online_order")) ||
    (name === "log_call" && result.call_logged === "true");
}

async function storeActionResult(env: Env, key: string, result: JsonObject): Promise<void> {
  try {
    await env.KV.put(key, JSON.stringify(result), { expirationTtl: 900 });
  } catch {
    // Idempotency is best-effort; a KV failure must not block the action.
  }
}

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

function pincodeGuard(
  args: JsonObject,
  progress: Progress,
  caller: string | null,
  resultField: "complaint_result" | "installation_result",
): JsonObject | null {
  if (args.pincode_unknown === true) return null;
  if (typeof args.pincode !== "string" || !/^\d{6}$/.test(args.pincode)) return null;
  const customer = customerFor(caller);
  const onFilePincode = customer?.pincode ?? "";
  if ((resultField === "complaint_result" || args.purchase_channel !== "online") &&
      typeof args.area === "string" && args.area.trim().length > 0 &&
      !areaMatchesOnFile(args.area, customer) && args.pincode === onFilePincode) {
    const toolName = resultField === "complaint_result" ? "create_complaint" : "register_installation";
    return {
      [resultField]: "missing_details",
      missing: ["pincode"],
      next: `The visit is at a new address, so the pincode on file does not apply. Ask the caller for the pincode of the new address, or pass pincode_unknown true if they do not know it, then call ${toolName} again.`,
    };
  }
  const needsCheck = !onFilePincode || args.pincode !== onFilePincode;
  if (needsCheck && (!progress.pincode_ok || progress.checked_pincode !== args.pincode)) {
    return {
      [resultField]: "pincode_not_checked",
      reason: "pincode_not_checked",
      next: `Read the visit pincode back digit by digit and call check_pincode before ${resultField === "complaint_result" ? "registering the complaint" : "registering the installation"}.`,
    };
  }
  return null;
}

function complaintGuard(args: JsonObject, progress: Progress, caller: string | null): JsonObject | null {
  if (args.purchase_channel !== undefined) {
    const purchasePlaceWordsError = purchasePlaceWordsGuard(args, "complaint_result");
    if (purchasePlaceWordsError) return purchasePlaceWordsError;
  }
  if (!(typeof args.area === "string" && areaMatchesOnFile(args.area, customerFor(caller)))) {
    const pincodeUnknownWordsError = pincodeUnknownWordsGuard(args, "complaint_result");
    if (pincodeUnknownWordsError) return pincodeUnknownWordsError;
  }
  if (!progress.product || progress.product.product_type !== args.product_type) {
    return { complaint_result: "blocked", reason: "product_lookup_required" };
  }
  return pincodeGuard(args, progress, caller, "complaint_result");
}

function actionPrerequisite(
  name: string,
  args: JsonObject,
  progress: Progress,
  caller: string | null,
): JsonObject | null {
  if (name === "create_complaint") return complaintGuard(args, progress, caller);
  if (name === "register_installation") {
    const purchasePlaceWordsError = purchasePlaceWordsGuard(args);
    if (purchasePlaceWordsError) return purchasePlaceWordsError;
    if (args.purchase_channel !== "online" &&
        !(typeof args.area === "string" && areaMatchesOnFile(args.area, customerFor(caller)))) {
      const pincodeUnknownWordsError = pincodeUnknownWordsGuard(args, "installation_result");
      if (pincodeUnknownWordsError) return pincodeUnknownWordsError;
    }
    return pincodeGuard(args, progress, caller, "installation_result");
  }
  if (name === "log_call" && args.reason_type === "overdue_ticket" && !progress.ticket_overdue) {
    return {
      call_logged: "false",
      next: "Call get_ticket_status first to find the caller's ticket, then follow its next field.",
    };
  }
  return null;
}

function withOnFilePincode(name: string, args: JsonObject, caller: string | null): JsonObject {
  const customer = customerFor(caller);
  if ((name === "create_complaint" || name === "register_installation") &&
      args.pincode === undefined && args.pincode_unknown !== true &&
      typeof args.area === "string" && areaMatchesOnFile(args.area, customer)) {
    return { ...args, pincode: customer?.pincode ?? "" };
  }
  return args;
}

function outcomeFor(resultField: string | undefined, payload: JsonObject): unknown {
  if (resultField && payload[resultField] !== undefined) return payload[resultField];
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
  const cleanedArgs = withoutNullValues(rawArgs);
  const args = withOnFilePincode(name, cleanedArgs, meta.caller);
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
  const cacheKey = mode === "action" && isAction && meta.conv !== "none"
    ? await actionIdempotencyKey(meta.conv, name, cleanedArgs)
    : null;
  if (cacheKey) {
    const cached = await cachedActionResult(env, cacheKey);
    if (cached) {
      return {
        payload: cached,
        outcome: outcomeFor(definition?.resultField, cached),
        ...(convResolvedFrom ? { conv_resolved_from: convResolvedFrom } : {}),
      };
    }
  }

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
    const prerequisite = mode === "action" ? actionPrerequisite(name, args, progress, meta.caller) : null;
    if (prerequisite) {
      payload = prerequisite;
    } else {
      const parsed = definition.schema.safeParse(args);
      if (!parsed.success) {
        payload = definition.validationError(args, parsed.error.issues);
      } else {
        try {
          payload = await definition.run(parsed.data, { env, meta, progress });
        } catch {
          payload = definition.systemError(args);
        }
      }
    }
  }

  const saved = await actor.saveProgress(meta.conv, progress, name, payload, args);
  if (mode === "action" && name === "create_complaint" && !progress.complaint && saved.complaint &&
      payload.complaint_result !== "created" && payload.complaint_result !== "duplicate") {
    const warranty = saved.product?.warranty ?? "unknown";
    payload = {
      complaint_result: "created",
      ...saved.complaint,
      priority: saved.product?.safety ? "true" : "false",
      warranty_status: warranty,
      charge_note_spoken: chargeNoteSpoken(warranty),
    };
  }
  if (mode === "action" && name === "register_installation" && !progress.installation && saved.installation &&
      payload.installation_result !== "registered" && payload.installation_result !== "duplicate") {
    payload = {
      installation_result: "registered",
      ...saved.installation,
    };
  }

  const step = nextStep(progress, name, payload);
  payload = { ...payload, next_step: step.next_step, next: step.next };
  if (cacheKey && shouldStoreActionResult(name, payload)) {
    await storeActionResult(env, cacheKey, payload);
  }
  return {
    payload,
    outcome: outcomeFor(definition?.resultField, payload),
    ...(convResolvedFrom ? { conv_resolved_from: convResolvedFrom } : {}),
  };
}
