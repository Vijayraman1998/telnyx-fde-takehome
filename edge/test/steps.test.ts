import test from "node:test";
import assert from "node:assert/strict";
import { applyToolResult, emptyProgress, nextStep, type ProductRoute, type Progress } from "../src/steps";

const NOW = "2026-11-30T10:00:00.000Z";

function progressWithProduct(
  warranty: "active" | "expired" | "unknown" = "active",
  safety = false,
): Progress {
  return {
    ...emptyProgress(NOW),
    caller: "known",
    first_name: "Kavya",
    current_request: "complaint",
    product: {
      product_type: "fan",
      product_spoken: "Insight-G ceiling fan",
      route: (safety ? `safety_${warranty}` : warranty) as ProductRoute,
      safety,
      warranty,
    },
  };
}

test("caller profile and pincode outcomes route to the v4 conversation steps", () => {
  const initial = emptyProgress(NOW);
  assert.deepEqual(nextStep(initial, "get_caller_profile", {
    result: "known",
    next: "Greet Kavya and ask how you can help.",
  }), { next_step: "ask_need", next: "Greet Kavya and ask how you can help." });
  assert.equal(nextStep(initial, "get_caller_profile", { result: "new" }).next_step, "identify_caller");
  assert.equal(nextStep(initial, "get_caller_profile", { result: "error" }).next_step, "identify_caller");

  const serviceable = { pincode_serviceable: "true", next: "The area is covered." };
  assert.deepEqual(nextStep(initial, "check_pincode", serviceable), {
    next_step: "ask_need",
    next: "The area is covered.",
  });
  assert.deepEqual(nextStep(progressWithProduct(), "check_pincode", serviceable), {
    next_step: "ask_purchase_place",
    next: "The area is covered.",
  });
  assert.equal(nextStep({
    ...emptyProgress(NOW),
    current_request: "installation",
    purchase_channel: "store",
  }, "check_pincode", serviceable).next_step, "ask_whatsapp");
  assert.equal(nextStep(initial, "check_pincode", { pincode_serviceable: "false" }).next_step, "ask_need");
  assert.equal(nextStep(initial, "check_pincode", { pincode_serviceable: "error" }).next_step, "identify_caller");
});

test("every successful product lookup asks for the purchase place", () => {
  const initial = emptyProgress(NOW);
  for (const product_route of ["active", "expired", "unknown", "safety_active", "safety_expired", "safety_unknown"]) {
    const result = nextStep(initial, "lookup_product", { product_route, next: `Continue ${product_route}.` });
    assert.deepEqual(result, { next_step: "ask_purchase_place", next: `Continue ${product_route}.` });
  }
  assert.equal(nextStep(initial, "lookup_product", { product_route: "error" }).next_step, "identify_product");
});

test("complaint results map product guards, creation and duplicates correctly", () => {
  const initial = emptyProgress(NOW);
  const blocked = nextStep(initial, "create_complaint", {
    complaint_result: "blocked",
    reason: "product_lookup_required",
  });
  assert.equal(blocked.next_step, "identify_product");
  assert.match(blocked.next, /Look up this product/);

  const progress = progressWithProduct();
  assert.equal(nextStep(progress, "create_complaint", { complaint_result: "created" }).next_step, "wrap_up");
  assert.equal(nextStep(progress, "create_complaint", { complaint_result: "duplicate" }).next_step, "wrap_up");
  assert.equal(nextStep(progress, "create_complaint", { complaint_result: "error" }).next_step, "ask_whatsapp");
  assert.equal(nextStep(initial, "create_complaint", { complaint_result: "error" }).next_step, "identify_product");
});

test("installation results cover online close, registration, duplicate and pincode guard branches", () => {
  const initial = emptyProgress(NOW);
  const online = nextStep(initial, "register_installation", {
    installation_result: "online_order",
    next: "A technician will visit for the online order.",
  });
  assert.deepEqual(online, { next_step: "online_order_close", next: "A technician will visit for the online order." });
  assert.equal(nextStep(initial, "register_installation", { installation_result: "registered" }).next_step, "wrap_up");
  assert.equal(nextStep(initial, "register_installation", { installation_result: "duplicate" }).next_step, "wrap_up");
  const pincode = nextStep(initial, "register_installation", {
    installation_result: "error",
    reason: "pincode_not_checked",
    next: "Check the new pincode first.",
  });
  assert.deepEqual(pincode, { next_step: "installation_details", next: "Check the new pincode first." });
  assert.equal(nextStep({
    ...initial,
    current_request: "installation",
    purchase_channel: "store",
    whatsapp: true,
  }, "register_installation", { installation_result: "error" }).next_step, "register_installation");
});

test("missing_details routes to the first missing field and never to system close", () => {
  const initial = emptyProgress(NOW);
  const installation = {
    ...initial,
    current_request: "installation",
    purchase_channel: "store",
  } satisfies Progress;
  const cases = [
    { missing: ["whatsapp", "pincode"], next_step: "ask_whatsapp" },
    { missing: ["purchase_channel", "whatsapp"], next_step: "ask_purchase_place" },
    { missing: ["purchase_date"], next_step: "installation_details" },
    { missing: ["area"], next_step: "installation_details" },
    { missing: ["pincode"], next_step: "installation_details" },
    { missing: ["pincode_unknown_words"], next_step: "installation_details" },
    { missing: ["product"], next_step: "installation_details" },
  ] as const;
  for (const item of cases) {
    const step = nextStep(installation, "register_installation", {
      installation_result: "missing_details",
      missing: item.missing,
      next: "Some details are missing. Ask only for those.",
    });
    assert.equal(step.next_step, item.next_step);
    assert.notEqual(step.next_step, "log_and_close");
  }

  assert.equal(nextStep(progressWithProduct(), "create_complaint", {
    complaint_result: "missing_details",
    missing: ["pincode"],
  }).next_step, "identify_product");
  assert.equal(nextStep(progressWithProduct(), "create_complaint", {
    complaint_result: "missing_details",
    missing: ["pincode_unknown_words"],
  }).next_step, "identify_product");
  assert.equal(nextStep(initial, "lookup_product", {
    product_route: "missing_details",
    missing: ["problem"],
  }).next_step, "identify_product");
  assert.equal(nextStep(initial, "check_pincode", {
    pincode_serviceable: "missing_details",
    missing: ["pincode"],
  }).next_step, "identify_caller");
});

test("ticket and call-log outcomes retain their close and wrap-up routing", () => {
  const initial = emptyProgress(NOW);
  assert.equal(nextStep(initial, "get_ticket_status", { ticket_result: "found" }).next_step, "give_status");
  assert.equal(nextStep(initial, "get_ticket_status", { ticket_result: "several" }).next_step, "give_status");
  assert.equal(nextStep(initial, "get_ticket_status", { ticket_result: "none" }).next_step, "give_status");
  assert.deepEqual(nextStep(initial, "get_ticket_status", {
    ticket_result: "not_registered",
    next: "Call again from the registered number, then say goodbye.",
  }), { next_step: "wrap_up", next: "Call again from the registered number, then say goodbye." });
  const overdue = nextStep(initial, "get_ticket_status", {
    ticket_result: "found",
    ticket_overdue: "true",
    next: "The call is logged and the service team will get back.",
  });
  assert.deepEqual(overdue, { next_step: "log_and_close", next: "The call is logged and the service team will get back." });

  assert.equal(nextStep(initial, "log_call", { call_logged: "true" }).next_step, "wrap_up");
  assert.equal(nextStep(initial, "log_call", { call_logged: "error" }).next_step, "log_and_close");
  assert.equal(nextStep(initial, "lookup_product", {
    product_route: "error",
    next: "Apologise that the service system is unavailable and suggest calling again in a few minutes; offer to log the call.",
  }).next_step, "log_and_close");
});

test("fallback routing uses purchase channel and WhatsApp instead of removed scheduling steps", () => {
  const initial = emptyProgress(NOW);
  assert.equal(nextStep(initial, "unknown", {}).next_step, "identify_caller");
  assert.equal(nextStep({ ...initial, caller: "known" }, "unknown", {}).next_step, "ask_need");
  assert.equal(nextStep({ ...initial, current_request: "installation" }, "unknown", {}).next_step, "ask_purchase_place");
  assert.equal(nextStep({
    ...initial,
    current_request: "installation",
    purchase_channel: "online",
  }, "unknown", {}).next_step, "online_order_close");
  assert.equal(nextStep({
    ...initial,
    current_request: "installation",
    purchase_channel: "store",
  }, "unknown", {}).next_step, "ask_whatsapp");
  assert.equal(nextStep({
    ...initial,
    current_request: "installation",
    purchase_channel: "store",
    whatsapp: false,
  }, "unknown", {}).next_step, "register_installation");
  assert.equal(nextStep(progressWithProduct(), "unknown", {}).next_step, "ask_purchase_place");
  assert.equal(nextStep({ ...progressWithProduct(), purchase_channel: "store" }, "unknown", {}).next_step, "ask_whatsapp");
});

test("applyToolResult keeps product, ticket and logged-call progress and clears completed-request purchase details", () => {
  let progress = emptyProgress(NOW);
  const original = progress;
  progress = applyToolResult(progress, "get_caller_profile", { result: "known", first_name: "Kavya" });
  assert.equal(original.caller, "unknown");
  assert.equal(progress.caller, "known");
  assert.equal(progress.first_name, "Kavya");

  progress = applyToolResult(progress, "lookup_product", {
    product_route: "safety_expired",
    product_spoken: "Pebble Shine fifteen litre water heater",
    safety_issue: "true",
    warranty_status: "expired",
  }, { product_type: "water heater" });
  assert.deepEqual(progress.product, {
    product_type: "water heater",
    product_spoken: "Pebble Shine fifteen litre water heater",
    route: "safety_expired",
    safety: true,
    warranty: "expired",
  });
  assert.equal(progress.current_request, "complaint");

  progress = applyToolResult(progress, "create_complaint", {
    complaint_result: "created",
    ticket_id: "VG-123456",
    ticket_spoken: "spoken complaint",
  }, { purchase_channel: "canteen", whatsapp: false });
  assert.equal(progress.current_request, "none");
  assert.equal(progress.purchase_channel, null);
  assert.equal(progress.whatsapp, null);
  assert.deepEqual(progress.complaint, { ticket_id: "VG-123456", ticket_spoken: "spoken complaint" });

  progress = applyToolResult(progress, "register_installation", {
    installation_result: "registered",
    ticket_id: "VG-654321",
    ticket_spoken: "spoken installation",
  }, { purchase_channel: "store", whatsapp: true });
  assert.equal(progress.current_request, "none");
  assert.equal(progress.purchase_channel, null);
  assert.equal(progress.whatsapp, null);
  assert.deepEqual(progress.installation, { ticket_id: "VG-654321", ticket_spoken: "spoken installation" });

  progress = applyToolResult(progress, "log_call", { call_logged: "true" }, { reason: "Another language requested" });
  assert.equal(progress.call_logged, true);
  assert.equal(progress.logged_reason, "Another language requested");
  assert.equal(progress.updated_at, NOW);
});

test("online orders clear the active request without creating installation ticket progress", () => {
  const progress = applyToolResult(emptyProgress(NOW), "register_installation", {
    installation_result: "online_order",
    ticket_id: "",
  }, { purchase_channel: "online", whatsapp: true });
  assert.equal(progress.current_request, "none");
  assert.equal(progress.installation, null);
  assert.equal(progress.purchase_channel, null);
  assert.equal(progress.whatsapp, null);
});

test("a new complaint lookup clears stale purchase details but an active complaint keeps them", () => {
  const stale = {
    ...emptyProgress(NOW),
    purchase_channel: "store",
    whatsapp: true,
  } satisfies Progress;
  let progress = applyToolResult(stale, "lookup_product", {
    product_route: "active",
    product_spoken: "geyser",
    warranty_status: "active",
  }, { product_type: "water heater" });
  assert.equal(progress.current_request, "complaint");
  assert.equal(progress.purchase_channel, null);
  assert.equal(progress.whatsapp, null);

  progress = applyToolResult(progress, "lookup_product", {
    product_route: "active",
    product_spoken: "geyser",
    warranty_status: "active",
  }, { product_type: "water heater", purchase_channel: "canteen" });
  progress = { ...progress, purchase_channel: "canteen", whatsapp: false };
  const repeated = applyToolResult(progress, "lookup_product", {
    product_route: "active",
    product_spoken: "geyser",
    warranty_status: "active",
  }, { product_type: "water heater" });
  assert.equal(repeated.purchase_channel, "canteen");
  assert.equal(repeated.whatsapp, false);
});

for (const outcome of ["created", "duplicate"] as const) {
  test(`${outcome} complaints clear purchase-channel and WhatsApp details`, () => {
    const progress = applyToolResult({
      ...progressWithProduct(),
      purchase_channel: "store",
      whatsapp: true,
    }, "create_complaint", {
      complaint_result: outcome,
      ticket_id: "VG-123456",
    }, { purchase_channel: "store", whatsapp: true });
    assert.equal(progress.current_request, "none");
    assert.equal(progress.purchase_channel, null);
    assert.equal(progress.whatsapp, null);
  });
}

for (const outcome of ["registered", "duplicate", "online_order"] as const) {
  test(`${outcome} installations clear purchase-channel and WhatsApp details`, () => {
    const progress = applyToolResult({
      ...emptyProgress(NOW),
      current_request: "installation",
      purchase_channel: outcome === "online_order" ? "online" : "store",
      whatsapp: true,
    }, "register_installation", {
      installation_result: outcome,
      ticket_id: outcome === "online_order" ? "" : "VG-654321",
    }, { purchase_channel: outcome === "online_order" ? "online" : "store", whatsapp: true });
    assert.equal(progress.current_request, "none");
    assert.equal(progress.purchase_channel, null);
    assert.equal(progress.whatsapp, null);
  });
}
