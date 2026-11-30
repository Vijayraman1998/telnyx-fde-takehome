import test from "node:test";
import assert from "node:assert/strict";
import { ServiceDesk } from "../src/desk";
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
    "Pebble Shine 15 water heater",
  ]);
  assert.deepEqual(result.products_on_file.map((product: Payload) => product.warranty), ["active", "expired"]);
  assert.equal(result.visit_pincode, "560034");
  assert.equal(typeof result.next, "string");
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
