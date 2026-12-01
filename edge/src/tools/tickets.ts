import { z } from "zod";
import type { Ticket } from "../seed";
import { ticketSpoken, visitSpoken } from "../spoken";
import { customerFor, desk, retryState, SYSTEM_ERROR_NEXT, type JsonObject } from "./common";
import type { ToolContext } from "./types";

export const ticketStatusSchema = z.object({ ticket_number: z.string().min(1).optional() }).strict();
type Args = z.infer<typeof ticketStatusSchema>;

const UNKNOWN_TICKET_NEXT = "Explain that you can only share tickets registered to the number they are calling from, and that they can call from that number.";

function errorResult(next: string): JsonObject {
  return { ticket_result: "error", tickets: [], ticket_overdue: "false", next };
}

export const ticketStatusValidationError = (): JsonObject =>
  errorResult("Ask the caller for the complete ticket number, or call get_ticket_status without a number to list tickets on their calling number.");
export const ticketStatusSystemError = (): JsonObject => errorResult(SYSTEM_ERROR_NEXT);

function spokenTicket(ticket: Ticket): JsonObject {
  return {
    ticket_id: ticket.id,
    ticket_spoken: ticketSpoken(ticket.id),
    type_spoken: ticket.type,
    product_spoken: ticket.product.name_spoken,
    status_spoken: ticket.status,
    visit_spoken: ticket.visit_window
      ? visitSpoken(ticket.visit_window.start, ticket.visit_window.end)
      : "",
    area_spoken: ticket.area ?? "",
    address_to_confirm: ticket.address_to_confirm === true ? "true" : "false",
  };
}

function normaliseTicketNumber(value: string): string {
  const compact = value.toUpperCase().replace(/\s/g, "");
  return /^VG\d{6}$/.test(compact) ? `VG-${compact.slice(2)}` : compact;
}

export async function getTicketStatus(args: Args, context: ToolContext): Promise<JsonObject> {
  const owned = await retryState(() => desk(context.env).tickets(context.meta.caller ?? ""));
  if (!customerFor(context.meta.caller) && owned.length === 0) {
    return {
      ticket_result: "not_registered",
      tickets: [],
      ticket_overdue: "false",
      next: "Tell the caller that this phone number is not registered with V-Guard service, so there are no tickets to share on this call. Ask them to call again from the phone number they registered with, then say goodbye.",
    };
  }
  let tickets = owned;
  let requested = false;
  if (args.ticket_number) {
    requested = true;
    const number = normaliseTicketNumber(args.ticket_number);
    tickets = owned.filter((ticket) => ticket.id === number);
  }

  if (tickets.length === 0) {
    return {
      ticket_result: "none",
      tickets: [],
      ticket_overdue: "false",
      next: requested
        ? UNKNOWN_TICKET_NEXT
        : "Tell the caller there are no open or recent tickets on this calling number, then ask for a ticket number if they have one.",
    };
  }

  if (tickets.length > 1) {
    return {
      ticket_result: "several",
      ticket_count: tickets.length,
      tickets: tickets.map(spokenTicket),
      ticket_overdue: "false",
      next: "Tell the caller how many tickets are on this number and list each one briefly: whether it is an installation or a complaint, and the product. Then ask which one they want the status of, and call get_ticket_status with that ticket number.",
    };
  }

  const overdue = tickets[0].overdue;
  return {
    ticket_result: "found",
    tickets: tickets.map(spokenTicket),
    ticket_overdue: overdue ? "true" : "false",
    next: overdue
      ? "Apologise that the ticket is overdue and give the returned status and the visit window if one is supplied. Then call log_call with reason_type overdue_ticket and a one-line reason, and follow its next field."
      : "Give the caller the returned ticket status and, if one is supplied, the visit window in plain spoken language, then ask if they need anything else.",
  };
}
