/// <reference path="./node-shims.d.ts" />

import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  REQUEST_TIMEOUT_MS,
  RESET_URL,
  TELNYX_API_BASE,
} from "./config.js";
import type {
  ApiCall,
  CaptureRecord,
  ConversationMessage,
  RunLog,
  Scenario,
} from "./types.js";

export interface LoggedRequestOptions {
  method: string;
  url: string;
  body?: unknown;
  calls: ApiCall[];
  timeoutMs?: number;
  authenticate?: boolean;
  headers?: Record<string, string | undefined>;
}

export function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function formatJson(value: unknown): string {
  return JSON.stringify(value, null, 2) ?? String(value);
}

export function parseJsonText(text: string): unknown {
  const trimmed = text.trim();
  if (trimmed.startsWith("```")) {
    const withoutFence = trimmed
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/, "");
    return JSON.parse(withoutFence);
  }
  return JSON.parse(trimmed);
}

export async function readJson<T>(path: string): Promise<T> {
  return parseJsonText(await readFile(path, "utf8")) as T;
}

export async function writeJson(path: string, value: unknown): Promise<void> {
  await writeFile(path, `${formatJson(value)}\n`, "utf8");
}

export function apiKey(): string {
  const key = process.env.TELNYX_API_KEY;
  if (!key) {
    throw new Error("TELNYX_API_KEY is not set in the environment.");
  }
  return key;
}

function adminToken(): string {
  const token = process.env.VGUARD_ADMIN_TOKEN;
  if (!token) {
    throw new Error("VGUARD_ADMIN_TOKEN is not set in the environment.");
  }
  return token;
}

/** Perform and record one HTTP request. Headers are deliberately never recorded. */
export async function loggedRequest(options: LoggedRequestOptions): Promise<unknown> {
  const started = Date.now();
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    options.timeoutMs ?? REQUEST_TIMEOUT_MS,
  );
  let status = 0;
  let responseBody: unknown = "";
  let responseText = "";
  let failure: string | undefined;

  try {
    const headers: Record<string, string> = { accept: "application/json" };
    for (const [name, value] of Object.entries(options.headers ?? {})) {
      if (value !== undefined) headers[name] = value;
    }
    if (options.body !== undefined) {
      headers["content-type"] = "application/json";
    }
    if (options.authenticate !== false) {
      headers.authorization = `Bearer ${apiKey()}`;
    }

    const response = await fetch(options.url, {
      method: options.method,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: controller.signal,
    });
    status = response.status;
    const raw = await response.text();
    responseText = raw;
    if (raw) {
      try {
        responseBody = JSON.parse(raw) as unknown;
      } catch {
        responseBody = raw;
      }
    }
    if (!response.ok) {
      const statusText = `HTTP ${response.status} ${response.statusText}`.trim();
      failure = responseText ? `${statusText}: ${responseText}` : statusText;
    }
  } catch (error) {
    failure = controller.signal.aborted
      ? `Request timed out after ${options.timeoutMs ?? REQUEST_TIMEOUT_MS} ms`
      : errorMessage(error);
  } finally {
    clearTimeout(timeout);
    const entry: ApiCall = {
      method: options.method,
      url: options.url,
      status,
      ms: Date.now() - started,
      response_body: responseBody,
    };
    if (options.body !== undefined) {
      entry.request_body = options.body;
    }
    if (failure) {
      entry.error = failure;
    }
    options.calls.push(entry);
  }

  if (failure) {
    throw new Error(`${options.method} ${options.url}: ${failure}`);
  }
  return responseBody;
}

export async function resetDemoData(calls: ApiCall[]): Promise<void> {
  try {
    await loggedRequest({
      method: "POST",
      url: RESET_URL,
      headers: { "x-admin-token": adminToken() },
      calls,
      authenticate: false,
    });
  } catch (error) {
    throw new Error(`Demo data reset failed: ${errorMessage(error)}`);
  }
}

export function dataRecord(body: unknown): Record<string, unknown> {
  const root = asRecord(body);
  const data = asRecord(root?.data);
  if (!data) {
    throw new Error("API response does not contain a data object.");
  }
  return data;
}

function messagePage(body: unknown): ConversationMessage[] {
  const root = asRecord(body);
  if (!root || !Array.isArray(root.data)) {
    throw new Error("Messages response does not contain a data array.");
  }
  return root.data.filter((item): item is ConversationMessage => asRecord(item) !== null);
}

export function messagesFromResponse(body: unknown): ConversationMessage[] {
  return messagePage(body).slice().reverse();
}

function messageTime(message: ConversationMessage): number {
  const createdAt = message.created_at;
  const timestamp = message.sent_at ?? (typeof createdAt === "string" ? createdAt : undefined);
  return timestamp ? Date.parse(timestamp) : Number.NaN;
}

export async function fetchConversationMessages(
  conversationId: string,
  calls: ApiCall[],
): Promise<ConversationMessage[]> {
  const messages: ConversationMessage[] = [];
  let pageNumber = 1;
  let totalPages = 1;

  do {
    const response = await loggedRequest({
      method: "GET",
      url: `${TELNYX_API_BASE}/v2/ai/conversations/${conversationId}/messages?page%5Bsize%5D=100&page%5Bnumber%5D=${pageNumber}`,
      calls,
    });
    messages.push(...messagePage(response));
    const meta = asRecord(asRecord(response)?.meta);
    totalPages = typeof meta?.total_pages === "number" && Number.isFinite(meta.total_pages)
      ? Math.max(pageNumber, Math.floor(meta.total_pages))
      : pageNumber;
    pageNumber += 1;
  } while (pageNumber <= totalPages);

  const seen = new Set<string>();
  const unique = messages.filter((message) => {
    const key = typeof message.id === "string" && message.id
      ? `id:${message.id}`
      : `value:${JSON.stringify(message)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  return unique
    .reverse()
    .map((message, index) => ({ message, index }))
    .sort((left, right) => {
      const leftTime = messageTime(left.message);
      const rightTime = messageTime(right.message);
      if (Number.isFinite(leftTime) && Number.isFinite(rightTime) && leftTime !== rightTime) {
        return leftTime - rightTime;
      }
      return left.index - right.index;
    })
    .map(({ message }) => message);
}

export function messageText(message: ConversationMessage): string {
  return typeof message.text === "string" ? message.text : "";
}

export function activeNodeFromConversation(body: unknown): string | null {
  const data = dataRecord(body);
  const metadata = asRecord(data.metadata);
  return typeof metadata?.active_flow_node_id === "string"
    ? metadata.active_flow_node_id
    : null;
}

export function capturesFromResponse(body: unknown): CaptureRecord[] {
  const root = asRecord(body);
  if (!root || !Array.isArray(root.records)) {
    throw new Error("Debug response does not contain a records array.");
  }
  return root.records.filter((item): item is CaptureRecord => asRecord(item) !== null);
}

export async function telnyxCompletions(
  body: Record<string, unknown>,
  calls: ApiCall[],
): Promise<unknown> {
  return loggedRequest({
    method: "POST",
    url: `${TELNYX_API_BASE}/v2/ai/chat/completions`,
    body,
    calls,
  });
}

export function completionContent(body: unknown): string {
  const root = asRecord(body);
  const first = Array.isArray(root?.choices) ? asRecord(root.choices[0]) : null;
  const message = asRecord(first?.message);
  if (typeof message?.content !== "string") {
    throw new Error("Inference response does not contain choices[0].message.content.");
  }
  return message.content.trim();
}

export async function loadScenarios(): Promise<Scenario[]> {
  const files = (await readdir("evals/scenarios"))
    .filter((file) => file.endsWith(".json"))
    .sort();
  const scenarios: Scenario[] = [];
  for (const file of files) {
    scenarios.push(await readJson<Scenario>(join("evals/scenarios", file)));
  }
  return scenarios;
}

export async function loadRunLogs(out: string): Promise<RunLog[]> {
  const files = (await readdir(out))
    .filter((file) => file.endsWith(".json"))
    .filter((file) => !["correctness.json", "naturalness.json"].includes(file))
    .sort();
  const runs: RunLog[] = [];
  for (const file of files) {
    const value = await readJson<unknown>(join(out, file));
    const candidate = asRecord(value);
    if (candidate?.version === 1 && asRecord(candidate.scenario)) {
      runs.push(value as RunLog);
    }
  }
  if (runs.length === 0) {
    throw new Error(`No scenario run logs found in ${out}.`);
  }
  return runs;
}

export function timestamp(date = new Date()): string {
  const pad = (value: number): string => String(value).padStart(2, "0");
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}`;
}

export function defaultRunDirectory(): string {
  return join("evals", "runs", timestamp());
}

export async function prepareDirectory(path: string): Promise<void> {
  await mkdir(path, { recursive: true });
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function spokenTranscript(run: RunLog): Array<{ turn: number; role: "caller" | "assistant"; text: string }> {
  const spoken: Array<{ turn: number; role: "caller" | "assistant"; text: string }> = [];
  let assistantTurn = 0;
  for (const message of run.messages) {
    const text = messageText(message).trim();
    if (!text || (message.role !== "assistant" && message.role !== "user")) {
      continue;
    }
    if (message.role === "assistant") {
      assistantTurn += 1;
      spoken.push({ turn: assistantTurn, role: "assistant", text });
    } else {
      spoken.push({ turn: assistantTurn, role: "caller", text });
    }
  }
  return spoken;
}

function markdownCell(value: unknown): string {
  return String(value ?? "").replace(/\|/g, "\\|").replace(/\r?\n/g, "<br>");
}

export { markdownCell };

function jsonTextBlock(text: string): string[] {
  try {
    return ["~~~json", formatJson(parseJsonText(text)), "~~~", ""];
  } catch {
    return ["~~~text", text, "~~~", ""];
  }
}

export function renderRunMarkdown(run: RunLog): string {
  const lines: string[] = [
    `# ${run.scenario.id}`,
    "",
    `- Status: ${run.status}`,
    `- Started: ${run.started_at}`,
    `- Ended: ${run.ended_at}`,
    `- Conversation: ${run.conversation_id ?? "not created"}`,
    `- Final active node: ${run.final_active_node ?? "not reported"}`,
    `- Stop reason: ${run.stop_reason ?? "none"}`,
    `- Error: ${run.error ?? "none"}`,
    `- Capture warning: ${run.capture_warning ?? "none"}`,
    "",
    "## Observed turns",
    "",
  ];

  if (run.turns.length === 0) {
    lines.push("No caller turns completed.", "");
  } else {
    for (const turn of run.turns) {
      lines.push(
        `### Turn ${turn.turn}`,
        "",
        `- Node after turn: ${turn.active_node ?? "not reported"}`,
        `- Caller: ${turn.caller}`,
        `- Assistant: ${turn.assistant ?? "not sent"}`,
        "",
      );
    }
  }

  lines.push("## Full chronological transcript, tool calls, and results", "");
  let currentTurn = -1;
  for (let index = 0; index < run.messages.length; index += 1) {
    const message = run.messages[index];
    const text = messageText(message);
    if (message.role === "user" && currentTurn + 1 < run.turns.length) {
      const nextTurn = run.turns[currentTurn + 1];
      if (nextTurn.caller === text) {
        currentTurn += 1;
      }
    }
    const ownNode = message.metadata?.active_flow_node_id;
    const observedNode = currentTurn >= 0 ? run.turns[currentTurn]?.active_node : null;
    lines.push(
      `### Message ${index + 1}: ${message.role}`,
      "",
      `- Sent at: ${message.sent_at ?? "not reported"}`,
      `- Node: ${ownNode ?? observedNode ?? "not reported"}`,
      `- Conversational turn: ${currentTurn >= 0 ? currentTurn + 1 : "opening"}`,
      "",
    );
    if (text && message.role !== "tool") {
      lines.push(text, "");
    }
    if (message.tool_call_id) {
      lines.push(`Tool call id: ${message.tool_call_id}`, "");
    }
    if (message.role === "tool") {
      lines.push("Full tool result:", "", ...jsonTextBlock(text));
    }
    for (const call of message.tool_calls ?? []) {
      lines.push(
        `Tool call: ${call.function.name}`,
        "",
        `Tool call id: ${call.id}`,
        "",
        "Full arguments:",
        "",
        ...jsonTextBlock(typeof call.function.arguments === "string"
          ? call.function.arguments
          : formatJson(call.function.arguments)),
      );
      const result = run.messages.find(
        (candidate) => candidate.role === "tool" && candidate.tool_call_id === call.id,
      );
      lines.push(
        "Full result for this call:",
        "",
        ...jsonTextBlock(result ? messageText(result) : "No tool result message was returned."),
      );
    }
  }
  if (run.messages.length === 0) {
    lines.push("No messages were retrieved.", "");
  }

  lines.push("## Conversation metadata", "", "~~~json", formatJson(run.conversation), "~~~", "");
  lines.push("## My server captures (DV and MCP)", "");
  const relevantCaptures = run.server_records.filter((record) => {
    const path = record.path ?? "";
    return path.includes("/dv") || path.includes("/mcp");
  });
  if (relevantCaptures.length === 0) {
    lines.push("No DV or MCP records were captured.", "");
  }
  for (const [index, record] of relevantCaptures.entries()) {
    const response = asRecord(record.response);
    const responseBody = response && Object.hasOwn(response, "body")
      ? response.body
      : record.response;
    lines.push(
      `### Server request ${index + 1}`,
      "",
      `- Timestamp: ${record.ts ?? "not reported"}`,
      `- Kind: ${record.kind ?? "not reported"}`,
      `- Path: ${record.path ?? "not reported"}`,
      `- Conversation: ${record.conv ?? "not reported"}`,
      `- Duration: ${record.duration_ms ?? "not reported"} ms`,
      `- Response status: ${response?.status ?? "not reported"}`,
      "",
      "Request body:",
      "",
      "~~~json",
      record.body === undefined ? "No request body was captured." : formatJson(record.body),
      "~~~",
      "",
      "Response body:",
      "",
      "~~~json",
      responseBody === undefined ? "No response body was captured." : formatJson(responseBody),
      "~~~",
      "",
    );
  }

  lines.push("## Every HTTP API call made by this scenario", "");
  for (const [index, call] of run.api_calls.entries()) {
    lines.push(
      `### API call ${index + 1}: ${call.method} ${call.url}`,
      "",
      `- Status: ${call.status}`,
      `- Duration: ${call.ms} ms`,
      `- Error: ${call.error ?? "none"}`,
      "",
      "Request body:",
      "",
      "~~~json",
      call.request_body === undefined ? "No request body." : formatJson(call.request_body),
      "~~~",
      "",
      "Response body:",
      "",
      "~~~json",
      formatJson(call.response_body),
      "~~~",
      "",
    );
  }
  if (run.api_calls.length === 0) {
    lines.push("No HTTP calls were made.", "");
  }

  lines.push("## Conversation creation and flow metadata", "");
  lines.push(`Assistant id: ${run.assistant_id}`, `Conversation name: ${run.conversation_name}`, "");
  return lines.join("\n");
}

export async function saveRunLog(out: string, run: RunLog): Promise<void> {
  await prepareDirectory(out);
  await writeJson(join(out, `${run.scenario.id}.json`), run);
  await writeFile(join(out, `${run.scenario.id}.md`), renderRunMarkdown(run), "utf8");
}
