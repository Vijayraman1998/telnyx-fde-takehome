import type { ZodType } from "zod";
import type { Progress } from "../steps";
import type { JsonObject } from "./common";

export interface CallerMeta {
  caller: string | null;
  conv: string;
  node: string | null;
}

export interface ToolContext {
  env: Env;
  meta: CallerMeta;
  progress?: Progress;
}

export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: JsonObject;
  schema: ZodType;
  resultField: string;
  run: (args: unknown, context: ToolContext) => Promise<JsonObject>;
  validationError: (args: unknown) => JsonObject;
  systemError: (args: unknown) => JsonObject;
}
