export interface ToolOutcomeExpectation {
  field: string;
  equals: string | number | boolean;
}

export interface ToolCallExpectation {
  name: string;
  outcome?: ToolOutcomeExpectation;
}

export interface ScenarioExpectation {
  tools_called: ToolCallExpectation[];
  tools_not_called: string[];
  final_node: string;
  must_confirm_before: string[];
}

export interface Scenario {
  id: string;
  intent: "complaint" | "installation" | "status";
  caller_phone: string;
  persona: string;
  goal: string;
  facts_caller_knows: Record<string, unknown>;
  max_turns?: number;
  expect: ScenarioExpectation;
}

export interface ToolCall {
  id: string;
  function: {
    name: string;
    arguments: string | Record<string, unknown>;
  };
}

export interface ConversationMessage {
  id?: string;
  role: string;
  text?: string | null;
  sent_at?: string;
  tool_calls?: ToolCall[] | null;
  tool_call_id?: string;
  metadata?: {
    active_flow_node_id?: string;
    [key: string]: unknown;
  } | null;
  [key: string]: unknown;
}

export interface ApiCall {
  method: string;
  url: string;
  request_body?: unknown;
  status: number;
  ms: number;
  response_body?: unknown;
  error?: string;
}

export interface TurnLog {
  turn: number;
  caller: string;
  assistant: string | null;
  active_node: string | null;
}

export interface CaptureRecord {
  ts?: string;
  kind?: string;
  path?: string;
  conv?: string;
  body?: unknown;
  response?: unknown;
  duration_ms?: number;
  [key: string]: unknown;
}

export interface RunLog {
  version: 1;
  scenario: Scenario;
  assistant_id: string;
  conversation_name: string;
  conversation_id: string | null;
  started_at: string;
  ended_at: string;
  status: "completed" | "failed";
  stop_reason: string | null;
  error: string | null;
  capture_warning: string | null;
  messages: ConversationMessage[];
  turns: TurnLog[];
  final_active_node: string | null;
  conversation: unknown;
  server_records: CaptureRecord[];
  api_calls: ApiCall[];
}

export interface EvalCheck {
  name: string;
  pass: boolean;
  evidence: string;
}
