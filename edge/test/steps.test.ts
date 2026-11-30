import test from "node:test";
import assert from "node:assert/strict";
import {
  applyToolResult,
  emptyProgress,
  nextStep,
  type ProductRoute,
  type Progress,
} from "../src/steps";

const NOW = "2026-11-30T10:00:00.000Z";

function progressWithProduct(
  warranty: "active" | "expired" | "unknown" = "active",
  safety = false,
): Progress {
  return {
    ...emptyProgress(NOW),
    caller: "known",
    first_name: "Priya",
    current_request: "complaint",
    product: {
      product_spoken: "Pebble Shine fifteen litre water heater",
      route: (safety ? `safety_${warranty}` : warranty) as ProductRoute,
      safety,
      warranty,
      visit_charge_spoken: "four hundred and fifty rupees",
    },
  };
}

test("nextStep handles known, new and invalid caller profile branches", () => {
  const initial = emptyProgress(NOW);
  assert.deepEqual(nextStep(initial, "get_caller_profile", {
    result: "known",
    next: "Greet Priya and ask how you can help.",
  }), { next_step: "ask_need", next: "Greet Priya and ask how you can help." });

  assert.equal(nextStep(initial, "get_caller_profile", { result: "new" }).next_step, "identify_caller");
  assert.equal(nextStep(initial, "get_caller_profile", { result: "error" }).next_step, "identify_caller");
});

test("nextStep handles all pincode branches and preserves complaint progress", () => {
  const initial = emptyProgress(NOW);
  const serviceable = { pincode_serviceable: "true", next: "The area is covered." };
  assert.deepEqual(nextStep(initial, "check_pincode", serviceable), {
    next_step: "ask_need",
    next: "The area is covered.",
  });
  assert.equal(nextStep(progressWithProduct(), "check_pincode", serviceable).next_step, "confirm_and_register");
  assert.deepEqual(nextStep({
    ...progressWithProduct(),
    current_request: "installation",
  }, "check_pincode", serviceable), {
    next_step: "offer_slots",
    next: "Tell the caller the area is covered, then call get_slots with visit_place_confirmed true and the product.",
  });
  assert.equal(nextStep(initial, "check_pincode", { pincode_serviceable: "false" }).next_step, "ask_need");
  assert.equal(nextStep(initial, "check_pincode", { pincode_serviceable: "error" }).next_step, "identify_caller");
  assert.equal(nextStep(progressWithProduct(), "check_pincode", { pincode_serviceable: "error" }).next_step, "confirm_and_register");
});

test("lookup_product safety and active branches return the required instructions", () => {
  const initial = emptyProgress(NOW);
  const safety = nextStep(initial, "lookup_product", {
    product_route: "safety_expired",
    safety_issue: "true",
  });
  assert.equal(safety.next_step, "safety_warning");
  assert.equal(
    safety.next,
    "Tell the caller, in your own words, to switch the product off at the wall socket and not touch it until a technician has checked it. Then explain the visit charge if there is one, and confirm the visit area before registering the complaint.",
  );

  const active = nextStep(initial, "lookup_product", { product_route: "active", safety_issue: "false" });
  assert.equal(active.next_step, "confirm_and_register");
  assert.equal(
    active.next,
    "Tell the caller the visit is covered by warranty, confirm where the technician should visit, sum up product, problem and area, and wait for a clear yes.",
  );
});

test("lookup_product expired, unknown and invalid branches use their own steps", () => {
  const initial = emptyProgress(NOW);
  assert.equal(nextStep(initial, "lookup_product", { product_route: "expired" }).next_step, "explain_charges");
  assert.equal(nextStep(initial, "lookup_product", { product_route: "unknown" }).next_step, "explain_charges");
  assert.equal(nextStep(initial, "lookup_product", { product_route: "error" }).next_step, "identify_product");
});

test("get_slots returns confirm_and_book only when slots were offered", () => {
  const initial = emptyProgress(NOW);
  assert.deepEqual(nextStep(initial, "get_slots", {
    booking_result: "duplicate",
    next: "Tell the caller about the existing installation.",
  }), { next_step: "wrap_up", next: "Tell the caller about the existing installation." });
  const result = nextStep(initial, "get_slots", {
    slots: [{ slot_id: "slot-1", spoken: "tomorrow morning" }],
  });
  assert.equal(result.next_step, "confirm_and_book");
  assert.match(result.next, /Offer up to three slots/);
  assert.equal(nextStep(initial, "get_slots", { slots: [] }).next_step, "log_and_close");
  const unconfirmed = nextStep(initial, "get_slots", {
    slots: [],
    booking_result: "place_not_confirmed",
    next: "Confirm where the technician should visit.",
  });
  assert.deepEqual(unconfirmed, {
    next_step: "confirm_place",
    next: "Confirm where the technician should visit.",
  });
  const invalid = nextStep(initial, "get_slots", {
    slots: [],
    booking_result: "error",
    next: "Collect a valid six-digit visit pincode if the caller is providing one, then retry get_slots.",
  });
  assert.equal(invalid.next_step, "installation_details");
  assert.equal(invalid.next, "Collect a valid six-digit visit pincode if the caller is providing one, then retry get_slots.");
});

test("create_complaint returns a distinct instruction for every guard branch", () => {
  const initial = emptyProgress(NOW);
  const noProduct = nextStep(initial, "create_complaint", {
    complaint_result: "blocked",
    reason: "product_lookup_required",
  });
  assert.equal(noProduct.next_step, "identify_product");
  assert.match(noProduct.next, /Look up the product/);

  const charge = nextStep(progressWithProduct("expired"), "create_complaint", {
    complaint_result: "blocked",
    reason: "charges_not_accepted",
  });
  assert.equal(charge.next_step, "explain_charges");
  assert.match(charge.next, /Explain the visit charge/);

  const confirmation = nextStep(progressWithProduct(), "create_complaint", {
    complaint_result: "blocked",
    reason: "caller_confirmation_required",
  });
  assert.equal(confirmation.next_step, "confirm_and_register");
  assert.match(confirmation.next, /wait for a clear yes/);
});

test("create_complaint created, duplicate and error branches route correctly", () => {
  const progress = progressWithProduct();
  assert.equal(nextStep(progress, "create_complaint", { complaint_result: "created" }).next_step, "wrap_up");
  assert.equal(nextStep(progress, "create_complaint", { complaint_result: "duplicate" }).next_step, "wrap_up");
  assert.equal(nextStep(progress, "create_complaint", { complaint_result: "error" }).next_step, "confirm_and_register");
  assert.equal(nextStep(emptyProgress(NOW), "create_complaint", { complaint_result: "error" }).next_step, "identify_product");
});

test("book_installation handles guards, success, slot contention and validation", () => {
  const initial = emptyProgress(NOW);
  assert.equal(nextStep(initial, "book_installation", {
    booking_result: "blocked",
    reason: "slot_not_offered",
  }).next_step, "offer_slots");
  assert.equal(nextStep(initial, "book_installation", {
    booking_result: "blocked",
    reason: "caller_confirmation_required",
  }).next_step, "confirm_and_book");
  assert.deepEqual(nextStep(initial, "book_installation", {
    booking_result: "pincode_not_checked",
    next: "Read the visit pincode back digit by digit and call check_pincode before booking.",
  }), {
    next_step: "confirm_place",
    next: "Read the visit pincode back digit by digit and call check_pincode before booking.",
  });
  assert.equal(nextStep(initial, "book_installation", { booking_result: "booked" }).next_step, "wrap_up");
  assert.deepEqual(nextStep(initial, "book_installation", {
    booking_result: "duplicate",
    next: "Tell the caller about the existing installation.",
  }), { next_step: "wrap_up", next: "Tell the caller about the existing installation." });
  const contention = nextStep(initial, "book_installation", {
    booking_result: "slot_taken",
    other_slots: [{ slot_id: "slot-new" }],
  });
  assert.equal(contention.next_step, "offer_slots");
  assert.match(contention.next, /call get_slots again/);
  assert.match(contention.next, /only the newly returned slots/);
  const unavailable = nextStep(initial, "book_installation", {
    booking_result: "slot_taken",
    other_slots: [],
  });
  assert.equal(unavailable.next_step, "log_and_close");
  assert.match(unavailable.next, /log the call so someone gets back to the caller/);
  assert.equal(nextStep(initial, "book_installation", { booking_result: "error" }).next_step, "offer_slots");
  assert.equal(nextStep({ ...initial, slots_offered: ["slot-1"] }, "book_installation", {
    booking_result: "error",
  }).next_step, "confirm_and_book");
});

test("get_ticket_status handles normal, multiple, missing, overdue and invalid results", () => {
  const initial = emptyProgress(NOW);
  assert.equal(nextStep(initial, "get_ticket_status", { ticket_result: "found" }).next_step, "give_status");
  assert.equal(nextStep(initial, "get_ticket_status", { ticket_result: "several" }).next_step, "give_status");
  assert.equal(nextStep(initial, "get_ticket_status", { ticket_result: "none" }).next_step, "give_status");
  const overdue = nextStep(initial, "get_ticket_status", {
    ticket_result: "found",
    ticket_overdue: "true",
  });
  assert.equal(overdue.next_step, "log_and_close");
  assert.equal(
    overdue.next,
    "Apologise that the ticket is overdue, give the returned status and visit window, and tell the caller you will log the call so someone gets back to them.",
  );
  assert.equal(nextStep(initial, "get_ticket_status", { ticket_result: "error" }).next_step, "give_status");
});

test("request_human and system errors use their logging and wrap-up branches", () => {
  const initial = emptyProgress(NOW);
  const logged = nextStep(initial, "request_human", { human_route: "logged" });
  assert.equal(logged.next_step, "wrap_up");
  assert.match(logged.next, /call has been logged so someone gets back/);

  const invalid = nextStep(initial, "request_human", { human_route: "error" });
  assert.equal(invalid.next_step, "log_and_close");
  assert.match(invalid.next, /call can be logged and someone gets back/);

  const system = nextStep(initial, "lookup_product", {
    product_route: "error",
    next: "Apologise that the service system is unavailable and suggest calling again in a few minutes; offer to log the call so someone gets back to the caller.",
  });
  assert.equal(system.next_step, "log_and_close");
  assert.match(system.next, /log the call so someone gets back/);
});

test("nextStep fallback covers unknown tools at each broad progress stage", () => {
  assert.equal(nextStep(emptyProgress(NOW), "unknown", { result: "error" }).next_step, "identify_caller");
  assert.equal(nextStep({ ...emptyProgress(NOW), caller: "known" }, "unknown", {}).next_step, "ask_need");
  assert.equal(nextStep({ ...emptyProgress(NOW), current_request: "installation", slots_offered: ["slot-1"] }, "unknown", {}).next_step, "confirm_and_book");
  assert.equal(nextStep({ ...progressWithProduct(), current_request: "none" }, "unknown", {}).next_step, "ask_need");
  assert.equal(nextStep(progressWithProduct(), "unknown", {}).next_step, "confirm_and_register");
  assert.equal(nextStep(progressWithProduct("expired"), "unknown", {}).next_step, "explain_charges");
  assert.equal(nextStep(progressWithProduct("active", true), "unknown", {}).next_step, "safety_warning");
  assert.equal(nextStep({ ...emptyProgress(NOW), complaint: {
    ticket_id: "VG-123456",
    ticket_spoken: "spoken",
    visit_spoken: "visit",
  } }, "unknown", {}).next_step, "wrap_up");
});

test("applyToolResult updates all typed progress fields without mutating the prior session", () => {
  let progress = emptyProgress(NOW);
  const original = progress;
  progress = applyToolResult(progress, "get_caller_profile", { result: "known", first_name: "Priya" });
  assert.equal(original.caller, "unknown");
  assert.equal(progress.caller, "known");
  assert.equal(progress.first_name, "Priya");

  progress = applyToolResult(progress, "check_pincode", {
    pincode_serviceable: "true",
    area_spoken: "Koramangala, Bengaluru",
    customer_first_name: "Priya",
  }, { pincode: "560034" });
  assert.equal(progress.pincode_ok, true);
  assert.equal(progress.checked_pincode, "560034");
  assert.equal(progress.area_spoken, "Koramangala, Bengaluru");

  progress = applyToolResult(progress, "lookup_product", {
    product_route: "safety_expired",
    product_spoken: "Pebble Shine fifteen litre water heater",
    safety_issue: "true",
    visit_charge_spoken: "four hundred and fifty rupees",
  });
  assert.deepEqual(progress.product, {
    product_spoken: "Pebble Shine fifteen litre water heater",
    route: "safety_expired",
    safety: true,
    warranty: "expired",
    visit_charge_spoken: "four hundred and fifty rupees",
  });
  assert.equal(progress.current_request, "complaint");

  progress = applyToolResult(progress, "get_slots", { slots: [{ slot_id: "slot-1" }, { slot_id: "slot-2" }] });
  assert.deepEqual(progress.slots_offered, ["slot-1", "slot-2"]);
  assert.equal(progress.current_request, "installation");

  const ticket = { ticket_id: "VG-123456", ticket_spoken: "spoken ticket", visit_spoken: "spoken visit" };
  progress = applyToolResult(progress, "create_complaint", { complaint_result: "created", ...ticket });
  assert.equal(progress.current_request, "none");
  progress = applyToolResult(progress, "book_installation", { booking_result: "booked", ...ticket });
  assert.equal(progress.current_request, "none");
  progress = applyToolResult(
    progress,
    "request_human",
    { human_route: "logged" },
    { reason: "The caller needs help in another language" },
  );
  assert.deepEqual(progress.complaint, ticket);
  assert.deepEqual(progress.booking, ticket);
  assert.equal(progress.human_route, "logged");
  assert.equal(progress.logged_reason, "The caller needs help in another language");
  assert.equal(progress.updated_at, NOW);
});

test("current_request tracks every lookup and slot attempt and drives fallback routing", () => {
  const initial = emptyProgress(NOW);
  for (const result of [{ product_route: "error" }, { product_route: "active" }]) {
    assert.equal(applyToolResult(initial, "lookup_product", result).current_request, "complaint");
  }
  for (const result of [
    { booking_result: "error", slots: [] },
    { booking_result: "place_not_confirmed", slots: [] },
    { booking_result: "duplicate", slots: [] },
  ]) {
    assert.equal(applyToolResult(initial, "get_slots", result).current_request, "installation");
  }

  assert.equal(nextStep({ ...initial, current_request: "installation" }, "unknown", {}).next_step, "offer_slots");
  assert.equal(nextStep({ ...initial, current_request: "complaint" }, "unknown", {}).next_step, "identify_product");
});
