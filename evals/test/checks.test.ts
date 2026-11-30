import assert from "node:assert/strict";
import test from "node:test";
import { deterministicChecks, toolResultsForJudge } from "../correctness-checks.js";
import { renderRunMarkdown } from "../lib.js";
import type { ConversationMessage, RunLog } from "../types.js";

const complaintResultMessage: ConversationMessage = {
  name: "",
  role: "tool",
  text: "[{\"complaint_result\": \"created\", \"ticket_id\": \"VG-243133\", \"ticket_spoken\": \"V G, two four three, one three three\", \"visit_spoken\": \"Tuesday, the first of December, between ten in the morning and one in the afternoon\", \"priority\": \"false\", \"next\": \"Confirm that the complaint is registered, give the ticket number and visit window using the supplied spoken forms, then ask if they need anything else.\"}]",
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
      persona: "Priya",
      goal: "Register a complaint.",
      facts_caller_knows: {},
      expect: {
        tools_called: [{
          name: "create_complaint",
          outcome: { field: "complaint_result", equals: "created" },
        }],
        tools_not_called: [],
        final_node: "N13",
        must_confirm_before: [],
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
    messages: [
      {
        role: "assistant",
        text: "",
        tool_calls: [{
          id: "call_avM5oHXRxxquPu0NYFDujgdZ",
          function: {
            name: "create_complaint",
            arguments: "{\"product\":\"Sumo ceiling fan\",\"problem\":\"stopped spinning and only makes a humming sound\",\"area\":\"Koramangala, Bengaluru\",\"pincode\":\"560034\",\"charges_accepted\":true}",
          },
        }],
      },
      { ...complaintResultMessage },
      {
        role: "assistant",
        text: "Your complaint is registered, Priya. Your ticket number is V G, two four three, one three three, and the visit is on Tuesday, the first of December, between ten in the morning and one in the afternoon.\n\nIs there anything else I can help with?",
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

  assert.equal(byName.get("tool_outcome:create_complaint.complaint_result")?.pass, true);
  assert.equal(byName.get("registered_claim_grounded:message_3")?.pass, true);
  assert.equal(byName.get("ticket_numbers_grounded:message_3")?.pass, true);

  const judgeResults = toolResultsForJudge(result.toolEvents);
  assert.equal(judgeResults.length, 1);
  assert.deepEqual(judgeResults[0].result_items, [{
    complaint_result: "created",
    ticket_id: "VG-243133",
    ticket_spoken: "V G, two four three, one three three",
    visit_spoken: "Tuesday, the first of December, between ten in the morning and one in the afternoon",
    priority: "false",
    next: "Confirm that the complaint is registered, give the ticket number and visit window using the supplied spoken forms, then ask if they need anything else.",
  }]);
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

test("the final-node check accepts the active node captured after the final wait", () => {
  const run = complaintRun();
  run.conversation = { metadata: { active_flow_node_id: "N12" } };
  run.final_active_node = "N13";

  const result = deterministicChecks(run);
  const finalNode = result.checks.find((check) => check.name === "final_node_reached");
  assert.equal(finalNode?.pass, true);
  assert.match(finalNode?.evidence ?? "", /N13/);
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
