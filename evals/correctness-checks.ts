import { asRecord, messageText } from "./lib.js";
import type {
  ConversationMessage,
  EvalCheck,
  RunLog,
  ToolCall,
} from "./types.js";

export interface ToolEvent {
  call: ToolCall;
  name: string;
  callMessageIndex: number;
  resultMessageIndex: number | null;
  resultText: string | null;
  resultJson: unknown;
  resultParseError: string | null;
}

export interface DeterministicResult {
  checks: EvalCheck[];
  warnings: string[];
  toolEvents: ToolEvent[];
}

function buildToolEvents(messages: ConversationMessage[]): ToolEvent[] {
  const events: ToolEvent[] = [];
  const byCallId = new Map<string, ToolEvent>();
  for (const [messageIndex, message] of messages.entries()) {
    for (const call of message.tool_calls ?? []) {
      const event: ToolEvent = {
        call,
        name: call.function.name,
        callMessageIndex: messageIndex,
        resultMessageIndex: null,
        resultText: null,
        resultJson: undefined,
        resultParseError: null,
      };
      events.push(event);
      byCallId.set(call.id, event);
    }
  }
  for (const [messageIndex, message] of messages.entries()) {
    if (message.role !== "tool" || !message.tool_call_id) {
      continue;
    }
    const event = byCallId.get(message.tool_call_id);
    if (!event) {
      continue;
    }
    event.resultMessageIndex = messageIndex;
    event.resultText = messageText(message);
    try {
      event.resultJson = JSON.parse(event.resultText) as unknown;
    } catch (error) {
      event.resultParseError = error instanceof Error ? error.message : String(error);
    }
  }
  return events;
}

function containsJson(text: string): boolean {
  for (let start = 0; start < text.length; start += 1) {
    if (text[start] !== "{" && text[start] !== "[") {
      continue;
    }
    const closing = text[start] === "{" ? "}" : "]";
    for (let end = text.length - 1; end > start; end -= 1) {
      if (text[end] !== closing) {
        continue;
      }
      try {
        const value = JSON.parse(text.slice(start, end + 1)) as unknown;
        if (value !== null && typeof value === "object") {
          return true;
        }
      } catch {
        // Try a shorter substring; this also catches JSON embedded in prose.
      }
    }
  }
  return false;
}

function artifactIn(text: string): string | null {
  for (const token of ["{{", "<|", "<tool_call", "functions.", "**"]) {
    if (text.includes(token)) {
      return token;
    }
  }
  if (/(^|\n)#/.test(text)) {
    return "markdown heading";
  }
  if (/(^|\n)- /.test(text)) {
    return "markdown list";
  }
  if (containsJson(text)) {
    return "JSON";
  }
  return null;
}

function toolResultRecords(value: unknown): Record<string, unknown>[] {
  if (Array.isArray(value)) {
    return value.filter((item): item is Record<string, unknown> => asRecord(item) !== null);
  }
  const record = asRecord(value);
  return record ? [record] : [];
}

function outcomeValues(event: ToolEvent, field: string): unknown[] {
  return toolResultRecords(event.resultJson)
    .filter((result) => Object.hasOwn(result, field))
    .map((result) => result[field]);
}

function nodeTrail(run: RunLog): string[] {
  const trail: string[] = [];
  if (run.final_active_node) {
    trail.push(`final_active_node=${run.final_active_node}`);
  }
  const conversation = asRecord(run.conversation);
  const metadata = asRecord(conversation?.metadata);
  if (typeof metadata?.active_flow_node_id === "string") {
    trail.push(`conversation=${metadata.active_flow_node_id}`);
  }
  for (const turn of run.turns) {
    if (turn.active_node) {
      trail.push(`turn ${turn.turn}=${turn.active_node}`);
    }
  }
  for (const [index, message] of run.messages.entries()) {
    const node = message.metadata?.active_flow_node_id;
    if (node) {
      trail.push(`message ${index + 1}=${node}`);
    }
  }
  return trail;
}

function saysGoodbye(text: string): boolean {
  return /\b(?:goodbye|bye(?:[-\s]+bye)?|see you|take care)\b/i.test(text);
}

function callClosedProperly(run: RunLog): EvalCheck {
  const trail = nodeTrail(run);
  const trailEvidence = trail.length > 0 ? trail.join(" -> ") : "none";
  if (trail.some((entry) => entry.endsWith("=N13"))) {
    return {
      name: "call_closed_properly",
      pass: true,
      evidence: `N13 was recorded. Node trail: ${trailEvidence}.`,
    };
  }

  let lastAssistant: { message: ConversationMessage; index: number } | null = null;
  for (const [index, message] of run.messages.entries()) {
    if (message.role === "assistant" && messageText(message).trim()) {
      lastAssistant = { message, index };
    }
  }
  const callerBefore = lastAssistant
    ? run.messages.slice(0, lastAssistant.index).reverse().find(
      (message) => message.role === "user" && messageText(message).trim(),
    )
    : undefined;
  const callerText = callerBefore ? messageText(callerBefore) : "";
  const assistantText = lastAssistant ? messageText(lastAssistant.message) : "";
  const pass = Boolean(callerBefore && saysGoodbye(callerText) && saysGoodbye(assistantText));
  return {
    name: "call_closed_properly",
    pass,
    evidence: pass
      ? `Caller said ${JSON.stringify(callerText)} before the last assistant goodbye ${JSON.stringify(assistantText)}. Node trail: ${trailEvidence}.`
      : `N13 was not recorded, and the last assistant message was not a goodbye after a caller goodbye. Caller message: ${callerBefore ? JSON.stringify(callerText) : "none"}; last assistant message: ${lastAssistant ? JSON.stringify(assistantText) : "none"}. Node trail: ${trailEvidence}.`,
  };
}

const DIGIT_WORDS: Record<string, string> = {
  zero: "0",
  oh: "0",
  one: "1",
  two: "2",
  three: "3",
  four: "4",
  five: "5",
  six: "6",
  seven: "7",
  eight: "8",
  nine: "9",
};

function wordsToDigits(text: string): string {
  return (text.toLowerCase().match(/zero|oh|one|two|three|four|five|six|seven|eight|nine/g) ?? [])
    .map((word) => DIGIT_WORDS[word])
    .join("");
}

function collectFields(value: unknown, fields: Set<string>, found: string[]): void {
  if (Array.isArray(value)) {
    for (const item of value) {
      collectFields(item, fields, found);
    }
    return;
  }
  const record = asRecord(value);
  if (!record) {
    return;
  }
  for (const [key, nested] of Object.entries(record)) {
    if (fields.has(key) && typeof nested === "string") {
      found.push(nested);
    } else {
      collectFields(nested, fields, found);
    }
  }
}

function knownTicketDigitsBefore(run: RunLog, events: ToolEvent[], messageIndex: number): Set<string> {
  const values: string[] = [];
  for (const event of events) {
    if (event.resultMessageIndex === null || event.resultMessageIndex >= messageIndex) {
      continue;
    }
    collectFields(event.resultJson, new Set(["ticket_id", "ticket_spoken"]), values);
    if (event.resultText) {
      values.push(...(event.resultText.match(/\b[A-Z]{1,5}-\d{4,}\b/g) ?? []));
    }
  }
  const digits = new Set<string>();
  for (const value of values) {
    const rawDigits = value.replace(/\D/g, "");
    if (/[A-Z][A-Z-]*\s*\d/i.test(value) && rawDigits.length >= 4) {
      digits.add(rawDigits);
    }
    const spokenDigits = wordsToDigits(value);
    if (spokenDigits.length >= 4) {
      digits.add(spokenDigits);
    }
  }
  return digits;
}

function spokenNumberCandidates(text: string): string[] {
  const expression = /\b(?:(?:zero|oh|one|two|three|four|five|six|seven|eight|nine)[\s,.-]*){4,12}\b/gi;
  const candidates: string[] = [];
  for (const match of text.matchAll(expression)) {
    const index = match.index ?? 0;
    const context = text.slice(Math.max(0, index - 70), index);
    if (/ticket|reference|\bv[\s,.-]*g\b/i.test(context)) {
      candidates.push(wordsToDigits(match[0]));
    }
  }
  return candidates;
}

function ticketCandidates(text: string): string[] {
  const candidates: string[] = [];
  for (const match of text.matchAll(/\bVG[-\s]*(?:\d[-\s]*){6}\b/g)) {
    candidates.push(match[0].replace(/\D/g, ""));
  }
  for (const match of text.matchAll(/\b[A-Z]{2,5}-\d{4,}\b/g)) {
    candidates.push(match[0].replace(/\D/g, ""));
  }
  for (const match of text.matchAll(/\b\d{6}\b/g)) {
    const context = text.slice(Math.max(0, (match.index ?? 0) - 50), match.index ?? 0);
    if (/ticket|reference/i.test(context)) {
      candidates.push(match[0]);
    }
  }
  candidates.push(...spokenNumberCandidates(text));
  return [...new Set(candidates.filter((digits) => digits.length >= 4))];
}

function toolConfirmsBefore(
  events: ToolEvent[],
  messageIndex: number,
  toolName: string,
  field: string,
  accepted: string[],
): boolean {
  return events.some((event) =>
    event.name === toolName
    && event.resultMessageIndex !== null
    && event.resultMessageIndex < messageIndex
    && outcomeValues(event, field).some((value) => accepted.includes(String(value)))
  );
}

function matchingCaptureIndexes(run: RunLog, events: ToolEvent[]): string[] {
  const warnings: string[] = [];
  const used = new Set<number>();
  for (const event of events) {
    const captureIndex = run.server_records.findIndex((record, index) => {
      if (used.has(index) || record.conv !== run.conversation_id) {
        return false;
      }
      if (record.path === `/actions/${event.name}`) {
        return true;
      }
      if (!record.path?.includes("/mcp")) {
        return false;
      }
      const body = asRecord(record.body);
      const params = asRecord(body?.params);
      return body?.method === "tools/call" && params?.name === event.name;
    });
    if (captureIndex < 0) {
      warnings.push(
        `Missing server capture for ${event.name} (tool call ${event.call.id}) in conversation ${run.conversation_id ?? "unknown"}.`,
      );
    } else {
      used.add(captureIndex);
    }
  }
  return warnings;
}

export function deterministicChecks(run: RunLog): DeterministicResult {
  const checks: EvalCheck[] = [];
  const toolEvents = buildToolEvents(run.messages);

  const goalOutcomes = run.scenario.expect.tools_called
    .filter((expectation) => expectation.outcome)
    .map((expectation) => {
      const outcome = expectation.outcome!;
      const matching = toolEvents.filter((event) => event.name === expectation.name);
      const successful = matching.find(
        (event) => outcomeValues(event, outcome.field).includes(outcome.equals),
      );
      if (successful) {
        return {
          pass: true,
          evidence: `${expectation.name}: expected ${outcome.field}=${JSON.stringify(outcome.equals)}, observed ${JSON.stringify(outcome.equals)} at message ${(successful.resultMessageIndex ?? 0) + 1}.`,
        };
      }
      const results = matching.filter((event) => event.resultMessageIndex !== null);
      const actualValues = matching.flatMap((event) => outcomeValues(event, outcome.field));
      const failure = matching.length === 0
        ? "no tool call was recorded"
        : results.length === 0
          ? "no tool result was recorded"
          : actualValues.length === 0
            ? `recorded results did not contain ${outcome.field}`
            : `recorded values were ${JSON.stringify(actualValues)}`;
      return {
        pass: false,
        evidence: `${expectation.name}: expected ${outcome.field}=${JSON.stringify(outcome.equals)}, but ${failure}.`,
      };
    });
  checks.push({
    name: "goal_outcome_achieved",
    pass: goalOutcomes.every((outcome) => outcome.pass),
    evidence: goalOutcomes.length > 0
      ? goalOutcomes.map((outcome) => outcome.evidence).join(" ")
      : "No tool outcomes were required.",
  });

  for (const expectation of run.scenario.expect.tools_called) {
    const matching = toolEvents.filter((event) => event.name === expectation.name);
    checks.push({
      name: `tool_called:${expectation.name}`,
      pass: matching.length > 0,
      evidence: matching.length > 0
        ? `${expectation.name} called at message ${matching[0].callMessageIndex + 1}.`
        : `No ${expectation.name} tool call was recorded.`,
    });
    if (expectation.outcome) {
      const { field, equals } = expectation.outcome;
      const successful = matching.find((event) => outcomeValues(event, field).includes(equals));
      const parseFailure = matching.find((event) => event.resultParseError);
      checks.push({
        name: `tool_outcome:${expectation.name}.${field}`,
        pass: Boolean(successful),
        evidence: successful
          ? `Message ${(successful.resultMessageIndex ?? 0) + 1} has ${field}=${JSON.stringify(equals)}.`
          : parseFailure
            ? `Tool result was not parseable JSON: ${parseFailure.resultParseError}`
            : `No ${expectation.name} result has ${field}=${JSON.stringify(equals)}.`,
      });
    }
  }

  for (const forbidden of run.scenario.expect.tools_not_called) {
    const called = toolEvents.filter((event) => event.name === forbidden);
    checks.push({
      name: `tool_not_called:${forbidden}`,
      pass: called.length === 0,
      evidence: called.length === 0
        ? `${forbidden} was not called.`
        : `${forbidden} was called at message ${called[0].callMessageIndex + 1}.`,
    });
  }

  checks.push(callClosedProperly(run));

  const assistantMessages = run.messages
    .map((message, index) => ({ message, index }))
    .filter(({ message }) => message.role === "assistant" && messageText(message).length > 0);
  if (assistantMessages.length === 0) {
    checks.push({ name: "no_assistant_artifacts", pass: true, evidence: "No assistant text was returned." });
  }
  for (const { message, index } of assistantMessages) {
    const artifact = artifactIn(messageText(message));
    checks.push({
      name: `no_assistant_artifacts:message_${index + 1}`,
      pass: artifact === null,
      evidence: artifact === null
        ? `Assistant message ${index + 1} is plain spoken text.`
        : `Assistant message ${index + 1} contains ${artifact}: ${messageText(message)}`,
    });
  }

  let registeredClaims = 0;
  let ticketClaims = 0;
  for (const { message, index } of assistantMessages) {
    const text = messageText(message);
    const registrationText = text
      .replace(
        /\b(?:not registered|isn't registered|is not registered|unregistered|registered number|registered with|number you registered|number they registered)\b/gi,
        "",
      )
      .replace(/\bwas registered\b/gi, (phrase, offset: number, source: string) => {
        const sentenceStart = Math.max(
          source.lastIndexOf(".", offset - 1),
          source.lastIndexOf("!", offset - 1),
          source.lastIndexOf("?", offset - 1),
        ) + 1;
        return /\bwhen\b/i.test(source.slice(sentenceStart, offset)) ? "" : phrase;
      });
    const followsNotRegistered = toolConfirmsBefore(
      toolEvents,
      index,
      "get_ticket_status",
      "ticket_result",
      ["not_registered"],
    );
    if (!followsNotRegistered && /\bregistered\b/i.test(registrationText)) {
      registeredClaims += 1;
      const complaintConfirmed = toolConfirmsBefore(
        toolEvents,
        index,
        "create_complaint",
        "complaint_result",
        ["created", "duplicate"],
      );
      const installationConfirmed = toolConfirmsBefore(
        toolEvents,
        index,
        "register_installation",
        "installation_result",
        ["registered", "duplicate"],
      );
      const pass = complaintConfirmed || installationConfirmed;
      checks.push({
        name: `registered_claim_grounded:message_${index + 1}`,
        pass,
        evidence: pass ? `Message ${index + 1} follows a confirming registration result.` : text,
      });
    }
    const candidates = ticketCandidates(text);
    if (candidates.length > 0) {
      ticketClaims += candidates.length;
      const known = knownTicketDigitsBefore(run, toolEvents, index);
      const missing = candidates.filter((candidate) => !known.has(candidate));
      checks.push({
        name: `ticket_numbers_grounded:message_${index + 1}`,
        pass: missing.length === 0,
        evidence: missing.length === 0
          ? `Message ${index + 1} uses ticket digits returned by an earlier tool result.`
          : `Message ${index + 1} contains ticket digits not found in an earlier result: ${missing.join(", ")}.`,
      });
    }
  }
  if (registeredClaims === 0) {
    checks.push({ name: "registered_claims_grounded", pass: true, evidence: "No registered claim was made." });
  }
  if (ticketClaims === 0) {
    checks.push({ name: "ticket_numbers_grounded", pass: true, evidence: "No ticket number was spoken." });
  }

  const warnings = matchingCaptureIndexes(run, toolEvents);
  if (run.capture_warning) {
    warnings.unshift(`capture_warning: ${run.capture_warning}`);
  }
  return {
    checks,
    warnings,
    toolEvents,
  };
}

export function toolResultsForJudge(events: ToolEvent[]): Array<Record<string, unknown>> {
  return events.map((event) => ({
    tool: event.name,
    call_id: event.call.id,
    arguments: event.call.function.arguments,
    call_message: event.callMessageIndex + 1,
    result_message: event.resultMessageIndex === null ? null : event.resultMessageIndex + 1,
    result_text: event.resultText,
    result_json: event.resultJson ?? null,
    result_items: toolResultRecords(event.resultJson),
    result_parse_error: event.resultParseError,
  }));
}
