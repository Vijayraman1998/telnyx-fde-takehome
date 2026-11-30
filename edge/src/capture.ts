export interface CaptureResponse {
  status: number;
  body: string;
}

export interface CaptureMetadata {
  conv?: string;
  duration_ms: number;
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
    return value.replace(/\+91\d{10}/g, (phone) => `+91******${phone.slice(-4)}`);
  }
  if (Array.isArray(value)) return value.map(redacted);
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, redacted(entry)]));
  }
  return value;
}

export async function capture(
  env: Env,
  kind: "dv" | "mcp",
  req: Request,
  body: unknown,
  response?: CaptureResponse,
  metadata?: CaptureMetadata,
): Promise<void> {
  try {
    const headers: Record<string, string> = {};
    for (const [name, value] of req.headers.entries()) {
      headers[name] = name.toLowerCase() === "authorization" || name.toLowerCase() === "cookie"
        ? `<redacted len=${value.length}>`
        : value;
    }

    const now = new Date();
    const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
    const suffix = Array.from({ length: 4 }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join("");
    const key = `dbg-${kind}-${now.getTime()}-${suffix}`;
    const record = {
      ts: now.toISOString(),
      kind,
      path: new URL(req.url).pathname,
      method: req.method,
      headers,
      body: parsed(body),
      ...(response ? { response: { status: response.status, body: parsed(response.body) } } : {}),
      duration_ms: metadata?.duration_ms ?? 0,
      conv: metadata?.conv ?? "none",
    };

    await env.KV.put(key, JSON.stringify(record), { expirationTtl: 3600 });
    const current = await env.KV.get<unknown>("dbg-index", { type: "json" });
    const index = Array.isArray(current)
      ? current.filter((value): value is string => typeof value === "string")
      : [];
    await env.KV.put(
      "dbg-index",
      JSON.stringify([key, ...index.filter((value) => value !== key)].slice(0, 200)),
    );
  } catch {
    // Debugging must never affect the request.
  }
}
