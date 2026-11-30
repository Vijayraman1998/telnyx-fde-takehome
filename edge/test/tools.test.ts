import test from "node:test";
import assert from "node:assert/strict";
import { capture } from "../src/capture";
import { ServiceDesk } from "../src/desk";
import worker from "../src/index";
import { handleMcp } from "../src/mcp";

type Payload = Record<string, any>;

function fakeEnvironment(): { env: Env; actor: ServiceDesk; kv: Map<string, string> } {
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
  return { env, actor, kv };
}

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
  assert.equal(typeof result.next, "string");
});

test("customer products and seeded tickets use spoken digit model names", async () => {
  const { env } = fakeEnvironment();
  const meera = await callTool(env, "get_caller_profile", {}, "+919800000004");
  assert.equal(meera.products_on_file_spoken, "Prime twelve fifty inverter");
  const meeraTickets = await callTool(env, "get_ticket_status", {}, "+919800000004");
  assert.equal(meeraTickets.tickets[0].product_spoken, "Prime twelve fifty inverter");

  const arjun = await callTool(env, "get_caller_profile", {}, "+919800000003");
  assert.equal(arjun.products_on_file_spoken, "V E I four hundred Plus stabiliser");
  const arjunTickets = await callTool(env, "get_ticket_status", {}, "+919800000003");
  assert.equal(arjunTickets.tickets[0].product_spoken, "V E I four hundred Plus stabiliser");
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
  const result = await callTool(env, "create_complaint", {
    product: "stabilizer",
    problem: "The output voltage is unstable",
    charges_accepted: false,
  }, "+919800000003");
  assert.equal(result.complaint_result, "duplicate");
  assert.equal(result.ticket_id, "VG-482915");
  assert.equal(result.ticket_spoken, "V G, four eight two, nine one five");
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
