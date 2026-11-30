import { StatefulActor } from "@telnyx/edge-runtime";
import { TICKETS, type ProductRef, type Ticket } from "./seed";
import { applyToolResult, emptyProgress, type Progress } from "./steps";
import type { JsonObject } from "./tools/common";
import { complaintWindow, installationSlots, type InstallationSlot } from "./tools/schedule";

const SESSION_TTL_MS = 2 * 60 * 60 * 1000;

interface CaptureEntry {
  sequence: number;
  record: object;
}

interface ConversationTicket {
  conv_id: string;
  updated_at: string;
}

interface CallerConversation {
  conv: string;
  at: string;
}

interface StoredState {
  tickets: Ticket[];
  slots: Record<string, number>;
  sessions: Record<string, Progress>;
  ticket_conversations: Record<string, ConversationTicket>;
  caller_conversations: Record<string, CallerConversation>;
  captures: Record<string, CaptureEntry[]>;
  capture_sequence: number;
}

export interface CreateComplaintInput {
  phone: string;
  conv_id: string;
  product: ProductRef;
  problem: string;
  area: string;
  pincode: string;
  pincode_unknown?: boolean;
  charges_accepted: boolean;
  problem_has_safety_issue: boolean;
}

export interface CreateComplaintResult {
  result: "created" | "duplicate";
  ticket: Ticket | null;
  priority: boolean;
}

export interface BookInstallationInput {
  slot_id: string;
  phone: string;
  conv_id?: string;
  product: ProductRef;
  area: string;
  pincode: string;
  pincode_unknown?: boolean;
}

export interface BookInstallationResult {
  ok: boolean;
  ticket: Ticket | null;
  other_slots: InstallationSlot[];
  duplicate?: boolean;
}

function emptyState(): StoredState {
  return {
    tickets: [],
    slots: {},
    sessions: {},
    ticket_conversations: {},
    caller_conversations: {},
    captures: {},
    capture_sequence: 0,
  };
}

function conversationTicket(
  state: StoredState,
  conv_id: string | undefined,
  type: Ticket["type"],
  productType: string,
): Ticket | null {
  if (!conv_id) return null;
  const ticket = [...state.tickets, ...TICKETS].find((candidate) => {
    const link = state.ticket_conversations[candidate.id];
    if (!link || link.conv_id !== conv_id || candidate.type !== type || candidate.product.type !== productType) {
      return false;
    }
    const updatedAt = Date.parse(link.updated_at);
    return Number.isFinite(updatedAt) && Date.now() - updatedAt < SESSION_TTL_MS;
  });
  return ticket ? { ...ticket, product: { ...ticket.product }, visit_window: { ...ticket.visit_window } } : null;
}

function rememberConversationTicket(state: StoredState, ticket_id: string, conv_id: string | undefined): void {
  if (conv_id) state.ticket_conversations[ticket_id] = { conv_id, updated_at: new Date().toISOString() };
}

function openComplaint(ticket: Ticket): boolean {
  return ticket.type === "complaint" && !/closed|resolved|cancelled/i.test(ticket.status);
}

export class ServiceDesk extends StatefulActor {
  private _queue: Promise<void> = Promise.resolve();

  async _atomic<T>(operation: () => Promise<T>): Promise<T> {
    const previous = this._queue;
    let release!: () => void;
    this._queue = new Promise<void>((resolve) => { release = resolve; });
    await previous;
    try {
      return await operation();
    } finally {
      release();
    }
  }

  async _state(): Promise<StoredState> {
    const stored = await this.ctx.storage.get<StoredState>("service-desk");
    return {
      tickets: Array.isArray(stored?.tickets) ? stored.tickets : [],
      slots: stored?.slots && typeof stored.slots === "object" ? stored.slots : {},
      sessions: stored?.sessions && typeof stored.sessions === "object" ? stored.sessions : {},
      ticket_conversations: stored?.ticket_conversations && typeof stored.ticket_conversations === "object"
        ? stored.ticket_conversations
        : {},
      caller_conversations: stored?.caller_conversations && typeof stored.caller_conversations === "object"
        ? stored.caller_conversations
        : {},
      captures: stored?.captures && typeof stored.captures === "object" ? stored.captures : {},
      capture_sequence: typeof stored?.capture_sequence === "number" ? stored.capture_sequence : 0,
    };
  }

  _newTicketId(allTickets: Ticket[]): string {
    const used = new Set(allTickets.map((ticket) => ticket.id));
    let id = "";
    do {
      const random = crypto.getRandomValues(new Uint32Array(1))[0];
      id = `VG-${String(100000 + (random % 900000))}`;
    } while (used.has(id));
    return id;
  }

  _freeSlots(state: StoredState, current = installationSlots()): InstallationSlot[] {
    for (const slot of current) {
      if (state.slots[slot.slot_id] === undefined) state.slots[slot.slot_id] = 1;
    }
    return current.filter((slot) => (state.slots[slot.slot_id] ?? 0) > 0);
  }

  async ping(): Promise<string> {
    return "pong";
  }

  async noteCallerConversation(caller: string, conv: string): Promise<void> {
    if (!caller || !conv.trim() || conv === "none" || conv.includes("{{")) return;
    return this._atomic(async () => {
      const state = await this._state();
      delete state.caller_conversations[caller];
      state.caller_conversations[caller] = { conv, at: new Date().toISOString() };
      const callers = Object.keys(state.caller_conversations);
      if (callers.length > 1000) delete state.caller_conversations[callers[0]];
      await this.ctx.storage.put("service-desk", state);
    });
  }

  async latestConversationForCaller(caller: string, maxAgeMinutes = 30): Promise<string | null> {
    const state = await this._state();
    const latest = state.caller_conversations[caller];
    if (!latest || !latest.conv.trim() || latest.conv === "none" || latest.conv.includes("{{")) return null;
    const at = Date.parse(latest.at);
    if (!Number.isFinite(at) || Date.now() - at > maxAgeMinutes * 60 * 1000) return null;
    return latest.conv;
  }

  async appendCapture(conv: string, record: object): Promise<void> {
    return this._atomic(async () => {
      const state = await this._state();
      const conversation = conv || "none";
      const records = state.captures[conversation] ?? [];
      state.capture_sequence += 1;
      delete state.captures[conversation];
      state.captures[conversation] = [
        { sequence: state.capture_sequence, record },
        ...records,
      ].slice(0, 300);
      const conversations = Object.keys(state.captures);
      if (conversations.length > 100) delete state.captures[conversations[0]];
      await this.ctx.storage.put("service-desk", state);
    });
  }

  async getCaptures(conv: string | null, n: number): Promise<object[]> {
    const state = await this._state();
    const limit = Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
    const captures = conv === null ? Object.values(state.captures).flat() : state.captures[conv || "none"] ?? [];
    return [...captures]
      .sort((a, b) => b.sequence - a.sequence)
      .slice(0, limit)
      .map((capture) => capture.record);
  }

  async reset(): Promise<{ ok: true }> {
    return this._atomic(async () => {
      await this.ctx.storage.put("service-desk", emptyState());
      return { ok: true as const };
    });
  }

  async session(conv_id: string): Promise<Progress> {
    const state = await this._state();
    const session = state.sessions[conv_id || "none"];
    const updatedAt = session ? Date.parse(session.updated_at) : Number.NaN;
    if (!session || !Number.isFinite(updatedAt) || Date.now() - updatedAt >= SESSION_TTL_MS) {
      return emptyProgress();
    }
    return {
      ...emptyProgress(session.updated_at),
      ...session,
      product: session.product ? { ...session.product } : null,
      slots_offered: [...(session.slots_offered ?? [])],
      complaint: session.complaint ? { ...session.complaint } : null,
      booking: session.booking ? { ...session.booking } : null,
    };
  }

  async saveProgress(
    conv_id: string,
    progress: Progress,
    toolName?: string,
    result?: JsonObject,
    rawArgs?: unknown,
  ): Promise<Progress> {
    return this._atomic(async () => {
      const state = await this._state();
      const now = Date.now();
      for (const [conversation, session] of Object.entries(state.sessions)) {
        const updatedAt = Date.parse(session.updated_at);
        if (!Number.isFinite(updatedAt) || now - updatedAt >= SESSION_TTL_MS) {
          delete state.sessions[conversation];
        }
      }
      for (const [ticketId, link] of Object.entries(state.ticket_conversations)) {
        const updatedAt = Date.parse(link.updated_at);
        if (!Number.isFinite(updatedAt) || now - updatedAt >= SESSION_TTL_MS) {
          delete state.ticket_conversations[ticketId];
        }
      }

      const conversation = conv_id || "none";
      const current = state.sessions[conversation];
      const base = current && toolName && result
        ? {
            ...emptyProgress(current.updated_at),
            ...current,
            product: current.product ? { ...current.product } : null,
            slots_offered: [...(current.slots_offered ?? [])],
            complaint: current.complaint ? { ...current.complaint } : null,
            booking: current.booking ? { ...current.booking } : null,
          }
        : progress;
      const updated = toolName && result ? applyToolResult(base, toolName, result, rawArgs) : base;
      const saved: Progress = {
        ...updated,
        product: updated.product ? { ...updated.product } : null,
        slots_offered: [...updated.slots_offered],
        complaint: updated.complaint ? { ...updated.complaint } : null,
        booking: updated.booking ? { ...updated.booking } : null,
        updated_at: new Date(now).toISOString(),
      };
      state.sessions[conversation] = saved;
      await this.ctx.storage.put("service-desk", state);
      return saved;
    });
  }

  async slots(): Promise<InstallationSlot[]> {
    return this._atomic(async () => {
      const state = await this._state();
      const free = this._freeSlots(state);
      await this.ctx.storage.put("service-desk", state);
      return free.map((slot) => ({ ...slot }));
    });
  }

  async takeSlot(slot_id: string): Promise<{ ok: boolean }> {
    return this._atomic(async () => {
      const state = await this._state();
      const current = installationSlots();
      const free = this._freeSlots(state, current);
      if (!free.some((slot) => slot.slot_id === slot_id)) return { ok: false };
      state.slots[slot_id] -= 1;
      await this.ctx.storage.put("service-desk", state);
      return { ok: true };
    });
  }

  async createComplaint(input: CreateComplaintInput): Promise<CreateComplaintResult> {
    return this._atomic(async () => {
      const state = await this._state();
      const priority = input.problem_has_safety_issue;
      const existing = conversationTicket(state, input.conv_id, "complaint", input.product.type);
      if (existing) {
        rememberConversationTicket(state, existing.id, input.conv_id);
        await this.ctx.storage.put("service-desk", state);
        return { result: "created" as const, ticket: existing, priority: /^Priority/i.test(existing.status) };
      }

      const allTickets = [...TICKETS, ...state.tickets];
      const duplicate = allTickets.find((ticket) =>
        ticket.phone === input.phone && openComplaint(ticket) && ticket.product.type === input.product.type,
      );

      if (duplicate) {
        rememberConversationTicket(state, duplicate.id, input.conv_id);
        await this.ctx.storage.put("service-desk", state);
        return { result: "duplicate" as const, ticket: { ...duplicate }, priority };
      }

      const status = priority ? "Priority complaint registered" : "Complaint registered";
      const ticket: Ticket = {
        id: this._newTicketId(allTickets),
        type: "complaint",
        product: { ...input.product },
        status: input.pincode_unknown ? `${status}, location to be confirmed by phone` : status,
        visit_window: complaintWindow(new Date(), priority),
        overdue: false,
        phone: input.phone,
        area: input.area,
        pincode: input.pincode_unknown ? "" : input.pincode,
        ...(input.pincode_unknown ? { address_to_confirm: true } : {}),
      };
      state.tickets.push(ticket);
      rememberConversationTicket(state, ticket.id, input.conv_id);
      await this.ctx.storage.put("service-desk", state);
      return { result: "created" as const, ticket: { ...ticket }, priority };
    });
  }

  async openInstallation(phone: string, productType: string): Promise<Ticket | null> {
    const state = await this._state();
    const ticket = [...TICKETS, ...state.tickets].find((candidate) =>
      candidate.phone === phone && candidate.type === "installation" &&
      !/completed|closed/i.test(candidate.status) && candidate.product.type === productType,
    );
    return ticket
      ? { ...ticket, product: { ...ticket.product }, visit_window: { ...ticket.visit_window } }
      : null;
  }

  async bookInstallation(input: BookInstallationInput): Promise<BookInstallationResult> {
    const existing = await this._atomic(async () => {
      const state = await this._state();
      const ticket = conversationTicket(state, input.conv_id, "installation", input.product.type);
      if (!ticket) return null;
      rememberConversationTicket(state, ticket.id, input.conv_id);
      await this.ctx.storage.put("service-desk", state);
      return { ok: true as const, ticket, other_slots: [] };
    });
    if (existing) return existing;

    const duplicate = await this.openInstallation(input.phone, input.product.type);
    if (duplicate) {
      return { ok: false, duplicate: true, ticket: duplicate, other_slots: [] };
    }

    const taken = await this.takeSlot(input.slot_id);
    if (!taken.ok) {
      return this._atomic(async () => {
        const state = await this._state();
        const existingConcurrent = conversationTicket(state, input.conv_id, "installation", input.product.type);
        if (existingConcurrent) {
          rememberConversationTicket(state, existingConcurrent.id, input.conv_id);
          await this.ctx.storage.put("service-desk", state);
          return { ok: true as const, ticket: existingConcurrent, other_slots: [] };
        }
        const free = this._freeSlots(state);
        await this.ctx.storage.put("service-desk", state);
        return { ok: false, ticket: null, other_slots: free.map((slot) => ({ ...slot })) };
      });
    }

    return this._atomic(async () => {
      const state = await this._state();
      const current = installationSlots();
      const selected = current.find((slot) => slot.slot_id === input.slot_id);
      if (!selected) throw new Error("The reserved installation slot no longer exists");
      const ticket: Ticket = {
        id: this._newTicketId([...TICKETS, ...state.tickets]),
        type: "installation",
        product: { ...input.product },
        status: input.pincode_unknown
          ? "Installation booked, location to be confirmed by phone"
          : "Installation booked",
        visit_window: { start: selected.start, end: selected.end },
        overdue: false,
        phone: input.phone,
        area: input.area,
        pincode: input.pincode_unknown ? "" : input.pincode,
        ...(input.pincode_unknown ? { address_to_confirm: true } : {}),
      };
      state.tickets.push(ticket);
      rememberConversationTicket(state, ticket.id, input.conv_id);
      const otherSlots = current.filter((slot) => (state.slots[slot.slot_id] ?? 0) > 0);
      await this.ctx.storage.put("service-desk", state);
      return { ok: true, ticket: { ...ticket }, other_slots: otherSlots.map((slot) => ({ ...slot })) };
    });
  }

  async tickets(phone: string): Promise<Ticket[]> {
    const state = await this._state();
    return [...TICKETS, ...state.tickets]
      .filter((ticket) => ticket.phone === phone)
      .map((ticket) => ({ ...ticket, product: { ...ticket.product }, visit_window: { ...ticket.visit_window } }));
  }
}
