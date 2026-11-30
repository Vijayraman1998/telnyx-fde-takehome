export const TELNYX_API_BASE = "https://api.telnyx.com";
export const DEBUG_URL = "https://vguard-service-5b4caf94-e.telnyxcompute.com/spike/debug";
export const RESET_URL = "https://vguard-service-5b4caf94-e.telnyxcompute.com/admin/reset";

export const CALLER_MODEL = "zai-org/GLM-5.3";
export const CALLER_TEMPERATURE = 0.7;
export const CORRECTNESS_MODEL = "moonshotai/Kimi-K3.1-Pro";
export const NATURALNESS_MODEL = "MiniMaxAI/MiniMax-M3-MXFP8";
export const JUDGE_TEMPERATURE = 0;

export const DEFAULT_MAX_TURNS = 18;
export const CHAT_TIMEOUT_MS = 120_000;
export const REQUEST_TIMEOUT_MS = 120_000;
export const OPENING_WAIT_MS = 2_000;
export const FINAL_WAIT_MS = 3_000;

export const CALLER_BEHAVIOUR = `You are simulating a real Indian caller on a phone call, not an assistant. Give short spoken replies of one or two sentences, with occasional mild Hinglish words where natural. Answer only what is asked and reveal the facts you know only when asked. Do not invent facts. Say goodbye when your goal is done or the assistant has said goodbye. Output only the caller's next utterance. Once the assistant has said goodbye, output only the token <END>.`;
