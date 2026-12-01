import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index";
import { capture } from "../src/capture";
import { ServiceDesk } from "../src/desk";
import { handleMcp } from "../src/mcp";
import { CATALOG, PINCODES } from "../src/seed";
import { READ_TOOLS, TOOLS } from "../src/tools";
import { installationSchema } from "../src/tools/booking";
import { complaintSchema } from "../src/tools/complaint";
import { lookupProductSchema } from "../src/tools/lookup";
import { pincodeDigitsFromWords } from "../src/tools/pincode";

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

type ActionName = "create_complaint" | "register_installation" | "log_call";
const nextStrings: string[] = [];

function checkedPayload(payload: Payload): Payload {
  if (typeof payload.next === "string") {
    assert.doesNotMatch(payload.next, /SMS|slot|service executive|book_installation|request_human|get_slots|http|POST|https?:\/\/|www\./i);
    nextStrings.push(payload.next);
  }
  return payload;
}

async function callTool(
  env: Env,
  name: string,
  args: Payload = {},
  caller = "+919800000001",
  conv = "test-conversation",
): Promise<Payload> {
  const response = await handleMcp(new Request("http://localhost/mcp", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args, _meta: { caller, conv, node: "test-node" } },
    }),
  }), env);
  const envelope = await response.json() as Payload;
  assert.equal(envelope.jsonrpc, "2.0");
  assert.equal("error" in envelope, false);
  assert.equal(envelope.result.content.length, 1);
  return checkedPayload(JSON.parse(envelope.result.content[0].text) as Payload);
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
      node: name === "create_complaint" ? "N4e" : name === "register_installation" ? "N5a" : "N7",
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
  return checkedPayload(await response.json() as Payload);
}

function complaintArgs(overrides: Payload = {}): Payload {
  return {
    product_type: "fan",
    product: "Insight-G ceiling fan",
    problem: "It only hums and does not spin",
    purchase_channel: "store",
    purchase_place_words: "from the dealer",
    whatsapp: true,
    area: "near Forum Mall, Koramangala",
    pincode: "560034",
    pincode_unknown_words: "I don't know the pincode",
    ...overrides,
  };
}

function installationArgs(overrides: Payload = {}): Payload {
  return {
    product_type: "inverter",
    product: "V-Guard inverter",
    purchase_channel: "store",
    purchase_place_words: "a shop near my house",
    purchase_date: "last week",
    whatsapp: true,
    area: "M G Road, near the metro station",
    pincode: "560001",
    pincode_unknown_words: "I don't know the pincode",
    ...overrides,
  };
}

async function lookup(env: Env, args: Payload, caller = "+919800000001"): Promise<Payload> {
  return callTool(env, "lookup_product", args, caller);
}

test("admin reset is disabled without a secret and requires the configured token", async () => {
  const { env } = fakeEnvironment();
  const request = (token?: string) => worker.fetch(new Request("http://localhost/admin/reset", {
    method: "POST",
    ...(token === undefined ? {} : { headers: { "x-admin-token": token } }),
  }), env);

  assert.equal((await request()).status, 503);
  for (const configuredToken of [undefined, ""]) {
    env.SECRETS = { get: async (name) => name === "ADMIN_TOKEN" ? configuredToken ?? "" : "" };
    const response = await request();
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: "Reset disabled" });
  }

  env.SECRETS = { get: async (name) => name === "ADMIN_TOKEN" ? "reset-secret" : "" };
  assert.equal((await request()).status, 401);
  assert.equal((await request("wrong-secret")).status, 401);
  assert.equal((await request("reset-secret")).status, 200);

  env.SECRETS = { get: async () => { throw new Error("Secret unavailable"); } };
  assert.equal((await request("reset-secret")).status, 503);
});

test("debug captures require a configured, matching debug token", async () => {
  const { env } = fakeEnvironment();
  const request = (token?: string) => worker.fetch(new Request("http://localhost/spike/debug", {
    ...(token === undefined ? {} : { headers: { "x-debug-token": token } }),
  }), env);

  assert.equal((await request()).status, 401);
  for (const configuredToken of [undefined, ""]) {
    env.SECRETS = { get: async (name) => name === "DEBUG_TOKEN" ? configuredToken ?? "" : "" };
    assert.equal((await request()).status, 401);
  }

  env.SECRETS = { get: async (name) => name === "DEBUG_TOKEN" ? "debug-secret" : "" };
  assert.equal((await request("wrong-secret")).status, 401);
  const authorized = await request("debug-secret");
  assert.equal(authorized.status, 200);
  assert.deepEqual(await authorized.json(), { records: [] });

  env.SECRETS = { get: async () => { throw new Error("Secret unavailable"); } };
  assert.equal((await request("debug-secret")).status, 401);
});

test("capture redacts token headers and masks all ten-plus-digit phone numbers", async () => {
  const { env, actor } = fakeEnvironment();
  await capture(env, "dv", new Request("http://localhost/dv", {
    method: "POST",
    headers: {
      "x-admin-token": "admin-secret",
      "x-debug-token": "debug-secret",
    },
  }), JSON.stringify({
    us: "+14155553210",
    without_plus: "14155553210",
    india: "+919800000001",
  }), undefined, { conv: "redaction-test", duration_ms: 0 });

  const records = await actor.getCaptures("redaction-test", 10) as Payload[];
  assert.equal(records.length, 1);
  assert.equal(records[0].headers["x-admin-token"], "<redacted len=12>");
  assert.equal(records[0].headers["x-debug-token"], "<redacted len=12>");
  assert.equal(records[0].body.us, "+XXXXXXX3210");
  assert.equal(records[0].body.without_plus, "XXXXXXX3210");
  assert.equal(records[0].body.india, "+XXXXXXXX0001");
});

test("MCP exposes only four read tools and every input property has a description", async () => {
  const { env } = fakeEnvironment();
  const response = await handleMcp(new Request("http://localhost/mcp", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
  }), env);
  const envelope = await response.json() as Payload;
  const listed = envelope.result.tools.map((tool: Payload) => tool.name);
  assert.deepEqual(listed, ["get_caller_profile", "check_pincode", "lookup_product", "get_ticket_status"]);
  assert.deepEqual(READ_TOOLS.map((tool) => tool.name), listed);

  for (const tool of TOOLS) {
    const properties = tool.inputSchema.properties as Record<string, Payload>;
    for (const [name, property] of Object.entries(properties)) {
      assert.equal(typeof property.description, "string", `${tool.name}.${name}`);
      assert.ok(property.description.length > 0, `${tool.name}.${name}`);
    }
  }

  const catalogTypes = CATALOG.map((product) => product.type);
  for (const name of ["lookup_product", "create_complaint", "register_installation"]) {
    const properties = TOOLS.find((tool) => tool.name === name)!.inputSchema.properties as Record<string, Payload>;
    assert.deepEqual(properties.product_type.enum, catalogTypes);
    if (name !== "lookup_product") {
      assert.deepEqual(properties.purchase_channel.enum, ["online", "store", "canteen"]);
    }
  }

  for (const name of ["create_complaint", "register_installation", "log_call"] as const) {
    const result = await callTool(env, name);
    assert.equal(result.result, "error");
    assert.match(result.next, /not available in this step/);
  }
});

test("write-tool descriptions distinguish creation from status requests and preserve the purchase channel", () => {
  const complaint = TOOLS.find((tool) => tool.name === "create_complaint")!;
  const installation = TOOLS.find((tool) => tool.name === "register_installation")!;
  assert.equal(complaint.description, "Use only to register a problem with a product the caller owns.");
  assert.equal(installation.description, "Use only when the caller asks for a NEW product to be installed. Not for questions about an existing installation or visit (use get_ticket_status) and not for a faulty product (use create_complaint).");
  for (const tool of [complaint, installation]) {
    const properties = tool.inputSchema.properties as Record<string, Payload>;
    assert.equal(properties.purchase_channel.description, "exactly what the caller said when asked where they bought it; never assume online");
  }
});

test("pincodeDigitsFromWords keeps only digits spoken or written by the caller", () => {
  const cases = [
    ["five six zero zero three four", "560034"],
    ["560034", "560034"],
    ["5 6 0 0 3 4", "560034"],
    ["five six double oh three four", "560034"],
    ["it is 560-034 sir", "560034"],
    ["Indiranagar, behind the 100 Feet Road metro", "100"],
  ] as const;
  for (const [words, digits] of cases) {
    assert.equal(pincodeDigitsFromWords(words), digits, words);
  }
});

test("check_pincode rejects a pincode inferred from an area and does not approve registration", async () => {
  const { env, actor } = fakeEnvironment();
  const caller = "+919800000002";
  const guessed = await callTool(env, "check_pincode", {
    pincode: "560038",
    pincode_words: "Indiranagar, Bengaluru, behind the 100 Feet Road metro station",
    first_name: "Sunita",
  }, caller);
  assert.equal(guessed.pincode_serviceable, "missing_details");
  assert.deepEqual(guessed.missing, ["pincode_words"]);
  assert.equal(guessed.pincode_spoken, "");
  assert.equal(guessed.area_spoken, "");
  assert.equal(guessed.customer_first_name, "Sunita");
  assert.equal(guessed.next, "The caller has not said this pincode in this call. Never work out a pincode from an area or landmark. Ask the caller for the six-digit pincode of the visit address. If they say they do not know it, tell them that is fine, do not call check_pincode, and register the visit with pincode_unknown true and their address or landmark.");

  const unchecked = await callAction(env, "register_installation", installationArgs({
    area: "Indiranagar, Bengaluru, behind the 100 Feet Road metro station",
    pincode: "560038",
  }), caller);
  assert.equal(unchecked.installation_result, "pincode_not_checked");
  assert.equal(unchecked.reason, "pincode_not_checked");
  assert.deepEqual(await actor.tickets(caller), []);
});

test("check_pincode accepts a covered seed pincode spoken as words", async () => {
  const { env } = fakeEnvironment();
  assert.ok(PINCODES["560001"]);
  const checked = await callTool(env, "check_pincode", {
    pincode: "560001",
    pincode_words: "five six zero zero zero one",
  });
  assert.equal(checked.pincode_serviceable, "true");
  assert.equal(checked.area_spoken, PINCODES["560001"]);
});

test("check_pincode returns false for an uncovered pincode said by the caller", async () => {
  const { env } = fakeEnvironment();
  const checked = await callTool(env, "check_pincode", {
    pincode: "560038",
    pincode_words: "five six zero zero three eight",
  });
  assert.equal(checked.pincode_serviceable, "false");
});

test("product_type enums reject products outside the catalog and offline installations require all visit details", () => {
  assert.equal(lookupProductSchema.safeParse({
    product_type: "toaster",
    product: "toaster",
    problem: "It does not heat",
  }).success, false);
  assert.equal(complaintSchema.safeParse(complaintArgs({ product_type: "toaster" })).success, false);
  assert.equal(installationSchema.safeParse(installationArgs({ product_type: "toaster" })).success, false);
  for (const purchase_channel of ["store", "canteen"] as const) {
    for (const field of ["purchase_date", "whatsapp", "area"] as const) {
      assert.equal(installationSchema.safeParse(installationArgs({ purchase_channel, [field]: undefined })).success, false, `${purchase_channel} ${field}`);
    }
    assert.equal(installationSchema.safeParse(installationArgs({ purchase_channel, pincode: undefined })).success, false, `${purchase_channel} pincode`);
    assert.equal(installationSchema.safeParse(installationArgs({ purchase_channel, pincode: undefined, pincode_unknown: true })).success, true, `${purchase_channel} unknown pincode`);
  }
});

test("validation failures return field-specific missing_details instead of system errors", async () => {
  const { env, actor } = fakeEnvironment();
  const caller = "+919800000002";
  const installation = await callAction(env, "register_installation", installationArgs({
    whatsapp: undefined,
    pincode: undefined,
  }), caller);
  assert.equal(installation.installation_result, "missing_details");
  assert.deepEqual(installation.missing, ["whatsapp", "pincode"]);
  assert.match(installation.next, /WhatsApp/);
  assert.match(installation.next, /pincode/);
  assert.doesNotMatch(installation.next, /unavailable/);
  assert.equal(installation.next_step, "ask_whatsapp");

  await lookup(env, {
    product_type: "fan",
    product: "ceiling fan",
    problem: "It is humming",
  }, caller);
  const complaint = await callAction(env, "create_complaint", complaintArgs({
    product: "ceiling fan",
    problem: "It is humming",
    area: "M G Road",
    whatsapp: undefined,
    pincode: undefined,
  }), caller);
  assert.equal(complaint.complaint_result, "missing_details");
  assert.deepEqual(complaint.missing, ["whatsapp", "pincode"]);
  assert.match(complaint.next, /WhatsApp/);
  assert.match(complaint.next, /pincode/);
  assert.doesNotMatch(complaint.next, /unavailable/);
  assert.equal(complaint.next_step, "ask_whatsapp");
  assert.deepEqual(await actor.tickets(caller), []);

  const product = await lookup(env, {
    product_type: "fan",
    product: "ceiling fan",
  }, caller);
  assert.equal(product.product_route, "missing_details");
  assert.deepEqual(product.missing, ["problem"]);
  assert.match(product.next, /the issue/);
  assert.equal(product.next_step, "identify_product");

  const pincode = await callTool(env, "check_pincode", {}, caller);
  assert.equal(pincode.pincode_serviceable, "missing_details");
  assert.deepEqual(pincode.missing, ["pincode", "pincode_words"]);
  assert.match(pincode.next, /pincode_unknown true/);
  assert.doesNotMatch(pincode.next, /unavailable/);
});

test("known and new callers receive the v4 profile guidance", async () => {
  const { env } = fakeEnvironment();
  const known = await callTool(env, "get_caller_profile");
  assert.equal(known.result, "known");
  assert.equal(known.next, "Greet Kavya by first name. If the caller has already said what they need, acknowledge it briefly and carry on; otherwise ask how you can help today. For a complaint or an installation, first ask whether it is for the address on file (near Forum Mall, Koramangala).");
  const fresh = await callTool(env, "get_caller_profile", {}, "+919800000002");
  assert.equal(fresh.result, "new");
  assert.deepEqual(fresh.products_on_file, []);
  assert.equal(fresh.next, "Ask only for the caller's first name. Do not ask for a pincode yet; for a complaint or installation the address question comes first in that step.");
});

test("lookup_product returns warranty and safety data with no visit charge", async () => {
  const { env } = fakeEnvironment();
  const active = await lookup(env, {
    product_type: "fan",
    product: "Insight-G ceiling fan",
    problem: "It only hums",
  });
  assert.equal(active.product_route, "active");
  assert.equal(active.warranty_status, "active");
  assert.equal(active.warranty_spoken, "covered by warranty");
  assert.equal("visit_charge_spoken" in active, false);
  assert.equal(active.next_step, "ask_purchase_place");
  assert.equal(active.next, "Then ask where they bought it: online, from a store or from a canteen.");

  const expired = await lookup(env, {
    product_type: "water heater",
    product: "geyser",
    problem: "It is not heating",
  });
  assert.equal(expired.product_route, "expired");
  assert.equal(expired.warranty_status, "expired");

  const unknown = await lookup(env, {
    product_type: "stabiliser",
    product: "voltage stabiliser",
    problem: "There is no display",
  }, "+919800000002");
  assert.equal(unknown.warranty_status, "unknown");

  const safety = await lookup(env, {
    product_type: "fan",
    product: "ceiling fan",
    problem: "It is sparking",
  });
  assert.equal(safety.product_route, "safety_active");
  assert.equal(safety.safety_issue, "true");
  assert.equal(safety.next, "Tell the caller, in your own words, to switch the product off at the wall socket and not touch it until a technician has checked it. Then ask where they bought it: online, from a store or from a canteen.");
});

test("an active-warranty complaint is created immediately with no read-back arguments", async () => {
  const { env, actor } = fakeEnvironment();
  const caller = "+919800000001";
  await lookup(env, {
    product_type: "fan",
    product: "Insight-G ceiling fan",
    problem: "It only hums and does not spin",
  }, caller);
  const created = await callAction(env, "create_complaint", complaintArgs({ pincode_unknown: null }), caller);

  assert.equal(created.complaint_result, "created");
  assert.equal(created.warranty_status, "active");
  assert.equal(created.charge_note_spoken, "There are no charges, as it is under warranty.");
  assert.equal(created.next_step, "wrap_up");
  assert.ok(created.ticket_id);
  assert.ok(created.ticket_spoken);
  assert.equal("visit_spoken" in created, false);
  assert.equal(created.next, "Tell the caller the complaint is registered and give the ticket number using its spoken form. Then say the charge note word for word. Then ask if they need anything else.");
  const ticket = (await actor.tickets(caller)).find((candidate) => candidate.id === created.ticket_id);
  assert.equal(ticket?.purchase_channel, "store");
  assert.equal(ticket?.whatsapp, true);
  assert.equal(ticket?.pincode, "560034");
  assert.equal(ticket?.visit_window, undefined);
  assert.match(ticket?.status ?? "", /service team will call to schedule the visit/);
});

test("create_complaint purchase-place words are required and must match the channel", async () => {
  assert.equal(complaintSchema.safeParse(complaintArgs({ purchase_place_words: undefined })).success, false);
  const next = "You have not asked where the product was bought. Ask the caller whether they bought it online, from a store or from a canteen, wait for the answer, then call create_complaint again with their own words in purchase_place_words.";
  const cases = [
    { words: "from the dealer", outcome: "created" },
    { words: "it is a fan", outcome: "missing_details" },
  ] as const;

  for (const item of cases) {
    const { env, actor } = fakeEnvironment();
    const caller = "+919800000001";
    await lookup(env, {
      product_type: "fan",
      product: "Insight-G ceiling fan",
      problem: "It only hums and does not spin",
    }, caller);
    const result = await callAction(env, "create_complaint", complaintArgs({
      purchase_place_words: item.words,
    }), caller);
    assert.equal(result.complaint_result, item.outcome, item.words);
    if (item.outcome === "created") {
      assert.ok(result.ticket_id, item.words);
      assert.equal((await actor.tickets(caller)).length, 1, item.words);
    } else {
      assert.deepEqual(result.missing, ["purchase_place_words"], item.words);
      assert.equal(result.next, next, item.words);
      assert.equal(result.next_step, "ask_purchase_place", item.words);
      assert.deepEqual(await actor.tickets(caller), [], item.words);
    }
  }
});

test("create_complaint retries with reordered, null, and empty arguments return the cached result", async () => {
  const { env, actor, kv } = fakeEnvironment();
  const caller = "+919800000001";
  await lookup(env, {
    product_type: "fan",
    product: "Insight-G ceiling fan",
    problem: "It only hums and does not spin",
  }, caller);
  const args = complaintArgs({ pincode_unknown: null });
  const first = await callAction(env, "create_complaint", args, caller);
  const reordered = Object.fromEntries(Object.entries({ ...args, ignored: "" }).reverse());
  const repeated = await callAction(env, "create_complaint", reordered, caller);

  assert.deepEqual(repeated, first);
  assert.equal((await actor.tickets(caller)).length, 1);
  assert.equal(kv.size, 1);
  const [key, stored] = [...kv.entries()][0];
  assert.match(key, /^idem:test-conversation:create_complaint:[0-9a-f]{64}$/);
  assert.deepEqual(JSON.parse(stored), first);
});

test("missing_details action results are not stored in KV", async () => {
  const { env, actor, kv } = fakeEnvironment();
  const caller = "+919800000001";
  await lookup(env, {
    product_type: "fan",
    product: "Insight-G ceiling fan",
    problem: "It only hums and does not spin",
  }, caller);
  const result = await callAction(env, "create_complaint", complaintArgs({ whatsapp: null }), caller);

  assert.equal(result.complaint_result, "missing_details");
  assert.equal(kv.size, 0);
  assert.deepEqual(await actor.tickets(caller), []);
});

test("KV get and put failures do not prevent complaint creation", async () => {
  const { env, actor } = fakeEnvironment();
  env.KV.get = async () => { throw new Error("KV get unavailable"); };
  env.KV.put = async () => { throw new Error("KV put unavailable"); };
  const caller = "+919800000001";
  await lookup(env, {
    product_type: "fan",
    product: "Insight-G ceiling fan",
    problem: "It only hums and does not spin",
  }, caller);
  const result = await callAction(env, "create_complaint", complaintArgs(), caller);

  assert.equal(result.complaint_result, "created");
  assert.ok(result.ticket_id);
  assert.equal((await actor.tickets(caller)).length, 1);
});

test("expired and unknown warranty complaints return their exact 279-rupee charge notes", async () => {
  const expiredSetup = fakeEnvironment();
  await lookup(expiredSetup.env, {
    product_type: "water heater",
    product: "geyser",
    problem: "It is not heating",
  });
  const expired = await callAction(expiredSetup.env, "create_complaint", complaintArgs({
    product_type: "water heater",
    product: "geyser",
    problem: "It is not heating",
  }));
  assert.equal(expired.warranty_status, "expired");
  assert.equal(expired.charge_note_spoken, "There is a visit charge of two hundred and seventy-nine rupees, and the technician will tell you any repair charges.");

  const unknownSetup = fakeEnvironment();
  const caller = "+919800000002";
  await lookup(unknownSetup.env, {
    product_type: "stabiliser",
    product: "voltage stabiliser",
    problem: "There is no display",
  }, caller);
  await callTool(unknownSetup.env, "check_pincode", { pincode: "560001", pincode_words: "five six zero zero zero one" }, caller);
  const unknown = await callAction(unknownSetup.env, "create_complaint", complaintArgs({
    product_type: "stabiliser",
    product: "voltage stabiliser",
    problem: "There is no display",
    area: "M G Road",
    pincode: "560001",
    pincode_unknown: null,
  }), caller);
  assert.equal(unknown.warranty_status, "unknown");
  assert.equal(unknown.charge_note_spoken, "If it is under warranty, there are no charges; if not, there is a visit charge of two hundred and seventy-nine rupees, and the technician will tell you any repair charges.");
});

test("an unknown complaint pincode needs the caller's words and requires a location-confirmation call", async () => {
  const { env, actor } = fakeEnvironment();
  const caller = "+919800000002";
  const area = "behind the 100 Feet Road metro station, Indiranagar";
  await lookup(env, {
    product_type: "stabiliser",
    product: "voltage stabiliser",
    problem: "It is sparking",
  }, caller);
  const args = complaintArgs({
    product_type: "stabiliser",
    product: "voltage stabiliser",
    problem: "It is sparking",
    area,
    pincode: null,
    pincode_unknown: true,
    pincode_unknown_words: "not sure",
  });
  const rejected = await callAction(env, "create_complaint", {
    ...args,
    pincode_unknown: true,
    pincode_unknown_words: undefined,
  }, caller);
  assert.equal(rejected.complaint_result, "missing_details");
  assert.deepEqual(rejected.missing, ["pincode_unknown_words"]);
  assert.equal(rejected.next, "The caller has not said they do not know the pincode. Ask them for the six-digit pincode of the visit address. Only if they say they do not know it, call create_complaint again with pincode_unknown true and their words in pincode_unknown_words.");
  assert.equal(rejected.next_step, "identify_product");
  assert.deepEqual(await actor.tickets(caller), []);

  const created = await callAction(env, "create_complaint", args, caller);

  assert.equal(created.complaint_result, "created");
  assert.equal(created.priority, "true");
  assert.equal(created.address_to_confirm, "true");
  assert.match(created.next, /someone from the service team will call to confirm the exact location/);
  const ticket = (await actor.tickets(caller)).find((candidate) => candidate.id === created.ticket_id);
  assert.equal(ticket?.pincode, "111111");
  assert.equal(ticket?.address_to_confirm, true);
  assert.equal(ticket?.area, area);
  const status = await callTool(env, "get_ticket_status", { ticket_number: created.ticket_id }, caller);
  assert.equal(status.tickets[0].address_to_confirm, "true");
});

test("an on-file complaint area with pincode_unknown uses the file pincode without confirmation", async () => {
  const { env, actor } = fakeEnvironment();
  const caller = "+919800000001";
  await lookup(env, {
    product_type: "fan",
    product: "Insight-G ceiling fan",
    problem: "It only hums and does not spin",
  }, caller);
  const created = await callAction(env, "create_complaint", complaintArgs({
    area: "Flat 4, near forum mall, koramangala",
    pincode: null,
    pincode_unknown: true,
  }), caller);
  assert.equal(created.complaint_result, "created");
  assert.equal(created.address_to_confirm, "false");
  assert.doesNotMatch(created.next, /confirm the exact location/);
  const ticket = (await actor.tickets(caller)).find((candidate) => candidate.id === created.ticket_id);
  assert.equal(ticket?.pincode, "560034");
  assert.equal(ticket?.address_to_confirm, undefined);
});

test("complaint guards require the same looked-up product and a checked new pincode", async () => {
  const { env, actor } = fakeEnvironment();
  const caller = "+919800000002";
  await lookup(env, {
    product_type: "fan",
    product: "ceiling fan",
    problem: "It is humming",
  }, caller);
  const wrongProduct = await callAction(env, "create_complaint", complaintArgs({
    product_type: "water heater",
    product: "geyser",
    area: "M G Road",
    pincode: "560001",
  }), caller);
  assert.equal(wrongProduct.complaint_result, "blocked");
  assert.equal(wrongProduct.reason, "product_lookup_required");

  const unchecked = await callAction(env, "create_complaint", complaintArgs({
    product: "ceiling fan",
    problem: "It is humming",
    area: "M G Road",
    pincode: "560001",
  }), caller);
  assert.equal(unchecked.complaint_result, "pincode_not_checked");
  assert.equal(unchecked.reason, "pincode_not_checked");
  assert.equal((await actor.tickets(caller)).length, 0);

  const checked = await callTool(env, "check_pincode", { pincode: "560001", pincode_words: "five six zero zero zero one" }, caller);
  assert.equal(checked.next_step, "ask_whatsapp");
  const created = await callAction(env, "create_complaint", complaintArgs({
    product: "ceiling fan",
    problem: "It is humming",
    area: "M G Road",
    pincode: "560001",
  }), caller);
  assert.equal(created.complaint_result, "created");
});

test("online installation orders accept the caller's own purchase-place words and create nothing", async () => {
  const { env, actor } = fakeEnvironment();
  const caller = "+919800000002";
  const args = {
    product_type: "inverter",
    product: "Prime 1250 inverter",
    purchase_channel: "online",
    purchase_place_words: "from Amazon",
    pincode_unknown: true,
  };
  assert.equal(installationSchema.safeParse(args).success, true);
  const result = await callAction(env, "register_installation", args, caller);
  assert.equal(result.installation_result, "online_order");
  assert.equal(result.ticket_id, "");
  assert.equal(result.next_step, "online_order_close");
  assert.equal(result.next, "Tell the caller a technician will visit them for their online order, then close the call politely.");
  assert.equal((await actor.tickets(caller)).length, 0);
});

test("online installation orders reject unrelated, store, missing, and empty purchase-place words", async () => {
  const next = "You have not asked where the product was bought. Ask the caller whether they bought it online, from a store or from a canteen, wait for the answer, then call register_installation again with their own words in purchase_place_words.";
  for (const [label, purchasePlaceWords] of [["unrelated", "last week"], ["store", "the Croma store"], ["missing", undefined], ["empty", ""]] as const) {
    const { env, actor } = fakeEnvironment();
    const caller = "+919800000002";
    const result = await callAction(env, "register_installation", {
      product_type: "inverter",
      product: "Prime 1250 inverter",
      purchase_channel: "online",
      ...(purchasePlaceWords === undefined ? {} : { purchase_place_words: purchasePlaceWords }),
    }, caller);
    assert.equal(result.installation_result, "missing_details", label);
    assert.deepEqual(result.missing, ["purchase_place_words"], label);
    assert.equal(result.next, next, label);
    assert.equal(result.next_step, "ask_purchase_place", label);
    assert.deepEqual(await actor.tickets(caller), [], label);
  }
});

test("store and canteen installation purchase-place words must match their channels", async () => {
  const next = "You have not asked where the product was bought. Ask the caller whether they bought it online, from a store or from a canteen, wait for the answer, then call register_installation again with their own words in purchase_place_words.";
  const cases = [
    { label: "store mismatch", args: installationArgs({ purchase_place_words: "new V-Guard water heater" }), outcome: "missing_details" },
    { label: "store match", args: installationArgs({ purchase_place_words: "a shop near my house" }), outcome: "registered" },
    { label: "canteen match", args: installationArgs({ purchase_channel: "canteen", purchase_place_words: "CSD canteen" }), outcome: "registered" },
  ] as const;

  for (const item of cases) {
    const { env, actor } = fakeEnvironment();
    const caller = "+919800000002";
    if (item.outcome === "registered") {
      await callTool(env, "check_pincode", { pincode: "560001", pincode_words: "five six zero zero zero one" }, caller);
    }
    const result = await callAction(env, "register_installation", item.args, caller);
    assert.equal(result.installation_result, item.outcome, item.label);
    if (item.outcome === "missing_details") {
      assert.deepEqual(result.missing, ["purchase_place_words"], item.label);
      assert.equal(result.next, next, item.label);
      assert.equal(result.next_step, "ask_purchase_place", item.label);
      assert.deepEqual(await actor.tickets(caller), [], item.label);
    } else {
      assert.ok(result.ticket_id, item.label);
      assert.equal((await actor.tickets(caller)).length, 1, item.label);
    }
  }
});

test("an open installation duplicate wins over the online-order branch", async () => {
  const { env, actor } = fakeEnvironment();
  const caller = "+919800000004";
  const result = await callAction(env, "register_installation", {
    product_type: "inverter",
    product: "Prime 1250 inverter",
    purchase_channel: "online",
    purchase_place_words: "from Amazon",
  }, caller);
  assert.equal(result.installation_result, "duplicate");
  assert.equal(result.ticket_id, "VG-731604");
  assert.equal(result.status_spoken, "Installation scheduled");
  assert.equal(result.next_step, "wrap_up");
  assert.equal(result.next, "Tell the caller an installation is already registered for this product, give its ticket number and status, then ask if they need anything else.");
  assert.equal((await actor.tickets(caller)).length, 1);
});

test("register_installation rejects a complaint request after its product lookup", async () => {
  const { env, actor } = fakeEnvironment();
  const caller = "+919800000001";
  await lookup(env, {
    product_type: "water heater",
    product: "geyser",
    problem: "It is not heating",
  }, caller);
  const result = await callAction(env, "register_installation", installationArgs({
    product_type: "water heater",
    product: "geyser",
    area: "near Forum Mall, Koramangala",
    pincode: "560034",
  }), caller);
  assert.equal(result.installation_result, "wrong_tool");
  assert.equal(result.next, "The caller is reporting a problem with this product, not a new installation. Call create_complaint instead with the details you collected.");
  assert.equal((await actor.tickets(caller)).length, 0);
  assert.equal((await actor.session("test-conversation")).current_request, "complaint");
});

test("store installation registration has no visit window and gives only the ticket number", async () => {
  const { env, actor } = fakeEnvironment();
  const caller = "+919800000002";
  const unchecked = await callAction(env, "register_installation", installationArgs(), caller);
  assert.equal(unchecked.installation_result, "pincode_not_checked");
  assert.equal(unchecked.reason, "pincode_not_checked");
  assert.equal((await actor.tickets(caller)).length, 0);

  await callTool(env, "check_pincode", { pincode: "560001", pincode_words: "five six zero zero zero one", first_name: "Ravi" }, caller);
  const registered = await callAction(env, "register_installation", installationArgs({ model: null }), caller);
  assert.equal(registered.installation_result, "registered");
  assert.equal(registered.next_step, "wrap_up");
  assert.equal(registered.next, "Tell the caller the installation is registered and give the ticket number using its spoken form. Then ask if they need anything else.");
  assert.equal("visit_spoken" in registered, false);

  const ticket = (await actor.tickets(caller)).find((candidate) => candidate.id === registered.ticket_id);
  assert.equal(ticket?.visit_window, undefined);
  assert.equal(ticket?.status, "Installation registered; the service team will call to schedule the visit");
  assert.equal(ticket?.purchase_channel, "store");
  assert.equal(ticket?.purchase_date, "last week");
  assert.equal(ticket?.whatsapp, true);
  assert.equal(ticket?.pincode, "560001");

  const status = await callTool(env, "get_ticket_status", { ticket_number: registered.ticket_id }, caller);
  assert.equal(status.tickets[0].visit_spoken, "");
  assert.match(status.tickets[0].status_spoken, /service team will call to schedule/);
});

test("an unknown installation pincode becomes 111111 and adds the confirming call", async () => {
  const { env, actor } = fakeEnvironment();
  const caller = "+919800000002";
  const registered = await callAction(env, "register_installation", installationArgs({
    product_type: "fan",
    product: "ceiling fan",
    area: "behind the 100 Feet Road metro station, Indiranagar",
    pincode: null,
    pincode_unknown: true,
  }), caller);
  assert.equal(registered.installation_result, "registered");
  assert.equal(registered.address_to_confirm, "true");
  assert.equal(registered.next, "Tell the caller the installation is registered and give the ticket number using its spoken form, and that someone from the service team will call to confirm the exact location. Then ask if they need anything else.");
  const ticket = (await actor.tickets(caller)).find((candidate) => candidate.id === registered.ticket_id);
  assert.equal(ticket?.pincode, "111111");
  assert.equal(ticket?.address_to_confirm, true);
  assert.equal(ticket?.visit_window, undefined);
  assert.equal(ticket?.status, "Installation registered; the service team will call to schedule the visit; location to be confirmed by phone");
});

test("register_installation requires the caller's own words for an unknown pincode", async () => {
  const rejectedNext = "The caller has not said they do not know the pincode. Ask them for the six-digit pincode of the visit address. Only if they say they do not know it, call register_installation again with pincode_unknown true and their words in pincode_unknown_words.";
  const cases = [
    { label: "missing", words: undefined, outcome: "missing_details" },
    { label: "unrelated", words: "Indiranagar, near the metro", outcome: "missing_details" },
    { label: "English", words: "I don't know the pincode", outcome: "registered" },
    { label: "Hindi", words: "pata nahi", outcome: "registered" },
  ] as const;

  for (const item of cases) {
    const { env, actor } = fakeEnvironment();
    const caller = "+919800000002";
    const result = await callAction(env, "register_installation", installationArgs({
      pincode: null,
      pincode_unknown: true,
      pincode_unknown_words: item.words,
    }), caller);
    assert.equal(result.installation_result, item.outcome, item.label);
    if (item.outcome === "missing_details") {
      assert.deepEqual(result.missing, ["pincode_unknown_words"], item.label);
      assert.equal(result.next, rejectedNext, item.label);
      assert.equal(result.next_step, "installation_details", item.label);
      assert.deepEqual(await actor.tickets(caller), [], item.label);
    } else {
      assert.ok(result.ticket_id, item.label);
      assert.equal(result.address_to_confirm, "true", item.label);
      const ticket = (await actor.tickets(caller)).find((candidate) => candidate.id === result.ticket_id);
      assert.equal(ticket?.pincode, "111111", item.label);
    }
  }
});

test("an on-file installation area with pincode_unknown uses the file pincode without confirmation", async () => {
  const { env, actor } = fakeEnvironment();
  const caller = "+919800000001";
  const registered = await callAction(env, "register_installation", installationArgs({
    product_type: "fan",
    product: "ceiling fan",
    area: "near forum mall, koramangala",
    pincode: null,
    pincode_unknown: true,
  }), caller);
  assert.equal(registered.installation_result, "registered");
  assert.equal(registered.address_to_confirm, "false");
  const ticket = (await actor.tickets(caller)).find((candidate) => candidate.id === registered.ticket_id);
  assert.equal(ticket?.pincode, "560034");
  assert.equal(ticket?.address_to_confirm, undefined);
  assert.doesNotMatch(ticket?.status ?? "", /location to be confirmed/);
});

test("an on-file visit address ignores pincode_unknown without words", async () => {
  const caller = "+919800000001";
  const cases = [
    {
      name: "create_complaint",
      resultField: "complaint_result",
      outcome: "created",
      args: complaintArgs({
        area: "near Forum Mall, Koramangala",
        pincode: null,
        pincode_unknown: true,
        pincode_unknown_words: undefined,
      }),
    },
    {
      name: "register_installation",
      resultField: "installation_result",
      outcome: "registered",
      args: installationArgs({
        product_type: "fan",
        product: "ceiling fan",
        area: "near Forum Mall, Koramangala",
        pincode: null,
        pincode_unknown: true,
        pincode_unknown_words: undefined,
      }),
    },
  ] as const;

  for (const item of cases) {
    const { env, actor } = fakeEnvironment();
    if (item.name === "create_complaint") {
      await lookup(env, {
        product_type: "fan",
        product: "Insight-G ceiling fan",
        problem: "It only hums and does not spin",
      }, caller);
    }
    const result = await callAction(env, item.name, item.args, caller);
    assert.equal(result[item.resultField], item.outcome, item.name);
    assert.equal(result.address_to_confirm, "false", item.name);
    const ticket = (await actor.tickets(caller)).find((candidate) => candidate.id === result.ticket_id);
    assert.deepEqual(ticket?.pincode, "560034", item.name);
  }
});

test("a new visit area with the file pincode asks for the new pincode and creates nothing", async () => {
  const caller = "+919800000001";
  const area = "my mother's flat on M G Road, near the metro station";
  const cases = [
    { name: "create_complaint", resultField: "complaint_result", args: complaintArgs({ area }) },
    { name: "register_installation", resultField: "installation_result", args: installationArgs({ area, purchase_channel: "canteen", purchase_place_words: "CSD canteen" }) },
  ] as const;

  for (const item of cases) {
    const { env, actor } = fakeEnvironment();
    if (item.name === "create_complaint") {
      await lookup(env, {
        product_type: "fan",
        product: "Insight-G ceiling fan",
        problem: "It only hums and does not spin",
      }, caller);
    }
    const result = await callAction(env, item.name, { ...item.args, pincode: "560034" }, caller);
    assert.equal(result[item.resultField], "missing_details", item.name);
    assert.deepEqual(result.missing, ["pincode"], item.name);
    assert.equal(result.next, `The visit is at a new address, so the pincode on file does not apply. Ask the caller for the pincode of the new address, or pass pincode_unknown true if they do not know it, then call ${item.name} again.`, item.name);
    assert.deepEqual(await actor.tickets(caller), [], item.name);
  }
});

test("a checked pincode for a new visit area creates tickets with the matching address", async () => {
  const caller = "+919800000001";
  const area = "my mother's flat on M G Road, near the metro station";
  const cases = [
    { name: "create_complaint", resultField: "complaint_result", outcome: "created", args: complaintArgs({ area }) },
    { name: "register_installation", resultField: "installation_result", outcome: "registered", args: installationArgs({ area, purchase_channel: "canteen", purchase_place_words: "CSD canteen" }) },
  ] as const;

  for (const item of cases) {
    const { env, actor } = fakeEnvironment();
    if (item.name === "create_complaint") {
      await lookup(env, {
        product_type: "fan",
        product: "Insight-G ceiling fan",
        problem: "It only hums and does not spin",
      }, caller);
    }
    await callTool(env, "check_pincode", { pincode: "560001", pincode_words: "five six zero zero zero one" }, caller);
    const result = await callAction(env, item.name, { ...item.args, pincode: "560001" }, caller);
    assert.equal(result[item.resultField], item.outcome, item.name);
    const ticket = (await actor.tickets(caller)).find((candidate) => candidate.id === result.ticket_id);
    assert.equal(ticket?.area, area, item.name);
    assert.equal(ticket?.pincode, "560001", item.name);
  }
});

test("on-file area variants with the file pincode still create complaints and installations", async () => {
  const caller = "+919800000001";
  const cases = [
    {
      name: "create_complaint",
      resultField: "complaint_result",
      outcome: "created",
      args: complaintArgs({ area: "  NEAR FORUM-MALL / KORAMANGALA  " }),
    },
    {
      name: "register_installation",
      resultField: "installation_result",
      outcome: "registered",
      args: installationArgs({ area: "Koramangala" }),
    },
  ] as const;

  for (const item of cases) {
    const { env, actor } = fakeEnvironment();
    if (item.name === "create_complaint") {
      await lookup(env, {
        product_type: "fan",
        product: "Insight-G ceiling fan",
        problem: "It only hums and does not spin",
      }, caller);
    }
    const result = await callAction(env, item.name, { ...item.args, pincode: "560034" }, caller);
    assert.equal(result[item.resultField], item.outcome, item.name);
    const ticket = (await actor.tickets(caller)).find((candidate) => candidate.id === result.ticket_id);
    assert.equal(ticket?.pincode, "560034", item.name);
  }
});

test("pincode_unknown applies at a new area even if the file pincode is still supplied", async () => {
  const caller = "+919800000001";
  const area = "my mother's flat on M G Road, near the metro station";
  const cases = [
    { name: "create_complaint", resultField: "complaint_result", outcome: "created", args: complaintArgs({ area }) },
    { name: "register_installation", resultField: "installation_result", outcome: "registered", args: installationArgs({ area }) },
  ] as const;

  for (const item of cases) {
    const { env, actor } = fakeEnvironment();
    if (item.name === "create_complaint") {
      await lookup(env, {
        product_type: "fan",
        product: "Insight-G ceiling fan",
        problem: "It only hums and does not spin",
      }, caller);
    }
    const result = await callAction(env, item.name, {
      ...item.args,
      pincode: "560034",
      pincode_unknown: true,
    }, caller);
    assert.equal(result[item.resultField], item.outcome, item.name);
    assert.equal(result.address_to_confirm, "true", item.name);
    const ticket = (await actor.tickets(caller)).find((candidate) => candidate.id === result.ticket_id);
    assert.equal(ticket?.pincode, "111111", item.name);
    assert.equal(ticket?.address_to_confirm, true, item.name);
  }
});

test("a product lookup after an installation asks where the product was bought", async () => {
  const { env, actor } = fakeEnvironment();
  const caller = "+919800000002";
  await callTool(env, "check_pincode", { pincode: "560001", pincode_words: "five six zero zero zero one", first_name: "Ravi" }, caller);
  const registered = await callAction(env, "register_installation", installationArgs({ model: null }), caller);
  assert.equal(registered.installation_result, "registered");
  const afterInstallation = await actor.session("test-conversation");
  assert.equal(afterInstallation.purchase_channel, null);
  assert.equal(afterInstallation.whatsapp, null);

  const lookedUp = await lookup(env, {
    product_type: "water heater",
    product: "geyser",
    problem: "It is not heating",
  }, caller);
  assert.match(lookedUp.next, /where they bought it/i);
  const afterLookup = await actor.session("test-conversation");
  assert.equal(afterLookup.purchase_channel, null);
  assert.equal(afterLookup.whatsapp, null);
});

test("a second complaint for a different product creates a second ticket and asks where it was bought", async () => {
  const { env, actor } = fakeEnvironment();
  const caller = "+919800000001";
  await lookup(env, {
    product_type: "fan",
    product: "Insight-G ceiling fan",
    problem: "It only hums and does not spin",
  }, caller);
  const first = await callAction(env, "create_complaint", complaintArgs(), caller);
  assert.equal(first.complaint_result, "created");

  const secondLookup = await lookup(env, {
    product_type: "water heater",
    product: "geyser",
    problem: "It is not heating",
  }, caller);
  assert.match(secondLookup.next, /where they bought it/i);
  const second = await callAction(env, "create_complaint", complaintArgs({
    product_type: "water heater",
    product: "geyser",
    problem: "It is not heating",
    purchase_channel: "canteen",
    purchase_place_words: "CSD canteen",
    whatsapp: false,
  }), caller);
  assert.equal(second.complaint_result, "created");
  assert.notEqual(second.ticket_id, first.ticket_id);
  const tickets = await actor.tickets(caller);
  assert.equal(tickets.filter((ticket) => ticket.type === "complaint").length, 2);
  assert.deepEqual(new Set(tickets.map((ticket) => ticket.product.type)), new Set(["fan", "water heater"]));
  const progress = await actor.session("test-conversation");
  assert.equal(progress.purchase_channel, null);
  assert.equal(progress.whatsapp, null);
});

test("installation duplicates are per product and do not block a complaint of that product", async () => {
  const { env, actor } = fakeEnvironment();
  const caller = "+919800000004";
  const duplicate = await callAction(env, "register_installation", installationArgs({
    product: "Prime 1250 inverter",
    area: "Anna Nagar, Chennai",
    pincode: "600040",
    purchase_date: "last month",
  }), caller);
  assert.equal(duplicate.installation_result, "duplicate");
  assert.equal(duplicate.ticket_id, "VG-731604");
  assert.equal(duplicate.status_spoken, "Installation scheduled");
  assert.equal(duplicate.next_step, "wrap_up");
  assert.equal(duplicate.next, "Tell the caller an installation is already registered for this product, give its ticket number and status, then ask if they need anything else.");

  await lookup(env, {
    product_type: "inverter",
    product: "Prime 1250 inverter",
    problem: "The display is blank",
  }, caller);
  const complaint = await callAction(env, "create_complaint", complaintArgs({
    product_type: "inverter",
    product: "Prime 1250 inverter",
    problem: "The display is blank",
    area: "Anna Nagar, Chennai",
    pincode: "600040",
  }), caller);
  assert.equal(complaint.complaint_result, "created");
  assert.notEqual(complaint.ticket_id, duplicate.ticket_id);
  assert.equal((await actor.tickets(caller)).length, 2);
});

test("a duplicate complaint does not block installation and status lists both ticket types", async () => {
  const { env } = fakeEnvironment();
  const caller = "+919800000003";
  await lookup(env, {
    product_type: "stabiliser",
    product: "stabilizer",
    problem: "The output voltage is unstable",
  }, caller);
  const duplicate = await callAction(env, "create_complaint", complaintArgs({
    product_type: "stabiliser",
    product: "stabilizer",
    problem: "The output voltage is unstable",
    area: "Panampilly Nagar, Kochi",
    pincode: "682017",
  }), caller);
  assert.equal(duplicate.complaint_result, "duplicate");
  assert.equal(duplicate.ticket_id, "VG-482915");
  assert.equal(duplicate.status_spoken, "Technician assigned, but the visit is overdue");
  assert.equal(duplicate.next, "Tell the caller a complaint is already open for this product, give its ticket number and status, then ask if they need anything else.");
  assert.equal(duplicate.next.includes("charge note"), false);

  const installation = await callAction(env, "register_installation", installationArgs({
    product_type: "stabiliser",
    product: "stabiliser",
    area: "Panampilly Nagar, Kochi",
    pincode: "682017",
    purchase_channel: "canteen",
    purchase_place_words: "CSD canteen",
    whatsapp: false,
  }), caller);
  assert.equal(installation.installation_result, "registered");

  const status = await callTool(env, "get_ticket_status", { ticket_number: null }, caller);
  assert.equal(status.ticket_result, "several");
  assert.equal(status.ticket_count, 2);
  assert.deepEqual(status.tickets.map((ticket: Payload) => ticket.type_spoken), ["complaint", "installation"]);
  assert.equal(status.tickets[0].product_spoken, "V E I four hundred Plus stabiliser");
  assert.equal(status.tickets[1].visit_spoken, "");
  assert.equal(status.next, "Tell the caller how many tickets are on this number and list each one briefly: whether it is an installation or a complaint, and the product. Then ask which one they want the status of, and call get_ticket_status with that ticket number.");
});

test("different installation products create separate tickets and same-conversation retries are idempotent", async () => {
  const { env, actor } = fakeEnvironment();
  const caller = "+919800000002";
  await callTool(env, "check_pincode", { pincode: "560001", pincode_words: "five six zero zero zero one" }, caller);
  const fan = await callAction(env, "register_installation", installationArgs({
    product_type: "fan",
    product: "ceiling fan",
  }), caller);
  const repeated = await callAction(env, "register_installation", installationArgs({
    product_type: "fan",
    product: "ceiling fan",
  }), caller);
  const inverter = await callAction(env, "register_installation", installationArgs(), caller);
  assert.equal(repeated.installation_result, "registered");
  assert.equal(repeated.ticket_id, fan.ticket_id);
  assert.notEqual(inverter.ticket_id, fan.ticket_id);
  const installations = (await actor.tickets(caller)).filter((ticket) => ticket.type === "installation");
  assert.equal(installations.length, 2);
  assert.deepEqual(new Set(installations.map((ticket) => ticket.product.type)), new Set(["fan", "inverter"]));
});

test("a real installation system failure still returns error", async () => {
  const { env, actor } = fakeEnvironment();
  const caller = "+919800000002";
  await callTool(env, "check_pincode", { pincode: "560001", pincode_words: "five six zero zero zero one" }, caller);
  actor.registerInstallation = async () => { throw new Error("storage unavailable"); };
  const result = await callAction(env, "register_installation", installationArgs(), caller);
  assert.equal(result.installation_result, "error");
  assert.match(result.next, /service system is unavailable/);
  assert.equal(result.next_step, "log_and_close");
});

test("null and empty optional MCP arguments are treated as missing", async () => {
  const { env } = fakeEnvironment();
  const result = await lookup(env, {
    product_type: "inverter",
    product: "inverter",
    model: null,
    purchase_month: "",
    problem: "The display is blank",
  }, "+919800000004");
  assert.equal(result.product_route, "active");
  const status = await callTool(env, "get_ticket_status", { ticket_number: null }, "+919800000004");
  assert.equal(status.ticket_result, "found");
});

test("an unregistered caller with no tickets is told to call from their registered number", async () => {
  const { env } = fakeEnvironment();
  const caller = "+919811111111";
  const next = "Tell the caller that this phone number is not registered with V-Guard service, so there are no tickets to share on this call. Ask them to call again from the phone number they registered with, then say goodbye.";
  const withoutNumber = await callTool(env, "get_ticket_status", {}, caller);

  assert.equal(withoutNumber.ticket_result, "not_registered");
  assert.deepEqual(withoutNumber.tickets, []);
  assert.equal(withoutNumber.ticket_overdue, "false");
  assert.equal(withoutNumber.next, next);
  assert.equal(withoutNumber.next_step, "wrap_up");

  const withNumber = await callTool(env, "get_ticket_status", { ticket_number: "VG-000001" }, caller);
  assert.deepEqual(withNumber, withoutNumber);
});

test("an unregistered caller who created a complaint can retrieve its status", async () => {
  const { env } = fakeEnvironment();
  const caller = "+919811111111";
  await lookup(env, {
    product_type: "fan",
    product: "ceiling fan",
    problem: "It is humming",
  }, caller);
  await callTool(env, "check_pincode", { pincode: "560001", pincode_words: "five six zero zero zero one" }, caller);
  const created = await callAction(env, "create_complaint", complaintArgs({
    product: "ceiling fan",
    problem: "It is humming",
    area: "M G Road",
    pincode: "560001",
    pincode_unknown: null,
  }), caller);
  assert.equal(created.complaint_result, "created");

  const status = await callTool(env, "get_ticket_status", {}, caller);
  assert.equal(status.ticket_result, "found");
  assert.equal(status.tickets[0].ticket_id, created.ticket_id);
});

test("a registered caller with no tickets still receives none", async () => {
  const { env } = fakeEnvironment();
  const status = await callTool(env, "get_ticket_status", {}, "+919800000001");
  assert.equal(status.ticket_result, "none");
});

test("concurrent action retries return one ticket per product and request type", async () => {
  const { env, actor } = fakeEnvironment();
  const caller = "+919800000002";
  await lookup(env, {
    product_type: "fan",
    product: "ceiling fan",
    problem: "It is humming",
  }, caller);
  await callTool(env, "check_pincode", { pincode: "560001", pincode_words: "five six zero zero zero one" }, caller);
  const args = complaintArgs({
    product: "ceiling fan",
    problem: "It is humming",
    area: "M G Road",
    pincode: "560001",
  });
  const complaints = await Promise.all([
    callAction(env, "create_complaint", args, caller),
    callAction(env, "create_complaint", args, caller),
  ]);
  assert.deepEqual(complaints.map((result) => result.complaint_result), ["created", "created"]);
  assert.equal(complaints[0].ticket_id, complaints[1].ticket_id);

  const installArgs = installationArgs({ product_type: "fan", product: "ceiling fan" });
  const installations = await Promise.all([
    callAction(env, "register_installation", installArgs, caller),
    callAction(env, "register_installation", installArgs, caller),
  ]);
  assert.deepEqual(installations.map((result) => result.installation_result), ["registered", "registered"]);
  assert.equal(installations[0].ticket_id, installations[1].ticket_id);
  const tickets = await actor.tickets(caller);
  assert.equal(tickets.filter((ticket) => ticket.type === "complaint").length, 1);
  assert.equal(tickets.filter((ticket) => ticket.type === "installation").length, 1);
});

test("log_call requires and validates a reason type", async () => {
  const { env, actor } = fakeEnvironment();
  for (const args of [{ reason: "Caller needs help" }, { reason_type: "system_trouble", reason: "System failed" }]) {
    const result = await callAction(env, "log_call", args, "+919800000002");
    assert.equal(result.call_logged, "missing_details");
    assert.ok(result.missing.includes("reason_type"));
    assert.match(result.next, /reason type/);
    assert.doesNotMatch(result.next, /unavailable/);
  }
  assert.deepEqual(await actor.callLogs(), []);
});

test("overdue log_call is blocked without status and allowed after an overdue status", async () => {
  const { env, actor } = fakeEnvironment();
  const caller = "+919800000003";
  const conv = "overdue-guard";
  const args = { reason_type: "overdue_ticket", reason: "The visit is overdue" };
  const blocked = await callAction(env, "log_call", args, caller, conv);
  assert.equal(blocked.call_logged, "false");
  assert.equal(blocked.next, "Call get_ticket_status first to find the caller's ticket, then follow its next field.");
  assert.deepEqual(await actor.callLogs(), []);

  const status = await callTool(env, "get_ticket_status", {}, caller, conv);
  assert.equal(status.ticket_overdue, "true");
  const logged = await callAction(env, "log_call", args, caller, conv);
  assert.equal(logged.call_logged, "true");
  assert.equal(logged.next_step, "wrap_up");
  const logs = await actor.callLogs();
  assert.equal(logs.length, 1);
  assert.equal(logs[0].reason_type, "overdue_ticket");
});

test("log_call permanently stores every reason type and returns its exact next instruction", async () => {
  const { env, actor } = fakeEnvironment();
  const caller = "+919800000002";
  const cases = [{
    reason_type: "agent_request",
    next: "Tell the caller no agent is available right now, that the call is logged and someone from the service team will get back to them, then say goodbye.",
  }, {
    reason_type: "other_language",
    next: "Say sorry, you can only understand English and cannot help in Hindi or any other language. Tell the caller someone from the service team will call them back, then say goodbye.",
  }, {
    reason_type: "not_understood",
    next: "Tell the caller you are having trouble understanding them and that the call is logged, then say goodbye.",
  }, {
    reason_type: "overdue_ticket",
    next: "Apologise briefly, tell the caller the call is logged and someone from the service team will get back to them soon, then say goodbye.",
  }, {
    reason_type: "other",
    next: "Apologise briefly, tell the caller the call is logged and someone from the service team will get back to them soon, then say goodbye.",
  }] as const;

  for (const [index, item] of cases.entries()) {
    const reason = `Reason for ${item.reason_type}`;
    const itemCaller = item.reason_type === "overdue_ticket" ? "+919800000003" : caller;
    const conversation = index === 0 ? null : `conversation-${index}`;
    if (item.reason_type === "overdue_ticket") {
      await callTool(env, "get_ticket_status", {}, itemCaller, conversation!);
    }
    const result = await callAction(env, "log_call", {
      reason_type: item.reason_type,
      reason,
    }, itemCaller, conversation);
    assert.equal(result.call_logged, "true", item.reason_type);
    assert.equal(result.next_step, "wrap_up", item.reason_type);
    assert.equal(result.next, item.next, item.reason_type);
    if (item.reason_type === "other_language") {
      assert.match(result.next, /only understand English/);
      assert.match(result.next, /call them back/);
      assert.doesNotMatch(result.next, /agent/i);
    }
    if (index === 0) assert.equal(result.warning, "no conversation id");
  }

  const logs = await actor.callLogs();
  assert.equal(logs.length, cases.length);
  assert.equal(new Set(logs.map((entry) => entry.id)).size, cases.length);
  for (const [index, item] of cases.entries()) {
    const entry = logs[index];
    assert.ok(entry.id);
    assert.equal(entry.phone, item.reason_type === "overdue_ticket" ? "+919800000003" : caller);
    assert.equal(entry.conv_id, index === 0 ? "none" : `conversation-${index}`);
    assert.equal(entry.reason_type, item.reason_type);
    assert.equal(entry.reason, `Reason for ${item.reason_type}`);
    assert.ok(Number.isFinite(Date.parse(entry.created_at)));
  }
  const progress = await actor.session("conversation-4");
  assert.equal(progress.call_logged, true);
  assert.equal(progress.logged_reason, "Reason for other");

  await new Promise<void>((resolve) => setImmediate(resolve));
  const records = await actor.getCaptures("none", 10) as Payload[];
  const actionCapture = records.find((record) => record.kind === "action");
  assert.equal(actionCapture?.path, "/actions/log_call");
});

test("overdue status instructs the model to log the call without claiming it is logged", async () => {
  const { env } = fakeEnvironment();
  const status = await callTool(env, "get_ticket_status", {}, "+919800000003");
  assert.equal(status.ticket_overdue, "true");
  assert.equal(status.next_step, "log_and_close");
  assert.match(status.next, /call log_call/);
  assert.doesNotMatch(status.next, /the call is logged/);
});

test("every tool next string exercised in this suite avoids removed language", () => {
  assert.ok(nextStrings.length > 20);
  for (const next of nextStrings) assert.doesNotMatch(next, /SMS|slot|service executive|book_installation|request_human|get_slots|http|POST|https?:\/\/|www\./i);
});
