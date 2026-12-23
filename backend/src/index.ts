export interface Env {
  APP_ENV?: string;
  TELEGRAM_BOT_TOKEN?: string;
  CERT_HMAC_KEY_ACTIVE?: string;
  CERT_ACTIVE_KID?: string;
}

const LEVELS = ["A1", "A2", "B1", "B2", "C1", "C2"] as const;

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders() });
    }
    if (url.pathname === "/health") {
      return json({ ok: true, service: "lisan-academy-api", version: "0.3.0", env: env.APP_ENV || "dev" });
    }
    if (url.pathname === "/api/levels") {
      return json({ levels: LEVELS });
    }
    if (url.pathname === "/api/certificates/sign" && request.method === "POST") {
      const idemp = request.headers.get("Idempotency-Key") || "";
      if (!idemp) return json({ error: "missing_idempotency_key" }, 400);
      const body = await request.json().catch(() => null) as { certId?: string; level?: string } | null;
      if (!body?.certId || !LEVELS.includes((body.level || "") as (typeof LEVELS)[number])) {
        return json({ error: "invalid_payload" }, 400);
      }
      const kid = env.CERT_ACTIVE_KID || "k1-demo";
      const sig = env.CERT_HMAC_KEY_ACTIVE
        ? await hmacHex(env.CERT_HMAC_KEY_ACTIVE, `${kid}:${body.certId}:${body.level}`)
        : "unsigned-dev-mode";
      return json({ certId: body.certId, level: body.level, kid, signature: sig, idempotencyKey: idemp });
    }
    if (url.pathname === "/api/telegram/verify" && request.method === "POST") {
      const body = await request.json().catch(() => null) as { initData?: string } | null;
      const idemp = request.headers.get("Idempotency-Key") || "";
      if (!body?.initData || !idemp) return json({ ok: false, error: "missing_data_or_idempotency_key" }, 400);
      const validFormat = body.initData.includes("hash=") && body.initData.includes("auth_date=");
      return json({
        ok: validFormat,
        serverSecretConfigured: Boolean(env.TELEGRAM_BOT_TOKEN),
        idempotencyKey: idemp,
      });
    }
    return json({ error: "Not found" }, 404);
  },
};

async function hmacHex(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const buf = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function corsHeaders(): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, Idempotency-Key",
  };
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...corsHeaders() },
  });
}
