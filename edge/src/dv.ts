import { CUSTOMERS, productsSpoken } from "./seed";

function object(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function traceId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(4)), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function dvConversation(body: unknown): string {
  const conversation = object(object(object(body).data).payload).telnyx_conversation_id;
  return typeof conversation === "string" && conversation.length > 0 ? conversation : "none";
}

export function dvCaller(body: unknown): string | null {
  const caller = object(object(object(body).data).payload).telnyx_end_user_target;
  return typeof caller === "string" && caller.length > 0 ? caller : null;
}

export function buildDvResponse(body: unknown): { dynamic_variables: Record<string, string> } {
  const payload = object(object(object(body).data).payload);
  const caller = typeof payload.telnyx_end_user_target === "string" ? payload.telnyx_end_user_target : null;
  const customer = caller ? CUSTOMERS[caller] : undefined;

  return {
    dynamic_variables: {
      is_registered: customer ? "true" : "false",
      customer_first_name: customer?.first_name ?? "",
      products_on_file_spoken: productsSpoken(customer),
      address_short: customer?.address_short ?? "",
      visit_pincode: customer?.pincode ?? "",
      trace_id: traceId(),
      pincode_serviceable: "pending",
      product_route: "pending",
      complaint_result: "pending",
      installation_result: "pending",
      ticket_result: "pending",
      call_logged: "pending",
      ticket_overdue: "false",
    },
  };
}
