import test from "node:test";
import assert from "node:assert/strict";
import { capture } from "../src/capture";
import { ServiceDesk } from "../src/desk";
import worker from "../src/index";
import { handleMcp } from "../src/mcp";
import { bookInstallation } from "../src/tools/booking";
import { createComplaint } from "../src/tools/complaint";

type Payload = Record<string, any>;

function fakeEnvironment(): { env: Env; actor: ServiceDesk; kv: Map<string, string>; storage: Map<string, unknown> } {
  const actorStorage = new Map<string, unknown>();
  const actor = new ServiceDesk({
    storage: {
      get: async <T>(key: string): Promise<T | undefined> => actorStorage.get(key) as T | undefined,
      put: async (key: string, value: unknown): Promise<void> => { actorStorage.set(key, value); },
    },
  } as never, {} as never);
  const kv = new Map<string, string>();
  const env = {
    DESK: { idFromName: (_name: string) => actor },
    KV: {
      get: async (key: string) => kv.get(key) ?? null,
      put: async (key: string, value: string) => { kv.set(key, value); },
      delete: async (key: string) => { kv.delete(key); },
    },
  } as unknown as Env;
  return { env, actor, kv, storage: actorStorage };
}

type ActionName = "create_complaint" | "book_installation" | "request_human";

async function callTool(
  env: Env,
  name: string,
  args: Payload = {},
  caller = "+919800000001",
  conv = "test-conversation",
): Promise<Payload> {
  const request = new Request("http://localhost/mcp", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args, _meta: { caller, conv, node: "test-node" } },
    }),
  });
  const response = await handleMcp(request, env);
  const envelope = await response.json() as Payload;
  assert.equal(envelope.jsonrpc, "2.0");
  assert.equal("error" in envelope, false);
  assert.equal(envelope.result.isError, undefined);
  assert.equal(envelope.result.content.length, 1);
  assert.equal(envelope.result.content[0].type, "text");
  return JSON.parse(envelope.result.content[0].text) as Payload;
}

async function actionResponse(
  env: Env,
  name: ActionName,
  args: Payload = {},
  caller = "+919800000001",
  conv: string | null = "test-conversation",
): Promise<Response> {
  return worker.fetch(new Request(`http://localhost/actions/${name}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      ...args,
      caller,
      ...(conv === null ? {} : { conv }),
      node: name === "create_complaint" ? "N4e" : name === "book_installation" ? "N5b" : "N7",
    }),
  }), env);
}

async function callAction(
  env: Env,
  name: ActionName,
  args: Payload = {},
  caller = "+919800000001",
  conv: string | null = "test-conversation",
): Promise<Payload> {
  const response = await actionResponse(env, name, args, caller, conv);
  assert.equal(response.status, 200);
  return await response.json() as Payload;
}

test("known caller profile includes active and expired products", async () => {
  const { env } = fakeEnvironment();
  const result = await callTool(env, "get_caller_profile");
  assert.equal(result.result, "known");
  assert.equal(result.first_name, "Priya");
  assert.equal(result.products_on_file.length, 2);
  assert.deepEqual(result.products_on_file.map((product: Payload) => product.name_spoken), [
    "Insight-G ceiling fan",
    "Pebble Shine fifteen litre water heater",
  ]);
  assert.equal(result.products_on_file_spoken, "Insight-G ceiling fan and Pebble Shine fifteen litre water heater");
  assert.deepEqual(result.products_on_file.map((product: Payload) => product.warranty), ["active", "expired"]);
  assert.equal(result.visit_pincode, "560034");
  assert.equal(result.next, "Greet Priya by first name. If the caller has already said what they need, acknowledge it briefly and carry on with that; otherwise ask how you can help today. If a technician visit is needed, do not assume the address on file: ask whether to visit there or somewhere else.");
});

test("customer products and seeded tickets use spoken digit model names", async () => {
  const { env } = fakeEnvironment();
  const meera = await callTool(env, "get_caller_profile", {}, "+919800000004");
  assert.equal(meera.products_on_file_spoken, "Prime twelve fifty inverter");
  const meeraTickets = await callTool(env, "get_ticket_status", {}, "+919800000004");
  assert.equal(meeraTickets.tickets[0].product_spoken, "Prime twelve fifty inverter");

  const rahul = await callTool(env, "get_caller_profile", {}, "+919800000003");
  assert.equal(rahul.first_name, "Rahul");
  assert.equal(rahul.products_on_file_spoken, "V E I four hundred Plus stabiliser");
  const rahulTickets = await callTool(env, "get_ticket_status", {}, "+919800000003");
  assert.equal(rahulTickets.tickets[0].product_spoken, "V E I four hundred Plus stabiliser");
});

test("unregistered phone is a new caller", async () => {
  const { env } = fakeEnvironment();
  const result = await callTool(env, "get_caller_profile", {}, "+919800000002");
  assert.equal(result.result, "new");
  assert.deepEqual(result.products_on_file, []);
});

test("serviceable and unserviceable pincodes return their exact routes", async () => {
  const { env } = fakeEnvironment();
  const serviceable = await callTool(env, "check_pincode", { pincode: "560034", first_name: "Asha" });
  assert.equal(serviceable.pincode_serviceable, "true");
  assert.equal(serviceable.area_spoken, "Koramangala, Bengaluru");
  assert.equal(serviceable.pincode_spoken, "five six zero zero three four");
  const unserviceable = await callTool(env, "check_pincode", { pincode: "799001", first_name: "Asha" });
  assert.equal(unserviceable.pincode_serviceable, "false");
  assert.equal(unserviceable.area_spoken, "");
});

test("a current geyser is in warranty while Priya's water heater is expired", async () => {
  const { env } = fakeEnvironment();
  const currentMonth = new Date().toISOString().slice(0, 7);
  const active = await callTool(env, "lookup_product", {
    product: "geyser",
    problem: "It is not heating",
    purchase_month: currentMonth,
  }, "+919800000002");
  assert.equal(active.product_route, "active");
  assert.equal(active.visit_charge_spoken, "four hundred and fifty rupees");

  const expired = await callTool(env, "lookup_product", { product: "geyser", problem: "It is not heating" });
  assert.equal(expired.product_route, "expired");
  assert.equal(expired.warranty_spoken, "warranty has expired");
});

test("catalogue models use their specific warranty months", async () => {
  const { env } = fakeEnvironment();
  const expired = await callTool(env, "lookup_product", {
    product: "Enviro 32",
    problem: "It is not spinning",
    purchase_month: "2022-01",
  }, "+919800000002");
  assert.equal(expired.product_route, "expired");

  const active = await callTool(env, "lookup_product", {
    product: "Insight-G",
    problem: "It is not spinning",
    purchase_month: "2023-06",
  }, "+919800000002");
  assert.equal(active.product_route, "active");
});

test("lookup results speak digit models instead of returning their raw names", async () => {
  const { env } = fakeEnvironment();
  const currentMonth = new Date().toISOString().slice(0, 7);
  const result = await callTool(env, "lookup_product", {
    product: "inverter",
    model: "Prime 1250",
    problem: "The display is blank",
    purchase_month: currentMonth,
  }, "+919800000002");
  assert.equal(result.product_spoken, "Prime twelve fifty inverter");

  const fan = await callTool(env, "lookup_product", {
    product: "Enviro 32",
    problem: "It is not spinning",
    purchase_month: currentMonth,
  }, "+919800000002");
  assert.equal(fan.product_spoken, "Enviro thirty-two fan");
});

test("a sparking fan routes to safety_active", async () => {
  const { env } = fakeEnvironment();
  const result = await callTool(env, "lookup_product", { product: "fan", problem: "It is sparking" });
  assert.equal(result.product_route, "safety_active");
  assert.equal(result.safety_issue, "true");
});

test("an open complaint for the same caller and product is a duplicate", async () => {
  const { env } = fakeEnvironment();
  await callTool(env, "lookup_product", {
    product: "stabilizer",
    problem: "The output voltage is unstable",
  }, "+919800000003");
  const args = {
    product: "stabilizer",
    problem: "The output voltage is unstable",
    charges_accepted: true,
    caller_confirmed: true,
    summary: "The stabiliser output voltage is unstable; send a technician to the address on file.",
  };
  const result = await callAction(env, "create_complaint", args, "+919800000003");
  assert.equal(result.complaint_result, "duplicate");
  assert.equal(result.ticket_id, "VG-482915");
  assert.equal(result.ticket_spoken, "V G, four eight two, nine one five");
  assert.equal(result.next_step, "wrap_up");

  const repeated = await callAction(env, "create_complaint", args, "+919800000003");
  assert.equal(repeated.complaint_result, "created");
  assert.equal(repeated.ticket_id, result.ticket_id);
});

test("complaint SMS guidance applies only to newly created complaints", async () => {
  const { env } = fakeEnvironment();
  const args = {
    product: "geyser",
    problem: "It is not heating",
    area: "Koramangala",
    pincode: "560034",
    charges_accepted: true,
    caller_confirmed: true,
    summary: "The geyser is not heating; send a technician to Koramangala.",
  };
  const created = await createComplaint(args, {
    env,
    meta: { caller: "+919800000002", conv: "complaint-created", node: "N4e" },
  });
  assert.equal(created.complaint_result, "created");
  assert.match(String(created.next), /SMS/);
  assert.match(String(created.next), /calling from/);

  const duplicate = await createComplaint({
    ...args,
    product: "stabilizer",
    problem: "The output voltage is unstable",
  }, {
    env,
    meta: { caller: "+919800000003", conv: "complaint-duplicate", node: "N4e" },
  });
  assert.equal(duplicate.complaint_result, "duplicate");
  assert.doesNotMatch(String(duplicate.next), /SMS/);
});

test("takeSlot is atomic and the second take of the same slot fails", async () => {
  const { actor } = fakeEnvironment();
  const slots = await actor.slots();
  assert.equal(slots.length, 6);
  const attempts = await Promise.all([actor.takeSlot(slots[0].slot_id), actor.takeSlot(slots[0].slot_id)]);
  assert.deepEqual(attempts, [{ ok: true }, { ok: false }]);
  assert.deepEqual(await actor.takeSlot(slots[0].slot_id), { ok: false });
  assert.equal((await actor.slots()).some((slot) => slot.slot_id === slots[0].slot_id), false);
});

test("each tool execution reads and writes conversation progress exactly once", async () => {
  const { env, actor } = fakeEnvironment();
  const read = actor.session.bind(actor);
  const write = actor.saveProgress.bind(actor);
  let reads = 0;
  let writes = 0;
  actor.session = async (conv) => {
    reads += 1;
    return read(conv);
  };
  actor.saveProgress = async (conv, progress, toolName, result) => {
    writes += 1;
    return write(conv, progress, toolName, result);
  };

  const result = await callTool(env, "get_caller_profile");
  assert.equal(result.next_step, "ask_need");
  assert.equal(reads, 1);
  assert.equal(writes, 1);
  assert.equal((await actor.session("test-conversation")).caller, "known");
});

test("conversation sessions expire after two hours and stale sessions are purged on write", async () => {
  const { actor, storage } = fakeEnvironment();
  const initial = await actor.session("old");
  await actor.saveProgress("old", { ...initial, caller: "known", first_name: "Priya" });
  const stored = storage.get("service-desk") as { sessions: Record<string, { updated_at: string }> };
  stored.sessions.old.updated_at = new Date(Date.now() - 2 * 60 * 60 * 1000 - 1).toISOString();

  const expired = await actor.session("old");
  assert.equal(expired.caller, "unknown");
  assert.equal(expired.first_name, "");

  await actor.saveProgress("fresh", { ...expired, caller: "new", first_name: "Asha" });
  assert.equal(stored.sessions.old, undefined);
  assert.equal((await actor.session("fresh")).first_name, "Asha");
});

test("a session read failure does not replace existing progress with an empty session", async () => {
  const { env, actor } = fakeEnvironment();
  const initial = await actor.session("test-conversation");
  await actor.saveProgress("test-conversation", { ...initial, caller: "known", first_name: "Priya" });
  const read = actor.session.bind(actor);
  const write = actor.saveProgress.bind(actor);
  let failRead = true;
  let writes = 0;
  actor.session = async (conv) => {
    if (failRead) {
      failRead = false;
      throw new Error("temporary storage read failure");
    }
    return read(conv);
  };
  actor.saveProgress = async (conv, progress, toolName, result) => {
    writes += 1;
    return write(conv, progress, toolName, result);
  };

  const response = await worker.fetch(new Request("http://localhost/mcp", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name: "get_caller_profile",
        arguments: {},
        _meta: { caller: "+919800000001", conv: "test-conversation", node: "N2" },
      },
    }),
  }), env);
  assert.equal(response.status, 500);
  assert.equal(writes, 0);
  assert.equal((await actor.session("test-conversation")).first_name, "Priya");
});

test("another caller's ticket and a nonexistent ticket are indistinguishable", async () => {
  const { env } = fakeEnvironment();
  const other = await callTool(env, "get_ticket_status", { ticket_number: "VG-482915" }, "+919800000002");
  const missing = await callTool(env, "get_ticket_status", { ticket_number: "VG-999999" }, "+919800000002");
  assert.equal(other.ticket_result, "none");
  assert.deepEqual(other.tickets, []);
  assert.equal(other.next, missing.next);
});

test("the seeded overdue ticket is returned with its overdue flag", async () => {
  const { env } = fakeEnvironment();
  const result = await callTool(env, "get_ticket_status", {}, "+919800000003");
  assert.equal(result.ticket_result, "found");
  assert.equal(result.ticket_overdue, "true");
  assert.equal(result.tickets[0].ticket_spoken, "V G, four eight two, nine one five");
  assert.match(result.tickets[0].status_spoken, /overdue/);
});

test("MCP lists only the five read tools and rejects scoped actions", async () => {
  const { env } = fakeEnvironment();
  const response = await handleMcp(new Request("http://localhost/mcp", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
  }), env);
  const envelope = await response.json() as Payload;
  assert.deepEqual(envelope.result.tools.map((tool: Payload) => tool.name), [
    "get_caller_profile",
    "check_pincode",
    "lookup_product",
    "get_slots",
    "get_ticket_status",
  ]);

  for (const name of ["create_complaint", "book_installation", "request_human"] as const) {
    const result = await callTool(env, name);
    assert.equal(result.result, "error");
    assert.match(result.next, /not available in this step/);
    assert.equal(typeof result.next_step, "string");
  }
});

test("create_complaint blocks before a product lookup, then creates and repeats idempotently", async () => {
  const { env, actor } = fakeEnvironment();
  const caller = "+919800000002";
  const args = {
    product: "geyser",
    problem: "It is not heating",
    area: "Koramangala",
    pincode: "560034",
    charges_accepted: true,
    caller_confirmed: true,
    summary: "The geyser is not heating; send a technician to Koramangala.",
  };

  const blocked = await callAction(env, "create_complaint", args, caller);
  assert.equal(blocked.complaint_result, "blocked");
  assert.equal(blocked.reason, "product_lookup_required");
  assert.equal(blocked.next_step, "identify_product");
  assert.match(blocked.next, /Look up the product/);

  const lookup = await callTool(env, "lookup_product", {
    product: "geyser",
    problem: "It is not heating",
    purchase_month: new Date().toISOString().slice(0, 7),
  }, caller);
  assert.equal(lookup.next_step, "confirm_and_register");

  const created = await callAction(env, "create_complaint", args, caller);
  assert.equal(created.complaint_result, "created");
  assert.equal(created.next_step, "wrap_up");
  assert.ok(created.ticket_id);
  assert.ok(created.ticket_spoken);
  assert.ok(created.visit_spoken);
  assert.match(created.next, /Confirm that the complaint is registered/);

  const repeated = await callAction(env, "create_complaint", args, caller);
  assert.equal(repeated.complaint_result, "created");
  assert.equal(repeated.ticket_id, created.ticket_id);

  const progress = await actor.session("test-conversation");
  assert.equal(progress.product?.product_spoken, lookup.product_spoken);
  assert.equal(progress.complaint?.ticket_id, created.ticket_id);
  assert.equal(progress.pincode_ok, false);
});

test("an unfilled action conversation id resolves from the caller's latest MCP conversation", async () => {
  const { env, actor } = fakeEnvironment();
  const caller = "+919800000002";
  await callTool(env, "lookup_product", {
    product: "geyser",
    problem: "It is not heating",
    purchase_month: new Date().toISOString().slice(0, 7),
  }, caller, "p9-conversation");

  const result = await callAction(env, "create_complaint", {
    product: "geyser",
    problem: "It is not heating",
    area: "Koramangala",
    pincode: "560034",
    charges_accepted: true,
    caller_confirmed: true,
    summary: "The geyser is not heating; send a technician to Koramangala.",
  }, caller, "{{telnyx_conversation_id}}");
  assert.notEqual(result.reason, "product_lookup_required");
  assert.equal(result.complaint_result, "created");
  assert.equal(await actor.latestConversationForCaller(caller), "p9-conversation");

  await new Promise<void>((resolve) => setImmediate(resolve));
  const records = await actor.getCaptures("p9-conversation", 10) as Payload[];
  const actionCapture = records.find((record) => record.kind === "action");
  assert.ok(actionCapture);
  assert.equal(actionCapture.conv, "p9-conversation");
  assert.equal(actionCapture.conv_resolved_from, "caller");
});

test("an unfilled action conversation id without prior MCP activity still requires a product lookup", async () => {
  const { env, storage } = fakeEnvironment();
  const result = await callAction(env, "create_complaint", {}, "+919800000002", "{{telnyx_conversation_id}}");
  assert.equal(result.complaint_result, "blocked");
  assert.equal(result.reason, "product_lookup_required");

  const stored = storage.get("service-desk") as { sessions: Record<string, unknown> };
  assert.equal(stored.sessions["{{telnyx_conversation_id}}"], undefined);
  assert.ok(stored.sessions.none);
});

test("create_complaint charge guard passes only after charge acceptance", async () => {
  const { env } = fakeEnvironment();
  const caller = "+919800000002";
  await callTool(env, "lookup_product", {
    product: "geyser",
    problem: "It is not heating",
    purchase_month: "2020-01",
  }, caller);
  const args = {
    product: "geyser",
    problem: "It is not heating",
    charges_accepted: false,
    caller_confirmed: true,
    summary: "The expired-warranty geyser is not heating; send a technician to the supplied area.",
  };

  const blocked = await callAction(env, "create_complaint", args, caller);
  assert.equal(blocked.complaint_result, "blocked");
  assert.equal(blocked.reason, "charges_not_accepted");
  assert.equal(blocked.next_step, "explain_charges");
  assert.match(blocked.next, /Explain the visit charge/);

  const created = await callAction(env, "create_complaint", { ...args, charges_accepted: true }, caller);
  assert.equal(created.complaint_result, "created");
});

test("create_complaint requires both a clear confirmation and a non-empty summary", async () => {
  const { env } = fakeEnvironment();
  const caller = "+919800000002";
  await callTool(env, "lookup_product", {
    product: "geyser",
    problem: "It is not heating",
    purchase_month: new Date().toISOString().slice(0, 7),
  }, caller);
  const args = {
    product: "geyser",
    problem: "It is not heating",
    charges_accepted: true,
    caller_confirmed: false,
    summary: "",
  };

  const unconfirmed = await callAction(env, "create_complaint", args, caller);
  assert.equal(unconfirmed.complaint_result, "blocked");
  assert.equal(unconfirmed.reason, "caller_confirmation_required");
  assert.equal(unconfirmed.next_step, "confirm_and_register");

  const blank = await callAction(env, "create_complaint", {
    ...args,
    caller_confirmed: true,
    summary: "   ",
  }, caller);
  assert.equal(blank.complaint_result, "blocked");
  assert.equal(blank.reason, "caller_confirmation_required");

  const created = await callAction(env, "create_complaint", {
    ...args,
    caller_confirmed: true,
    summary: "The geyser is not heating; send a technician to the supplied area.",
  }, caller);
  assert.equal(created.complaint_result, "created");
});

test("get_slots requires a confirmed visit place before reading slots", async () => {
  const { env, actor } = fakeEnvironment();
  const readSlots = actor.slots.bind(actor);
  let slotReads = 0;
  actor.slots = async () => {
    slotReads += 1;
    return readSlots();
  };
  const expectedNext = "Before offering slots, ask the caller where the technician should visit: the address on file, if there is one, or somewhere else. If somewhere else, ask for the six-digit pincode and a nearby landmark, read the pincode back digit by digit and call check_pincode. Then call get_slots again.";

  for (const args of [{}, { visit_place_confirmed: false }]) {
    const result = await callTool(env, "get_slots", args);
    assert.equal(result.booking_result, "place_not_confirmed");
    assert.deepEqual(result.slots, []);
    assert.equal(result.next, expectedNext);
    assert.equal(result.next_step, "confirm_place");
  }
  const missingProduct = await callTool(env, "get_slots", { visit_place_confirmed: true });
  assert.equal(missingProduct.booking_result, "error");
  assert.equal(missingProduct.next, "Ask which product needs installing, then retry get_slots.");
  assert.equal(missingProduct.next_step, "installation_details");
  assert.equal(slotReads, 0);

  const confirmed = await callTool(env, "get_slots", { product: "geyser", visit_place_confirmed: true });
  assert.equal(confirmed.slots.length, 3);
  assert.equal(confirmed.next_step, "confirm_and_book");
  assert.equal(slotReads, 1);
});

test("get_slots and book_installation return an open installation duplicate without taking a slot", async () => {
  const { env, actor } = fakeEnvironment();
  const caller = "+919800000004";
  const readSlots = actor.slots.bind(actor);
  const takeSlot = actor.takeSlot.bind(actor);
  let slotReads = 0;
  let slotTakes = 0;
  actor.slots = async () => {
    slotReads += 1;
    return readSlots();
  };
  actor.takeSlot = async (slotId) => {
    slotTakes += 1;
    return takeSlot(slotId);
  };

  const duplicate = await callTool(env, "get_slots", {
    product: "Prime 1250 inverter",
    visit_place_confirmed: true,
  }, caller);
  assert.equal(duplicate.booking_result, "duplicate");
  assert.equal(duplicate.ticket_id, "VG-731604");
  assert.equal(duplicate.status_spoken, "Installation scheduled");
  assert.ok(duplicate.ticket_spoken);
  assert.ok(duplicate.visit_spoken);
  assert.deepEqual(duplicate.slots, []);
  assert.equal(duplicate.next_step, "wrap_up");
  assert.equal(duplicate.next, "Tell the caller an installation is already booked for this product on this number, give its ticket number, status and visit window using the spoken forms, and do not book another. Then ask if they need anything else.");
  assert.equal(slotReads, 0);

  const offered = await callTool(env, "get_slots", { product: "fan", visit_place_confirmed: true }, caller);
  const bookedDuplicate = await callAction(env, "book_installation", {
    slot_id: offered.slots[0].slot_id,
    product: "Prime 1250 inverter",
    area: "Anna Nagar, Chennai",
    pincode: "600040",
    caller_confirmed: true,
    summary: "Install the Prime 1250 inverter in the selected slot at Anna Nagar.",
  }, caller);
  assert.equal(bookedDuplicate.booking_result, "duplicate");
  assert.equal(bookedDuplicate.ticket_id, "VG-731604");
  assert.equal(bookedDuplicate.status_spoken, "Installation scheduled");
  assert.equal(bookedDuplicate.next_step, "wrap_up");
  assert.deepEqual(bookedDuplicate.other_slots, []);
  assert.equal(slotTakes, 0);
});

test("an installation can be booked with only an open complaint, then status lists both ticket types", async () => {
  const { env } = fakeEnvironment();
  const caller = "+919800000003";
  const slots = await callTool(env, "get_slots", { product: "stabiliser", visit_place_confirmed: true }, caller);
  const booked = await callAction(env, "book_installation", {
    slot_id: slots.slots[0].slot_id,
    product: "stabiliser",
    area: "Panampilly Nagar, Kochi",
    pincode: "682017",
    caller_confirmed: true,
    summary: "Install the stabiliser in the selected slot at Panampilly Nagar.",
  }, caller);
  assert.equal(booked.booking_result, "booked");

  const status = await callTool(env, "get_ticket_status", {}, caller);
  assert.equal(status.ticket_result, "several");
  assert.equal(status.ticket_count, 2);
  assert.equal(status.tickets.length, 2);
  assert.deepEqual(status.tickets.map((ticket: Payload) => ticket.type_spoken), ["complaint", "installation"]);
  assert.deepEqual(status.tickets.map((ticket: Payload) => ticket.product_spoken), [
    "V E I four hundred Plus stabiliser",
    "V E I four hundred Plus stabiliser",
  ]);
  assert.equal(status.ticket_overdue, "false");
  assert.equal(status.next, "Tell the caller how many tickets are on this number and list each one briefly: whether it is an installation or a complaint, and the product. Then ask which one they want the status of, and call get_ticket_status with that ticket number.");

  const overdue = await callTool(env, "get_ticket_status", { ticket_number: "VG-482915" }, caller);
  assert.equal(overdue.ticket_result, "found");
  assert.equal(overdue.tickets.length, 1);
  assert.equal(overdue.tickets[0].type_spoken, "complaint");
  assert.equal(overdue.ticket_overdue, "true");
  assert.match(overdue.next, /Apologise that the ticket is overdue/);
  assert.equal(overdue.next_step, "log_and_close");
});

test("a complaint can be created for a product with only an open installation", async () => {
  const { env } = fakeEnvironment();
  const caller = "+919800000004";
  await callTool(env, "lookup_product", {
    product: "Prime 1250 inverter",
    problem: "The display is blank",
  }, caller);
  const complaint = await callAction(env, "create_complaint", {
    product: "Prime 1250 inverter",
    problem: "The display is blank",
    area: "Anna Nagar, Chennai",
    pincode: "600040",
    charges_accepted: true,
    caller_confirmed: true,
    summary: "The Prime 1250 inverter display is blank; send a technician to Anna Nagar.",
  }, caller);
  assert.equal(complaint.complaint_result, "created");
  assert.notEqual(complaint.ticket_id, "VG-731604");
});

test("action guards run before schema validation and valid actions repeat idempotently", async () => {
  const { env } = fakeEnvironment();
  const caller = "+919800000002";

  const noProduct = await callAction(env, "create_complaint", {}, caller);
  assert.equal(noProduct.complaint_result, "blocked");
  assert.equal(noProduct.reason, "product_lookup_required");

  await callTool(env, "lookup_product", {
    product: "geyser",
    problem: "It is not heating",
    purchase_month: "2020-01",
  }, caller);
  const core = { product: "geyser", problem: "It is not heating" };

  const missingCharge = await callAction(env, "create_complaint", core, caller);
  assert.equal(missingCharge.complaint_result, "blocked");
  assert.equal(missingCharge.reason, "charges_not_accepted");
  assert.equal(missingCharge.next_step, "explain_charges");

  const missingConfirmation = await callAction(env, "create_complaint", {
    ...core,
    charges_accepted: true,
  }, caller);
  assert.equal(missingConfirmation.complaint_result, "blocked");
  assert.equal(missingConfirmation.reason, "caller_confirmation_required");

  const wrongTypes = await callAction(env, "create_complaint", {
    ...core,
    charges_accepted: true,
    caller_confirmed: "yes",
    summary: null,
  }, caller);
  assert.equal(wrongTypes.complaint_result, "blocked");
  assert.equal(wrongTypes.reason, "caller_confirmation_required");

  const created = await callAction(env, "create_complaint", {
    ...core,
    charges_accepted: true,
    caller_confirmed: true,
    summary: "The geyser is not heating; send a technician to the supplied area.",
  }, caller);
  assert.equal(created.complaint_result, "created");

  const complaintRepeat = await callAction(env, "create_complaint", {
    ...core,
    charges_accepted: true,
    caller_confirmed: true,
    summary: "The geyser is not heating; send a technician to the supplied area.",
  }, caller);
  assert.equal(complaintRepeat.complaint_result, "created");
  assert.equal(complaintRepeat.ticket_id, created.ticket_id);

  const unoffered = await callAction(env, "book_installation", {}, caller);
  assert.equal(unoffered.booking_result, "blocked");
  assert.equal(unoffered.reason, "slot_not_offered");

  const slotResult = await callTool(env, "get_slots", { product: "geyser", visit_place_confirmed: true }, caller);
  await callTool(env, "check_pincode", { pincode: "560034" }, caller);
  const bookingCore = { slot_id: slotResult.slots[0].slot_id as string, product: "geyser" };
  const missingBookingConfirmation = await callAction(env, "book_installation", bookingCore, caller);
  assert.equal(missingBookingConfirmation.booking_result, "blocked");
  assert.equal(missingBookingConfirmation.reason, "caller_confirmation_required");

  const bookingArgs = {
    ...bookingCore,
    caller_confirmed: true,
    area: "Koramangala",
    pincode: "560034",
    summary: "Install the geyser in the selected slot at the supplied area.",
  };
  const booked = await callAction(env, "book_installation", bookingArgs, caller);
  assert.equal(booked.booking_result, "booked");

  const bookingRepeat = await callAction(env, "book_installation", bookingArgs, caller);
  assert.equal(bookingRepeat.booking_result, "booked");
  assert.equal(bookingRepeat.ticket_id, booked.ticket_id);
});

test("concurrent complaint and booking retries return one conversation ticket of each type", async () => {
  const { env, actor } = fakeEnvironment();
  const caller = "+919800000002";
  await callTool(env, "lookup_product", {
    product: "geyser",
    problem: "It is not heating",
    purchase_month: new Date().toISOString().slice(0, 7),
  }, caller);
  const complaintArgs = {
    product: "geyser",
    problem: "It is not heating",
    charges_accepted: true,
    caller_confirmed: true,
    summary: "The geyser is not heating; send a technician to the supplied area.",
  };

  const complaints = await Promise.all([
    callAction(env, "create_complaint", complaintArgs, caller),
    callAction(env, "create_complaint", complaintArgs, caller),
  ]);
  assert.deepEqual(complaints.map((result) => result.complaint_result), ["created", "created"]);
  assert.equal(complaints[0].ticket_id, complaints[1].ticket_id);
  assert.equal((await actor.session("test-conversation")).complaint?.ticket_id, complaints[0].ticket_id);

  const slotResult = await callTool(env, "get_slots", { product: "geyser", visit_place_confirmed: true }, caller);
  await callTool(env, "check_pincode", { pincode: "560034" }, caller);
  const bookingArgs = {
    slot_id: slotResult.slots[0].slot_id as string,
    product: "geyser",
    caller_confirmed: true,
    area: "Koramangala",
    pincode: "560034",
    summary: "Install the geyser in the selected slot at the supplied area.",
  };
  const bookings = await Promise.all([
    callAction(env, "book_installation", bookingArgs, caller),
    callAction(env, "book_installation", bookingArgs, caller),
  ]);
  assert.deepEqual(bookings.map((result) => result.booking_result), ["booked", "booked"]);
  assert.equal(bookings[0].ticket_id, bookings[1].ticket_id);

  const tickets = await actor.tickets(caller);
  assert.equal(tickets.filter((ticket) => ticket.type === "complaint").length, 1);
  assert.equal(tickets.filter((ticket) => ticket.type === "installation").length, 1);
  assert.equal((await actor.session("test-conversation")).booking?.ticket_id, bookings[0].ticket_id);
});

test("one conversation creates complaints per product and retries the matching product", async () => {
  const { env, actor } = fakeEnvironment();
  const caller = "+919800000002";
  const purchaseMonth = new Date().toISOString().slice(0, 7);
  const create = async (product: string, problem: string) => {
    await callTool(env, "lookup_product", { product, problem, purchase_month: purchaseMonth }, caller);
    return callAction(env, "create_complaint", {
      product,
      problem,
      area: "M G Road",
      pincode: "560001",
      charges_accepted: true,
      caller_confirmed: true,
      summary: `The ${product} has this problem: ${problem}; send a technician to M G Road.`,
    }, caller);
  };

  const geyser = await create("geyser", "It is not heating");
  const fan = await create("fan", "It is humming");
  const geyserRetry = await create("geyser", "It is not heating");

  assert.notEqual(geyser.ticket_id, fan.ticket_id);
  assert.equal(geyserRetry.complaint_result, "created");
  assert.equal(geyserRetry.ticket_id, geyser.ticket_id);
  const complaints = (await actor.tickets(caller)).filter((ticket) => ticket.type === "complaint");
  assert.equal(complaints.length, 2);
  assert.deepEqual(new Set(complaints.map((ticket) => ticket.product.type)), new Set(["water heater", "fan"]));
});

test("two installation products create two tickets and a same-product retry creates none", async () => {
  const { env, actor } = fakeEnvironment();
  const caller = "+919800000002";
  const book = async (product: string, slotId: string) => callAction(env, "book_installation", {
    slot_id: slotId,
    product,
    area: "M G Road",
    pincode: "560001",
    caller_confirmed: true,
    summary: `Install the ${product} in the selected slot at M G Road.`,
  }, caller);

  const fanSlots = await callTool(env, "get_slots", { product: "fan", visit_place_confirmed: true }, caller);
  const checked = await callTool(env, "check_pincode", { pincode: "560001" }, caller);
  assert.equal(checked.next_step, "offer_slots");
  const fanSlot = fanSlots.slots[0].slot_id as string;
  const fan = await book("fan", fanSlot);
  const fanRetry = await book("fan", fanSlot);

  const geyserSlots = await callTool(env, "get_slots", { product: "geyser", visit_place_confirmed: true }, caller);
  const geyser = await book("geyser", geyserSlots.slots[0].slot_id);

  assert.equal(fan.booking_result, "booked");
  assert.equal(fanRetry.booking_result, "booked");
  assert.equal(fanRetry.ticket_id, fan.ticket_id);
  assert.equal(geyser.booking_result, "booked");
  assert.notEqual(geyser.ticket_id, fan.ticket_id);
  const installations = (await actor.tickets(caller)).filter((ticket) => ticket.type === "installation");
  assert.equal(installations.length, 2);
  assert.deepEqual(new Set(installations.map((ticket) => ticket.product.type)), new Set(["fan", "water heater"]));
});

test("action retries recover their tickets after an interrupted progress write", async () => {
  const { env, actor } = fakeEnvironment();
  const caller = "+919800000002";
  const write = actor.saveProgress.bind(actor);
  let failNextWrite = false;
  actor.saveProgress = async (conv, progress, toolName, result, rawArgs) => {
    if (failNextWrite) {
      failNextWrite = false;
      throw new Error("interrupted progress write");
    }
    return write(conv, progress, toolName, result, rawArgs);
  };

  await callTool(env, "lookup_product", {
    product: "geyser",
    problem: "It is not heating",
    purchase_month: new Date().toISOString().slice(0, 7),
  }, caller);
  const complaintArgs = {
    product: "geyser",
    problem: "It is not heating",
    charges_accepted: true,
    caller_confirmed: true,
    summary: "The geyser is not heating; send a technician to the supplied area.",
  };
  failNextWrite = true;
  const interruptedComplaint = await actionResponse(env, "create_complaint", complaintArgs, caller);
  assert.equal(interruptedComplaint.status, 500);

  const complaint = await callAction(env, "create_complaint", complaintArgs, caller);
  assert.equal(complaint.complaint_result, "created");
  assert.ok(complaint.ticket_id);

  const slotResult = await callTool(env, "get_slots", { product: "geyser", visit_place_confirmed: true }, caller);
  await callTool(env, "check_pincode", { pincode: "560034" }, caller);
  const bookingArgs = {
    slot_id: slotResult.slots[0].slot_id as string,
    product: "geyser",
    caller_confirmed: true,
    area: "Koramangala",
    pincode: "560034",
    summary: "Install the geyser in the selected slot at the supplied area.",
  };
  failNextWrite = true;
  const interruptedBooking = await actionResponse(env, "book_installation", bookingArgs, caller);
  assert.equal(interruptedBooking.status, 500);

  const booking = await callAction(env, "book_installation", bookingArgs, caller);
  assert.equal(booking.booking_result, "booked");
  assert.ok(booking.ticket_id);
  const tickets = await actor.tickets(caller);
  assert.equal(tickets.filter((ticket) => ticket.type === "complaint").length, 1);
  assert.equal(tickets.filter((ticket) => ticket.type === "installation").length, 1);
});

test("book_installation guards offered slots and confirmation, then repeats the same booking", async () => {
  const { env, actor } = fakeEnvironment();
  const caller = "+919800000002";
  const args = {
    slot_id: "not-offered",
    product: "geyser",
    caller_confirmed: true,
    area: "Koramangala",
    pincode: "560034",
    summary: "Install the geyser in the selected slot at the supplied area.",
  };

  const unoffered = await callAction(env, "book_installation", args, caller);
  assert.equal(unoffered.booking_result, "blocked");
  assert.equal(unoffered.reason, "slot_not_offered");
  assert.equal(unoffered.next_step, "offer_slots");

  const slotResult = await callTool(env, "get_slots", { product: "geyser", pincode: "560034", visit_place_confirmed: true }, caller);
  await callTool(env, "check_pincode", { pincode: "560034" }, caller);
  assert.equal(slotResult.next_step, "confirm_and_book");
  const slot_id = slotResult.slots[0].slot_id as string;
  const confirmedArgs = { ...args, slot_id };

  const unconfirmed = await callAction(env, "book_installation", {
    ...confirmedArgs,
    caller_confirmed: false,
  }, caller);
  assert.equal(unconfirmed.booking_result, "blocked");
  assert.equal(unconfirmed.reason, "caller_confirmation_required");
  assert.equal(unconfirmed.next_step, "confirm_and_book");

  const blank = await callAction(env, "book_installation", { ...confirmedArgs, summary: "" }, caller);
  assert.equal(blank.booking_result, "blocked");
  assert.equal(blank.reason, "caller_confirmation_required");

  const booked = await callAction(env, "book_installation", confirmedArgs, caller);
  assert.equal(booked.booking_result, "booked");
  assert.equal(booked.next_step, "wrap_up");
  assert.ok(booked.ticket_id);
  assert.ok(booked.ticket_spoken);
  assert.ok(booked.visit_spoken);
  assert.match(booked.next, /Confirm the installation booking/);
  assert.equal(booked.address_to_confirm, "false");
  assert.doesNotMatch(booked.next, /call them before the visit/);

  const repeated = await callAction(env, "book_installation", confirmedArgs, caller);
  assert.equal(repeated.booking_result, "booked");
  assert.equal(repeated.ticket_id, booked.ticket_id);
  assert.equal((await actor.session("test-conversation")).booking?.ticket_id, booked.ticket_id);
});

test("a contended slot requires a fresh get_slots result before another booking attempt", async () => {
  const { env, actor } = fakeEnvironment();
  const caller = "+919800000002";
  const firstOffer = await callTool(env, "get_slots", { product: "geyser", visit_place_confirmed: true }, caller);
  await callTool(env, "check_pincode", { pincode: "560034" }, caller);
  const selected = firstOffer.slots[0].slot_id as string;
  assert.deepEqual(await actor.takeSlot(selected), { ok: true });

  const args = {
    slot_id: selected,
    product: "geyser",
    caller_confirmed: true,
    area: "Koramangala",
    pincode: "560034",
    summary: "Install the geyser in the selected slot at the supplied area.",
  };
  const contended = await callAction(env, "book_installation", args, caller);
  assert.equal(contended.booking_result, "slot_taken");
  assert.equal(contended.next_step, "offer_slots");
  assert.match(contended.next, /call get_slots again/);

  const refreshed = await callTool(env, "get_slots", { product: "geyser", visit_place_confirmed: true }, caller);
  const replacement = refreshed.slots[0].slot_id as string;
  assert.notEqual(replacement, selected);
  assert.equal((await actor.session("test-conversation")).slots_offered.includes(replacement), true);

  const booked = await callAction(env, "book_installation", { ...args, slot_id: replacement }, caller);
  assert.equal(booked.booking_result, "booked");
});

test("installation SMS guidance applies only to successful bookings", async () => {
  const { env, actor } = fakeEnvironment();
  const slots = await actor.slots();
  const args = {
    slot_id: slots[0].slot_id,
    product: "geyser",
    caller_confirmed: true,
    area: "Koramangala",
    pincode: "560034",
    summary: "Install the geyser in the selected slot at the supplied area.",
  };
  const booked = await bookInstallation(args, {
    env,
    meta: { caller: "+919800000002", conv: "installation-booked", node: "N5b" },
  });
  assert.equal(booked.booking_result, "booked");
  assert.match(String(booked.next), /SMS/);
  assert.match(String(booked.next), /calling from/);

  const contendedSlot = slots[1].slot_id;
  assert.deepEqual(await actor.takeSlot(contendedSlot), { ok: true });
  const slotTaken = await bookInstallation({ ...args, slot_id: contendedSlot, product: "fan" }, {
    env,
    meta: { caller: "+919800000002", conv: "installation-slot-taken", node: "N5b" },
  });
  assert.equal(slotTaken.booking_result, "slot_taken");
  assert.doesNotMatch(String(slotTaken.next), /SMS/);
});

test("book_installation stores a newly checked visit address and returns it in ticket status", async () => {
  const { env, actor } = fakeEnvironment();
  const caller = "+919800000001";
  const pincode = "560001";
  await callTool(env, "check_pincode", { pincode }, caller);
  const slots = await callTool(env, "get_slots", { product: "Insight-G ceiling fan", pincode, visit_place_confirmed: true }, caller);
  const area = "12 M G Road, near the metro station";

  const booked = await callAction(env, "book_installation", {
    slot_id: slots.slots[0].slot_id,
    product: "Insight-G ceiling fan",
    area,
    pincode,
    caller_confirmed: true,
    summary: "Install the fan in the selected slot at 12 M G Road, near the metro station.",
  }, caller);

  assert.equal(booked.booking_result, "booked");
  const ticket = (await actor.tickets(caller)).find((candidate) => candidate.id === booked.ticket_id);
  assert.equal(ticket?.area, area);
  assert.equal(ticket?.pincode, pincode);
  const status = await callTool(env, "get_ticket_status", { ticket_number: booked.ticket_id }, caller);
  assert.equal(status.tickets[0].area_spoken, area);
});

test("book_installation blocks a new pincode that was not checked in this conversation", async () => {
  const { env, actor } = fakeEnvironment();
  const caller = "+919800000001";
  const slots = await callTool(env, "get_slots", { product: "Insight-G ceiling fan", pincode: "560001", visit_place_confirmed: true }, caller);

  const blocked = await callAction(env, "book_installation", {
    slot_id: slots.slots[0].slot_id,
    product: "Insight-G ceiling fan",
    area: "12 M G Road",
    pincode: "560001",
    caller_confirmed: true,
    summary: "Install the fan in the selected slot at 12 M G Road.",
  }, caller);

  assert.equal(blocked.booking_result, "pincode_not_checked");
  assert.equal(blocked.next_step, "confirm_place");
  assert.equal(blocked.next, "Read the visit pincode back digit by digit and call check_pincode before booking.");
  assert.equal((await actor.tickets(caller)).filter((ticket) => ticket.type === "installation").length, 0);
});

test("book_installation without a pincode or pincode_unknown is a validation error", async () => {
  const { env, actor } = fakeEnvironment();
  const caller = "+919800000001";
  const slots = await callTool(env, "get_slots", { product: "Insight-G ceiling fan", visit_place_confirmed: true }, caller);

  const invalid = await callAction(env, "book_installation", {
    slot_id: slots.slots[0].slot_id,
    product: "Insight-G ceiling fan",
    area: "near Forum Mall, Koramangala",
    caller_confirmed: true,
    summary: "Install the fan in the selected slot near Forum Mall, Koramangala.",
  }, caller);

  assert.equal(invalid.booking_result, "error");
  assert.match(invalid.next, /retry book_installation/);
  assert.equal((await actor.tickets(caller)).filter((ticket) => ticket.type === "installation").length, 0);
});

test("book_installation accepts an unknown pincode with an area and skips the pincode check", async () => {
  const { env, actor } = fakeEnvironment();
  const caller = "+919800000002";
  const slots = await callTool(env, "get_slots", { product: "water heater", visit_place_confirmed: true }, caller);
  const args = {
    slot_id: slots.slots[0].slot_id as string,
    product: "water heater",
    area: "behind the 100 Feet Road metro station, Indiranagar",
    pincode_unknown: true,
    caller_confirmed: true,
    summary: "Install the water heater in the selected slot behind the 100 Feet Road metro station in Indiranagar.",
  };

  const missingArea = await callAction(env, "book_installation", { ...args, area: undefined }, caller);
  assert.equal(missingArea.booking_result, "error");

  const booked = await callAction(env, "book_installation", args, caller);
  assert.equal(booked.booking_result, "booked");
  assert.equal(booked.address_to_confirm, "true");
  assert.match(booked.next, /SMS/);
  assert.match(booked.next, /call them before the visit/);

  const ticket = (await actor.tickets(caller)).find((candidate) => candidate.id === booked.ticket_id);
  assert.equal(ticket?.address_to_confirm, true);
  assert.equal(ticket?.pincode, "");
  assert.equal(ticket?.area, args.area);
  assert.equal(ticket?.status, "Installation booked, location to be confirmed by phone");

  const status = await callTool(env, "get_ticket_status", { ticket_number: booked.ticket_id }, caller);
  assert.equal(status.tickets[0].address_to_confirm, "true");
  assert.equal(status.tickets[0].status_spoken, "Installation booked, location to be confirmed by phone");
});

test("create_complaint accepts an unknown pincode only with an area", async () => {
  const { env, actor } = fakeEnvironment();
  const caller = "+919800000001";
  await callTool(env, "lookup_product", { product: "fan", problem: "It is sparking" }, caller);
  const args = {
    product: "fan",
    problem: "It is sparking",
    area: "behind the 100 Feet Road metro station, Indiranagar",
    pincode_unknown: true,
    charges_accepted: true,
    caller_confirmed: true,
    summary: "The fan is sparking; send a technician behind the 100 Feet Road metro station in Indiranagar.",
  };

  const missingArea = await callAction(env, "create_complaint", { ...args, area: undefined }, caller);
  assert.equal(missingArea.complaint_result, "error");

  const created = await callAction(env, "create_complaint", args, caller);
  assert.equal(created.complaint_result, "created");
  assert.equal(created.priority, "true");
  assert.equal(created.address_to_confirm, "true");
  assert.match(created.next, /SMS/);
  assert.match(created.next, /call them before the visit/);

  const ticket = (await actor.tickets(caller)).find((candidate) => candidate.id === created.ticket_id);
  assert.equal(ticket?.address_to_confirm, true);
  assert.equal(ticket?.pincode, "");
  assert.equal(ticket?.area, args.area);
  assert.equal(ticket?.status, "Priority complaint registered, location to be confirmed by phone");

  const status = await callTool(env, "get_ticket_status", { ticket_number: created.ticket_id }, caller);
  assert.equal(status.tickets[0].address_to_confirm, "true");
  assert.equal(status.tickets[0].status_spoken, "Priority complaint registered, location to be confirmed by phone");
});

test("request_human has no guard, uses the none conversation with a warning, and is captured", async () => {
  const { env, actor } = fakeEnvironment();
  const result = await callAction(env, "request_human", { reason: "The caller needs help in another language" }, "+919800000002", null);
  assert.equal(result.human_route, "logged");
  assert.equal(result.warning, "no conversation id");
  assert.equal(result.next_step, "wrap_up");
  assert.equal(result.next, "The call is logged. Tell the caller what happens next as your step instructions say, then close the call.");
  const progress = await actor.session("none");
  assert.equal(progress.human_route, "logged");
  assert.equal(progress.logged_reason, "The caller needs help in another language");

  await new Promise<void>((resolve) => setImmediate(resolve));
  const records = await actor.getCaptures("none", 10) as Payload[];
  const actionCapture = records.find((record) => record.kind === "action");
  assert.ok(actionCapture);
  assert.equal(actionCapture.path, "/actions/request_human");
  assert.equal(actionCapture.response.status, 200);
  assert.equal(actionCapture.response.body.warning, "no conversation id");
});

test("capture writes redacted records to the actor without using debug KV keys", async () => {
  const { env, actor, kv } = fakeEnvironment();
  const request = new Request("http://localhost/dv", {
    method: "POST",
    headers: { authorization: "Bearer secret" },
  });
  await capture(env, "dv", request, JSON.stringify({ phone: "+919800000001" }), undefined, { duration_ms: 12 });

  const records = await actor.getCaptures("none", 50) as Payload[];
  assert.equal(records.length, 1);
  assert.equal(records[0].conv, "none");
  assert.equal(records[0].body.phone, "+91******0001");
  assert.match(records[0].headers.authorization, /^<redacted len=\d+>$/);
  assert.equal(kv.size, 0);
});

test("appendCapture/getCaptures keep newest-first order and enforce both caps", async () => {
  const { actor } = fakeEnvironment();
  await actor.appendCapture("alpha", { position: 1 });
  await actor.appendCapture("beta", { position: 2 });
  await actor.appendCapture("alpha", { position: 3 });
  assert.deepEqual(await actor.getCaptures("alpha", 10), [{ position: 3 }, { position: 1 }]);
  assert.deepEqual(await actor.getCaptures(null, 3), [{ position: 3 }, { position: 2 }, { position: 1 }]);

  await actor.appendCapture("", { position: 4 });
  await actor.appendCapture("none", { position: 5 });
  assert.deepEqual(await actor.getCaptures("none", 10), [{ position: 5 }, { position: 4 }]);

  const { actor: crowded } = fakeEnvironment();
  await Promise.all(Array.from({ length: 305 }, (_, position) =>
    crowded.appendCapture("busy", { position })));
  const busy = await crowded.getCaptures("busy", 400) as Payload[];
  assert.equal(busy.length, 300);
  assert.equal(busy[0].position, 304);
  assert.equal(busy[299].position, 5);
  assert.equal((await crowded.getCaptures(null, 400)).length, 300);

  const { actor: conversations } = fakeEnvironment();
  await Promise.all(Array.from({ length: 100 }, (_, index) =>
    conversations.appendCapture(`conversation-${index}`, { conversation: index, position: 0 })));
  await conversations.appendCapture("conversation-0", { conversation: 0, position: 1 });
  await conversations.appendCapture("conversation-100", { conversation: 100, position: 0 });

  const all = await conversations.getCaptures(null, 1000) as Payload[];
  assert.equal(new Set(all.map((record) => record.conversation)).size, 100);
  assert.equal(all.some((record) => record.conversation === 1), false);
  assert.deepEqual(await conversations.getCaptures("conversation-0", 10), [
    { conversation: 0, position: 1 },
    { conversation: 0, position: 0 },
  ]);
  assert.deepEqual(all.slice(0, 2), [
    { conversation: 100, position: 0 },
    { conversation: 0, position: 1 },
  ]);
});

test("the debug route reads actor captures with query limits and never fails on actor errors", async () => {
  const { env, actor } = fakeEnvironment();
  await actor.appendCapture("debug-conversation", { captured: true });
  const getCaptures = actor.getCaptures.bind(actor);
  const requests: Array<{ conv: string | null; n: number }> = [];
  actor.getCaptures = async (conv, n) => {
    requests.push({ conv, n });
    return getCaptures(conv, n);
  };

  const limited = await worker.fetch(new Request("http://localhost/spike/debug?conv=debug-conversation&n=999"), env);
  assert.equal(limited.status, 200);
  assert.deepEqual(await limited.json(), { records: [{ captured: true }] });
  assert.deepEqual(requests[0], { conv: "debug-conversation", n: 300 });

  const standard = await worker.fetch(new Request("http://localhost/spike/debug"), env);
  assert.equal(standard.status, 200);
  assert.deepEqual(requests[1], { conv: null, n: 50 });

  const brokenEnv = {
    ...env,
    DESK: {
      idFromName: () => ({
        getCaptures: async () => { throw new Error("actor unavailable"); },
      }),
    },
  } as unknown as Env;
  const failed = await worker.fetch(new Request("http://localhost/spike/debug"), brokenEnv);
  assert.equal(failed.status, 200);
  assert.deepEqual(await failed.json(), { records: [], error: "actor unavailable" });
});
