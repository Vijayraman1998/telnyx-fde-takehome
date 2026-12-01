const REDACTED_HEADERS = new Set(["authorization", "cookie", "x-admin-token", "x-debug-token"]);

export interface CaptureResponse {
  status: number;
  body: string;
}

export interface CaptureMetadata {
  conv?: string;
  duration_ms: number;
  conv_resolved_from?: "caller";
}

function parsed(value: unknown): unknown {
  if (typeof value !== "string") return redacted(value);
  try {
    return redacted(JSON.parse(value) as unknown);
  } catch {
    return redacted(value.slice(0, 8000));
  }
}

function redacted(value: unknown): unknown {
  if (typeof value === "string") {
    return value.replace(/\+?\d{10,}/g, (phone) => {
      const digits = phone.startsWith("+") ? phone.slice(1) : phone;
      return `${phone.startsWith("+") ? "+" : ""}${"X".repeat(digits.length - 4)}${digits.slice(-4)}`;
    });
  }
  if (Array.isArray(value)) return value.map(redacted);
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, redacted(entry)]));
  }
  return value;
}

export async function capture(
  env: Env,
  kind: "dv" | "mcp" | "action",
  req: Request,
  body: unknown,
  response?: CaptureResponse,
  metadata?: CaptureMetadata,
): Promise<void> {
  try {
    const headers: Record<string, string> = {};
    for (const [name, value] of req.headers.entries()) {
      headers[name] = REDACTED_HEADERS.has(name.toLowerCase())
        ? `<redacted len=${value.length}>`
        : value;
    }

    const now = new Date();
    const conversation = metadata?.conv || "none";
    const record = {
      ts: now.toISOString(),
      kind,
      path: new URL(req.url).pathname,
      method: req.method,
      headers,
      body: parsed(body),
      ...(response ? { response: { status: response.status, body: parsed(response.body) } } : {}),
      duration_ms: metadata?.duration_ms ?? 0,
      conv: conversation,
      ...(metadata?.conv_resolved_from ? { conv_resolved_from: metadata.conv_resolved_from } : {}),
    };

    await env.DESK.idFromName("desk").appendCapture(conversation, record);
  } catch {
    // Debugging must never affect the request.
  }
}
