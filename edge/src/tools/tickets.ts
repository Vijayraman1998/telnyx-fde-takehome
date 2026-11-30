import { z } from "zod";
import type { Ticket } from "../seed";
import { ticketSpoken, visitSpoken } from "../spoken";
import { desk, retryState, SYSTEM_ERROR_NEXT, type JsonObject } from "./common";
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
    ticket_spoken: ticketSpoken(ticket.id),
    product_spoken: ticket.product.name_spoken,
    status_spoken: ticket.status,
    visit_spoken: visitSpoken(ticket.visit_window.start, ticket.visit_window.end),
  };
}

function normaliseTicketNumber(value: string): string {
  const compact = value.toUpperCase().replace(/\s/g, "");
  return /^VG\d{6}$/.test(compact) ? `VG-${compact.slice(2)}` : compact;
}

export async function getTicketStatus(args: Args, context: ToolContext): Promise<JsonObject> {
  const owned = await retryState(() => desk(context.env).tickets(context.meta.caller ?? ""));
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

  const overdue = tickets.some((ticket) => ticket.overdue);
  return {
    ticket_result: tickets.length === 1 ? "found" : "several",
    tickets: tickets.map(spokenTicket),
    ticket_overdue: overdue ? "true" : "false",
    next: overdue
      ? "Apologise that the ticket is overdue, give the returned status and visit window, and tell the caller you will log the call so someone gets back to them."
      : tickets.length > 1
        ? "Ask which ticket the caller means, referring to the products in the returned tickets."
        : "Give the caller the returned ticket status and visit window in plain spoken language, then ask if they need anything else.",
  };
}
