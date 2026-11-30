/// <reference path="./node-shims.d.ts" />

import { join } from "node:path";
import {
  CALLER_BEHAVIOUR,
  CALLER_MODEL,
  CALLER_TEMPERATURE,
  CHAT_TIMEOUT_MS,
  DEBUG_URL,
  DEFAULT_MAX_TURNS,
  FINAL_WAIT_MS,
  OPENING_WAIT_MS,
  TELNYX_API_BASE,
} from "./config.js";
import {
  activeNodeFromConversation,
  asRecord,
  capturesFromResponse,
  completionContent,
  dataRecord,
  defaultRunDirectory,
  errorMessage,
  loadScenarios,
  loggedRequest,
  messagesFromResponse,
  prepareDirectory,
  readJson,
  saveRunLog,
  sleep,
  telnyxCompletions,
} from "./lib.js";
import type { RunLog, Scenario, TurnLog } from "./types.js";

interface RunArguments {
  scenarioId: string | null;
  all: boolean;
  out: string;
  assistantOverride: string | null;
  help: boolean;
}

function usage(): string {
  return "Usage: npx -y tsx evals/run-chat.ts (--scenario <id> | --all) [--out evals/runs/<stamp>] [--assistant <id>]";
}

function parseArguments(args: string[]): RunArguments {
  const parsed: RunArguments = {
    scenarioId: null,
    all: false,
    out: defaultRunDirectory(),
    assistantOverride: null,
    help: false,
  };
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--help" || argument === "-h") {
      parsed.help = true;
    } else if (argument === "--all") {
      parsed.all = true;
    } else if (argument === "--scenario") {
      parsed.scenarioId = args[++index] ?? "";
    } else if (argument === "--out") {
      parsed.out = args[++index] ?? "";
    } else if (argument === "--assistant") {
      parsed.assistantOverride = args[++index] ?? "";
    } else {
      throw new Error(`Unknown argument: ${argument}\n${usage()}`);
    }
  }
  if (parsed.help) {
    return parsed;
  }
  if (parsed.all === Boolean(parsed.scenarioId)) {
    throw new Error(`Choose exactly one of --scenario or --all.\n${usage()}`);
  }
  if (!parsed.out || parsed.assistantOverride === "") {
    throw new Error(usage());
  }
  return parsed;
}

async function deployedAssistantId(): Promise<string> {
  const deployed = await readJson<unknown>("assistant/deployed.json");
  const id = asRecord(deployed)?.assistant_id;
  if (typeof id !== "string" || !id) {
    throw new Error("assistant/deployed.json does not contain assistant_id.");
  }
  return id;
}

function simulatorSystemPrompt(scenario: Scenario): string {
  return [
    CALLER_BEHAVIOUR,
    "",
    `Persona: ${scenario.persona}`,
    `Goal: ${scenario.goal}`,
    `Facts you know (reveal them only when asked): ${JSON.stringify(scenario.facts_caller_knows)}`,
    "You are the caller. The messages below swap the real conversation roles: user messages are the assistant's speech and assistant messages are your earlier speech.",
  ].join("\n");
}

function swappedTranscript(run: RunLog): Array<{ role: "user" | "assistant"; content: string }> {
  const transcript: Array<{ role: "user" | "assistant"; content: string }> = [];
  for (const message of run.messages) {
    if (message.role !== "assistant" && message.role !== "user") {
      continue;
    }
    const content = typeof message.text === "string" ? message.text.trim() : "";
    if (!content) {
      continue;
    }
    transcript.push({
      role: message.role === "assistant" ? "user" : "assistant",
      content,
    });
  }
  return transcript;
}

async function finishScenario(run: RunLog): Promise<void> {
  if (!run.conversation_id) {
    return;
  }
  await sleep(FINAL_WAIT_MS);
  const conversationUrl = `${TELNYX_API_BASE}/v2/ai/conversations/${run.conversation_id}`;

  try {
    const response = await loggedRequest({
      method: "GET",
      url: `${conversationUrl}/messages`,
      calls: run.api_calls,
    });
    run.messages = messagesFromResponse(response);
  } catch (error) {
    run.status = "failed";
    run.error = [run.error, `Final messages: ${errorMessage(error)}`].filter(Boolean).join("; ");
  }

  try {
    const response = await loggedRequest({
      method: "GET",
      url: conversationUrl,
      calls: run.api_calls,
    });
    run.conversation = dataRecord(response);
    run.final_active_node = activeNodeFromConversation(response);
  } catch (error) {
    run.status = "failed";
    run.error = [run.error, `Final conversation: ${errorMessage(error)}`].filter(Boolean).join("; ");
  }

  try {
    const query = new URLSearchParams({ conv: run.conversation_id, n: "300" });
    const response = await loggedRequest({
      method: "GET",
      url: `${DEBUG_URL}?${query.toString()}`,
      calls: run.api_calls,
      authenticate: false,
    });
    run.server_records = capturesFromResponse(response);
  } catch (error) {
    run.capture_warning = `Server captures: ${errorMessage(error)}`;
  }
}

async function runScenario(
  scenario: Scenario,
  assistantId: string,
  out: string,
): Promise<RunLog> {
  const conversationName = `chat-eval-${scenario.id}`;
  const run: RunLog = {
    version: 1,
    scenario,
    assistant_id: assistantId,
    conversation_name: conversationName,
    conversation_id: null,
    started_at: new Date().toISOString(),
    ended_at: new Date().toISOString(),
    status: "completed",
    stop_reason: null,
    error: null,
    capture_warning: null,
    messages: [],
    turns: [],
    final_active_node: null,
    conversation: null,
    server_records: [],
    api_calls: [],
  };

  try {
    const created = await loggedRequest({
      method: "POST",
      url: `${TELNYX_API_BASE}/v2/ai/conversations`,
      body: {
        name: conversationName,
        metadata: {
          telnyx_end_user_target: scenario.caller_phone,
          assistant_id: assistantId,
        },
      },
      calls: run.api_calls,
    });
    const conversation = dataRecord(created);
    if (typeof conversation.id !== "string" || !conversation.id) {
      throw new Error("Create conversation response does not contain data.id.");
    }
    run.conversation_id = conversation.id;
    run.conversation = conversation;
    let activeNode = activeNodeFromConversation(created);

    await sleep(OPENING_WAIT_MS);
    const opening = await loggedRequest({
      method: "GET",
      url: `${TELNYX_API_BASE}/v2/ai/conversations/${conversation.id}/messages`,
      calls: run.api_calls,
    });
    run.messages = messagesFromResponse(opening);

    const maxTurns = scenario.max_turns ?? DEFAULT_MAX_TURNS;
    for (let turnNumber = 1; turnNumber <= maxTurns; turnNumber += 1) {
      const simulated = await telnyxCompletions({
        model: CALLER_MODEL,
        temperature: CALLER_TEMPERATURE,
        messages: [
          { role: "system", content: simulatorSystemPrompt(scenario) },
          ...swappedTranscript(run),
        ],
      }, run.api_calls);
      const callerText = completionContent(simulated);
      const turn: TurnLog = {
        turn: turnNumber,
        caller: callerText,
        assistant: null,
        active_node: activeNode,
      };
      run.turns.push(turn);

      if (callerText === "<END>") {
        run.stop_reason = "caller returned <END>";
        break;
      }

      let chat: unknown = null;
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        try {
          chat = await loggedRequest({
            method: "POST",
            url: `${TELNYX_API_BASE}/v2/ai/assistants/${assistantId}/chat`,
            body: {
              content: callerText,
              conversation_id: conversation.id,
              name: conversationName,
            },
            calls: run.api_calls,
            timeoutMs: CHAT_TIMEOUT_MS,
          });
          break;
        } catch (error) {
          const timedOut = errorMessage(error).includes("Request timed out after");
          if (!timedOut || attempt === 2) {
            throw error;
          }
          await sleep(5_000);
        }
      }
      const reply = asRecord(chat)?.content;
      if (typeof reply !== "string") {
        throw new Error("Chat response does not contain content.");
      }
      turn.assistant = reply;

      const latestConversation = await loggedRequest({
        method: "GET",
        url: `${TELNYX_API_BASE}/v2/ai/conversations/${conversation.id}`,
        calls: run.api_calls,
      });
      run.conversation = dataRecord(latestConversation);
      activeNode = activeNodeFromConversation(latestConversation);
      turn.active_node = activeNode;

      const latestMessages = await loggedRequest({
        method: "GET",
        url: `${TELNYX_API_BASE}/v2/ai/conversations/${conversation.id}/messages`,
        calls: run.api_calls,
      });
      run.messages = messagesFromResponse(latestMessages);

      if (activeNode === scenario.expect.final_node && reply.trim().length > 0) {
        run.stop_reason = `${scenario.expect.final_node} reached with an assistant reply`;
        break;
      }
    }
    if (!run.stop_reason) {
      run.stop_reason = `max_turns (${maxTurns}) reached`;
    }
  } catch (error) {
    run.status = "failed";
    run.error = errorMessage(error);
    run.stop_reason = run.stop_reason ?? "scenario failed";
  }

  await finishScenario(run);
  run.ended_at = new Date().toISOString();
  await saveRunLog(out, run);
  return run;
}

async function main(): Promise<void> {
  const args = parseArguments(process.argv.slice(2));
  if (args.help) {
    console.log(usage());
    return;
  }
  const allScenarios = await loadScenarios();
  const scenarios = args.all
    ? allScenarios
    : allScenarios.filter((scenario) => scenario.id === args.scenarioId);
  if (scenarios.length === 0) {
    throw new Error(`Scenario not found: ${args.scenarioId}`);
  }
  const assistantId = args.assistantOverride ?? await deployedAssistantId();
  await prepareDirectory(args.out);

  for (const scenario of scenarios) {
    try {
      const run = await runScenario(scenario, assistantId, args.out);
      console.log(`${scenario.id}: ${run.status}; log: ${join(args.out, `${scenario.id}.json`)}`);
    } catch (error) {
      // runScenario normally captures failures itself; retain continuation for file-system errors too.
      console.error(`${scenario.id}: ${errorMessage(error)}`);
    }
  }
}

main().catch((error: unknown) => {
  console.error(errorMessage(error));
  process.exitCode = 1;
});
