export async function capture(
  env: Env,
  kind: "dv" | "mcp",
  req: Request,
  body: unknown,
): Promise<void> {
  try {
    const headers: Record<string, string> = {};
    for (const [name, value] of req.headers.entries()) {
      headers[name] =
        name.toLowerCase() === "authorization" || name.toLowerCase() === "cookie"
          ? `<redacted len=${value.length}>`
          : value;
    }

    let capturedBody = body;
    if (typeof body === "string") {
      try {
        capturedBody = JSON.parse(body) as unknown;
      } catch {
        capturedBody = body.slice(0, 8000);
      }
    }

    const now = new Date();
    const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
    const suffix = Array.from(
      { length: 4 },
      () => alphabet[Math.floor(Math.random() * alphabet.length)],
    ).join("");
    const key = `dbg-${kind}-${now.getTime()}-${suffix}`;
    const record = {
      ts: now.toISOString(),
      kind,
      path: new URL(req.url).pathname,
      method: req.method,
      headers,
      body: capturedBody,
    };

    await env.KV.put(key, JSON.stringify(record), { expirationTtl: 3600 });
    const current = await env.KV.get<unknown>("dbg-index", { type: "json" });
    const index = Array.isArray(current)
      ? current.filter((value): value is string => typeof value === "string")
      : [];
    await env.KV.put(
      "dbg-index",
      JSON.stringify([key, ...index.filter((value) => value !== key)].slice(0, 30)),
    );
  } catch {
    // Debugging must never affect the request.
  }
}
