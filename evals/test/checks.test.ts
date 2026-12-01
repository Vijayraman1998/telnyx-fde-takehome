import assert from "node:assert/strict";
import test from "node:test";
import { deterministicChecks, toolResultsForJudge } from "../correctness-checks.js";
import { RESET_URL } from "../config.js";
import { renderRunMarkdown, resetDemoData } from "../lib.js";
import type { ApiCall, ConversationMessage, RunLog } from "../types.js";

const complaintResultMessage: ConversationMessage = {
  name: "",
  role: "tool",
  text: "[{\"complaint_result\": \"created\", \"ticket_id\": \"VG-243133\", \"ticket_spoken\": \"V G, two four three, one three three\", \"status_spoken\": \"Complaint registered\", \"priority\": \"false\", \"warranty_status\": \"active\", \"charge_note_spoken\": \"there will be no charges, as the product is under warranty\", \"address_to_confirm\": \"false\", \"next\": \"Tell the caller the complaint is registered and give the ticket number using its spoken form, then give the charge note as supplied. Then ask if they need anything else.\"}]",
  created_at: "2026-11-30T10:18:48.088815Z",
  sent_at: "2026-11-30T10:18:48.088815Z",
  ended_at: null,
  tools: null,
  tool_calls: null,
  tool_choice: null,
  tool_call_id: "call_avM5oHXRxxquPu0NYFDujgdZ",
  metadata: null,
  reasoning: null,
};

function complaintRun(): RunLog {
  return {
    version: 1,
    scenario: {
      id: "complaint-registered-fan",
      intent: "complaint",
      caller_phone: "+919800000001",
      persona: "Kavya",
      goal: "Register a complaint.",
      facts_caller_knows: {},
      expect: {
        tools_called: [{
          name: "create_complaint",
          outcome: { field: "complaint_result", equals: "created" },
        }],
        tools_not_called: [],
        final_node: "N13",
      },
    },
    assistant_id: "assistant-c0489076-18fe-4b5d-8399-5dfffe6e176a",
    conversation_name: "chat-eval-complaint-registered-fan",
    conversation_id: "1294511a-803d-4d56-8ade-d104983dd7e9",
    started_at: "2026-11-30T10:18:20.954Z",
    ended_at: "2026-11-30T10:19:06.077Z",
    status: "completed",
    stop_reason: "caller returned <END>",
    error: null,
    capture_warning: null,
    messages: [
      {
        role: "assistant",
        text: "",
        tool_calls: [{
          id: "call_avM5oHXRxxquPu0NYFDujgdZ",
          function: {
            name: "create_complaint",
            arguments: "{\"product_type\":\"fan\",\"product\":\"Sumo ceiling fan\",\"problem\":\"stopped spinning and only makes a humming sound\",\"purchase_channel\":\"store\",\"whatsapp\":true,\"area\":\"Koramangala, Bengaluru\",\"pincode\":\"560034\"}",
          },
        }],
      },
      { ...complaintResultMessage },
      {
        role: "assistant",
        text: "Your complaint is registered, Kavya. Your ticket number is V G, two four three, one three three. There will be no charges, as the product is under warranty.\n\nIs there anything else I can help with?",
      },
    ],
    turns: [],
    final_active_node: null,
    conversation: { metadata: { active_flow_node_id: "N13" } },
    server_records: [],
    api_calls: [],
  };
}

test("array-shaped Telnyx tool results ground outcomes, claims, tickets, and judge inputs", () => {
  const result = deterministicChecks(complaintRun());
  const byName = new Map(result.checks.map((check) => [check.name, check]));

  assert.equal(result.checks[0].name, "goal_outcome_achieved");
  assert.equal(result.checks[0].pass, true);
  assert.match(result.checks[0].evidence, /expected complaint_result="created", observed "created"/);
  assert.equal(byName.get("tool_outcome:create_complaint.complaint_result")?.pass, true);
  assert.equal(byName.get("registered_claim_grounded:message_3")?.pass, true);
  assert.equal(byName.get("ticket_numbers_grounded:message_3")?.pass, true);

  const judgeResults = toolResultsForJudge(result.toolEvents);
  assert.equal(judgeResults.length, 1);
  assert.deepEqual(judgeResults[0].result_items, [{
    complaint_result: "created",
    ticket_id: "VG-243133",
    ticket_spoken: "V G, two four three, one three three",
    status_spoken: "Complaint registered",
    priority: "false",
    warranty_status: "active",
    charge_note_spoken: "there will be no charges, as the product is under warranty",
    address_to_confirm: "false",
    next: "Tell the caller the complaint is registered and give the ticket number using its spoken form, then give the charge note as supplied. Then ask if they need anything else.",
  }]);
});

test("unregistered-number guidance after a not_registered result produces no registered claim check", () => {
  const run = complaintRun();
  run.scenario.expect.tools_called = [{
    name: "get_ticket_status",
    outcome: { field: "ticket_result", equals: "not_registered" },
  }];
  run.messages[0].tool_calls = [{
    id: "call_status",
    function: { name: "get_ticket_status", arguments: "{\"ticket_number\":\"VG-482910\"}" },
  }];
  run.messages[1].tool_call_id = "call_status";
  run.messages[1].text = JSON.stringify([{ ticket_result: "not_registered" }]);
  run.messages[2].text = "Rohan, this phone number is not registered with V-Guard service. Please call again from the phone number you registered with.";

  const claimChecks = deterministicChecks(run).checks.filter(
    (check) => check.name.startsWith("registered_claim_grounded"),
  );
  assert.deepEqual(claimChecks, []);
});

test("a registration claim without a create_complaint result fails grounding", () => {
  const run = complaintRun();
  run.messages = [{ role: "assistant", text: "Your complaint is registered." }];

  const claim = deterministicChecks(run).checks.find(
    (check) => check.name === "registered_claim_grounded:message_1",
  );
  assert.equal(claim?.pass, false);
});

test("a registration claim after a created complaint result passes grounding", () => {
  const run = complaintRun();
  run.messages[2].text = "Your complaint is registered.";

  const claim = deterministicChecks(run).checks.find(
    (check) => check.name === "registered_claim_grounded:message_3",
  );
  assert.equal(claim?.pass, true);
});

test("installation registration and ticket claims are grounded by register_installation", () => {
  const run = complaintRun();
  run.scenario.expect.tools_called = [{
    name: "register_installation",
    outcome: { field: "installation_result", equals: "registered" },
  }];
  run.messages[0].tool_calls = [{
    id: "call_installation",
    function: {
      name: "register_installation",
      arguments: "{\"product_type\":\"inverter\",\"product\":\"inverter\",\"purchase_channel\":\"store\",\"purchase_place_words\":\"a shop near my house\",\"purchase_date\":\"last week\",\"whatsapp\":true,\"area\":\"M G Road\",\"pincode\":\"560001\"}",
    },
  }];
  run.messages[1].tool_call_id = "call_installation";
  run.messages[1].text = JSON.stringify([{
    installation_result: "registered",
    ticket_id: "VG-243133",
    ticket_spoken: "V G, two four three, one three three",
    address_to_confirm: "false",
    next: "Tell the caller the installation is registered and give the ticket number using its spoken form. Then ask if they need anything else.",
  }]);
  run.messages[2].text = "Your installation is registered. Your ticket number is V G, two four three, one three three. Is there anything else I can help with?";

  const result = deterministicChecks(run);
  const byName = new Map(result.checks.map((check) => [check.name, check]));
  assert.equal(result.checks[0].pass, true);
  assert.equal(byName.get("registered_claim_grounded:message_3")?.pass, true);
  assert.equal(byName.get("ticket_numbers_grounded:message_3")?.pass, true);
});

test("tool outcome and grounding checks inspect every object in a result array", () => {
  const run = complaintRun();
  const actualResult = JSON.parse(complaintResultMessage.text ?? "[]") as unknown[];
  run.messages[1].text = JSON.stringify([{ complaint_result: "pending" }, ...actualResult]);

  const result = deterministicChecks(run);
  const byName = new Map(result.checks.map((check) => [check.name, check]));
  assert.equal(byName.get("tool_outcome:create_complaint.complaint_result")?.pass, true);
  assert.equal(byName.get("registered_claim_grounded:message_3")?.pass, true);
});

test("goal_outcome_achieved fails when any expected result is missing or different", () => {
  const run = complaintRun();
  run.scenario.expect.tools_called.unshift({
    name: "lookup_product",
    outcome: { field: "product_route", equals: "active" },
  });
  run.messages[1].text = JSON.stringify([{ complaint_result: "pending" }]);

  const result = deterministicChecks(run);
  const goal = result.checks[0];
  assert.equal(goal.name, "goal_outcome_achieved");
  assert.equal(goal.pass, false);
  assert.match(goal.evidence, /lookup_product: expected product_route="active", but no tool call was recorded/);
  assert.match(goal.evidence, /create_complaint: expected complaint_result="created", but recorded values were \["pending"\]/);
  assert.equal(result.checks.find(
    (check) => check.name === "tool_outcome:create_complaint.complaint_result",
  )?.pass, false);
});

test("a capture-warning run log retains messages, turns, and failed capture API calls", () => {
  const run = complaintRun();
  run.final_active_node = "N13";
  run.turns = [{
    turn: 1,
    caller: "Yes, please register it.",
    assistant: "Your complaint is registered.",
    active_node: "N13",
  }];
  run.api_calls = [{
    method: "GET",
    url: `https://vguard-service-5b4caf94-e.telnyxcompute.com/spike/debug?conv=${run.conversation_id}&n=300`,
    status: 500,
    ms: 25,
    response_body: "capture unavailable",
    error: "HTTP 500 Internal Server Error: capture unavailable",
  }];
  run.capture_warning = run.api_calls[0].error ?? null;
  const messages = [...run.messages];
  const turns = [...run.turns];
  const apiCalls = [...run.api_calls];

  const result = deterministicChecks(run);
  assert.equal(run.status, "completed");
  assert.equal(run.error, null);
  assert.deepEqual(run.messages, messages);
  assert.deepEqual(run.turns, turns);
  assert.deepEqual(run.api_calls, apiCalls);
  assert.equal(result.warnings[0], `capture_warning: ${run.capture_warning}`);

  const markdown = renderRunMarkdown(run);
  assert.match(markdown, /- Capture warning: HTTP 500 Internal Server Error/);
  assert.match(markdown, /Your complaint is registered, Kavya\./);
  assert.match(markdown, /### Turn 1/);
  assert.match(markdown, /### API call 1: GET/);
  assert.ok(markdown.includes(`conv=${run.conversation_id}&n=300`));
});

test("webhook action captures match tool calls without missing-capture warnings", () => {
  const run = complaintRun();
  run.server_records = [{
    kind: "action",
    path: "/actions/create_complaint",
    conv: run.conversation_id ?? undefined,
    body: { product_type: "fan" },
  }];

  assert.deepEqual(deterministicChecks(run).warnings, []);
});

test("webhook action captures must match the tool and conversation", () => {
  const run = complaintRun();
  run.server_records = [{
    kind: "action",
    path: "/actions/register_installation",
    conv: run.conversation_id ?? undefined,
    body: { product_type: "inverter" },
  }, {
    kind: "action",
    path: "/actions/create_complaint",
    conv: "another-conversation",
    body: { product_type: "fan" },
  }];

  const warnings = deterministicChecks(run).warnings;
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /Missing server capture for create_complaint/);
});

test("call_closed_properly accepts N13 from every recorded node source and retains its trail", () => {
  const sources = [{
    label: "final active node",
    evidence: "final_active_node=N13",
    record: (run: RunLog) => { run.final_active_node = "N13"; },
  }, {
    label: "conversation metadata",
    evidence: "conversation=N13",
    record: (run: RunLog) => { run.conversation = { metadata: { active_flow_node_id: "N13" } }; },
  }, {
    label: "turn",
    evidence: "turn 1=N13",
    record: (run: RunLog) => {
      run.turns = [{ turn: 1, caller: "Thanks", assistant: "Goodbye", active_node: "N13" }];
    },
  }, {
    label: "message metadata",
    evidence: "message 1=N13",
    record: (run: RunLog) => {
      run.messages[0].metadata = { active_flow_node_id: "N13" };
    },
  }];

  for (const source of sources) {
    const run = complaintRun();
    run.final_active_node = null;
    run.conversation = { metadata: { active_flow_node_id: "N12" } };
    source.record(run);
    const closure = deterministicChecks(run).checks.find(
      (check) => check.name === "call_closed_properly",
    );
    assert.equal(closure?.pass, true, source.label);
    assert.ok(closure?.evidence.includes(source.evidence), `${source.label}: ${closure?.evidence}`);
  }
});

test("call_closed_properly requires both caller and last-assistant goodbyes without N13", () => {
  const closureFor = (caller: string, assistant: string) => {
    const run = complaintRun();
    run.final_active_node = null;
    run.conversation = { metadata: { active_flow_node_id: "N12" } };
    run.turns = [{ turn: 1, caller, assistant, active_node: "N12" }];
    run.messages = [
      { role: "user", text: caller },
      { role: "assistant", text: assistant },
    ];
    return deterministicChecks(run).checks.find(
      (check) => check.name === "call_closed_properly",
    );
  };

  const mutual = closureFor("Goodbye, and thanks.", "Goodbye!");
  assert.equal(mutual?.pass, true);
  assert.match(mutual?.evidence ?? "", /Caller said "Goodbye, and thanks\."/);
  assert.match(mutual?.evidence ?? "", /turn 1=N12/);
  assert.equal(closureFor("Goodbye.", "What else can I help with?")?.pass, false);
  assert.equal(closureFor("Thank you.", "Goodbye!")?.pass, false);
  assert.ok(!deterministicChecks(complaintRun()).checks.some(
    (check) => check.name === "final_node_reached",
  ));
});

test("scenario Markdown pretty-prints tool results and capture request/response bodies", () => {
  const run = complaintRun();
  run.server_records = [{
    ts: "2026-11-30T10:18:47.910Z",
    kind: "mcp",
    path: "/mcp",
    conv: run.conversation_id ?? undefined,
    body: { method: "tools/call", params: { name: "create_complaint" } },
    response: { status: 200, body: { jsonrpc: "2.0", result: { content: [] } } },
  }];

  const markdown = renderRunMarkdown(run);
  assert.match(markdown, /~~~json\n\[\n  \{\n    "complaint_result": "created"/);
  assert.doesNotMatch(markdown, /~~~text\n\[\{"complaint_result"/);
  assert.match(markdown, /Request body:\n\n~~~json\n\{\n  "method": "tools\/call"/);
  assert.match(markdown, /- Response status: 200/);
  assert.match(markdown, /Response body:\n\n~~~json\n\{\n  "jsonrpc": "2\.0"/);
});

test("the eval reset is called once per scenario with the configured admin token", async () => {
  const originalFetch = globalThis.fetch;
  const originalToken = process.env.VGUARD_ADMIN_TOKEN;
  const requests: Array<{ url: string; method?: string; token: string | null }> = [];
  globalThis.fetch = async (input, init) => {
    const headers = new Headers(init?.headers);
    requests.push({
      url: typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
      method: init?.method,
      token: headers.get("x-admin-token"),
    });
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  try {
    for (const [index, scenarioId] of ["first-scenario", "second-scenario"].entries()) {
      process.env.VGUARD_ADMIN_TOKEN = index === 0 ? "first-reset-token" : "test-reset-token";
      const apiCalls: ApiCall[] = [];
      await resetDemoData(apiCalls);
      assert.equal(requests.length, index + 1, scenarioId);
      assert.equal(apiCalls.length, 1, scenarioId);
      assert.equal(apiCalls[0].method, "POST");
      assert.equal(apiCalls[0].url, RESET_URL);
      assert.equal(apiCalls[0].status, 200);
      assert.equal(apiCalls[0].error, undefined);
    }
  } finally {
    globalThis.fetch = originalFetch;
    if (originalToken === undefined) delete process.env.VGUARD_ADMIN_TOKEN;
    else process.env.VGUARD_ADMIN_TOKEN = originalToken;
  }

  assert.equal(requests.length, 2);
  assert.deepEqual(requests.map((request) => request.url), [RESET_URL, RESET_URL]);
  assert.deepEqual(requests.map((request) => request.method), ["POST", "POST"]);
  assert.deepEqual(requests.map((request) => request.token), ["first-reset-token", "test-reset-token"]);
});

test("an eval reset without VGUARD_ADMIN_TOKEN rejects clearly without making a request", async () => {
  const originalFetch = globalThis.fetch;
  const originalToken = process.env.VGUARD_ADMIN_TOKEN;
  let requested = false;
  globalThis.fetch = async () => {
    requested = true;
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };
  delete process.env.VGUARD_ADMIN_TOKEN;

  try {
    await assert.rejects(
      () => resetDemoData([]),
      /Demo data reset failed: VGUARD_ADMIN_TOKEN is not set in the environment\./,
    );
    assert.equal(requested, false);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalToken === undefined) delete process.env.VGUARD_ADMIN_TOKEN;
    else process.env.VGUARD_ADMIN_TOKEN = originalToken;
  }
});

test("a failed eval reset rejects with a clear scenario setup error", async () => {
  const originalFetch = globalThis.fetch;
  const originalToken = process.env.VGUARD_ADMIN_TOKEN;
  process.env.VGUARD_ADMIN_TOKEN = "test-reset-token";
  globalThis.fetch = async () => new Response("reset unavailable", {
    status: 503,
    statusText: "Service Unavailable",
  });
  try {
    await assert.rejects(
      () => resetDemoData([]),
      /Demo data reset failed: POST .*\/admin\/reset: HTTP 503 Service Unavailable: reset unavailable/,
    );
  } finally {
    globalThis.fetch = originalFetch;
    if (originalToken === undefined) delete process.env.VGUARD_ADMIN_TOKEN;
    else process.env.VGUARD_ADMIN_TOKEN = originalToken;
  }
});
