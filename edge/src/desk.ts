import { StatefulActor } from "@telnyx/edge-runtime";
import { TICKETS, type ProductRef, type Ticket } from "./seed";
import { complaintWindow, installationSlots, type InstallationSlot } from "./tools/schedule";

export interface LookupSession {
  product_type: string;
  product_spoken: string;
  warranty: "active" | "expired" | "unknown";
  safety_issue: boolean;
}

export interface SessionState {
  last_lookup?: LookupSession;
  charges_accepted: boolean;
}

interface CaptureEntry {
  sequence: number;
  record: object;
}

interface StoredState {
  tickets: Ticket[];
  slots: Record<string, number>;
  sessions: Record<string, SessionState>;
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
  product: ProductRef;
}

export interface BookInstallationResult {
  ok: boolean;
  ticket: Ticket | null;
  other_slots: InstallationSlot[];
}

function emptyState(): StoredState {
  return { tickets: [], slots: {}, sessions: {}, captures: {}, capture_sequence: 0 };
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

  async session(conv_id: string): Promise<SessionState> {
    const state = await this._state();
    const session = state.sessions[conv_id] ?? { charges_accepted: false };
    return {
      charges_accepted: session.charges_accepted,
      ...(session.last_lookup ? { last_lookup: { ...session.last_lookup } } : {}),
    };
  }

  async saveLookup(conv_id: string, lookup: LookupSession): Promise<SessionState> {
    return this._atomic(async () => {
      const state = await this._state();
      const current = state.sessions[conv_id] ?? { charges_accepted: false };
      state.sessions[conv_id] = { ...current, last_lookup: { ...lookup } };
      await this.ctx.storage.put("service-desk", state);
      return {
        charges_accepted: state.sessions[conv_id].charges_accepted,
        last_lookup: { ...lookup },
      };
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
      const session = state.sessions[input.conv_id] ?? { charges_accepted: false };
      state.sessions[input.conv_id] = { ...session, charges_accepted: input.charges_accepted };
      const priority = input.problem_has_safety_issue ||
        (session.last_lookup?.product_type === input.product.type && session.last_lookup.safety_issue === true);
      const allTickets = [...TICKETS, ...state.tickets];
      const duplicate = allTickets.find((ticket) =>
        ticket.phone === input.phone && openComplaint(ticket) && ticket.product.type === input.product.type,
      );

      if (duplicate) {
        await this.ctx.storage.put("service-desk", state);
        return { result: "duplicate" as const, ticket: { ...duplicate }, priority };
      }

      const ticket: Ticket = {
        id: this._newTicketId(allTickets),
        type: "complaint",
        product: { ...input.product },
        status: priority ? "Priority complaint registered" : "Complaint registered",
        visit_window: complaintWindow(new Date(), priority),
        overdue: false,
        phone: input.phone,
      };
      state.tickets.push(ticket);
      await this.ctx.storage.put("service-desk", state);
      return { result: "created" as const, ticket: { ...ticket }, priority };
    });
  }

  async bookInstallation(input: BookInstallationInput): Promise<BookInstallationResult> {
    const taken = await this.takeSlot(input.slot_id);
    if (!taken.ok) {
      return this._atomic(async () => {
        const state = await this._state();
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
        status: "Installation booked",
        visit_window: { start: selected.start, end: selected.end },
        overdue: false,
        phone: input.phone,
      };
      state.tickets.push(ticket);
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
