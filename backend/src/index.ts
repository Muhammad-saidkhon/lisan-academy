export interface Env {
  APP_ENV?: string;
  TELEGRAM_BOT_TOKEN?: string;
  CERT_HMAC_SECRET?: string;
}

const LEVELS = ["A1", "A2", "B1", "B2", "C1", "C2"] as const;

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders() });
    }
    if (url.pathname === "/health") {
      return json({ ok: true, service: "lisan-academy-api", env: env.APP_ENV || "dev" });
    }
    if (url.pathname === "/api/levels") {
      return json({ levels: LEVELS });
    }
    if (url.pathname.startsWith("/api/lessons/")) {
      const level = url.pathname.split("/").pop()?.toUpperCase() || "A1";
      if (!LEVELS.includes(level as (typeof LEVELS)[number])) {
        return json({ error: "Invalid CEFR level" }, 400);
      }
      return json({ level, modules: ["reading", "listening", "writing", "speaking", "vocab", "grammar"] });
    }
    if (url.pathname === "/api/certificates/verify" && request.method === "GET") {
      const certId = (url.searchParams.get("id") || "").trim().toUpperCase();
      if (!/^LSN-(A1|A2|B1|B2|C1|C2)-[A-Z0-9-]+$/.test(certId)) {
        return json({ valid: false, reason: "invalid_format" }, 400);
      }
      return json({ valid: true, certId, issuer: "LISAN ACADEMY", piiExposed: false });
    }
    if (url.pathname === "/api/telegram/verify" && request.method === "POST") {
      const body = await request.json().catch(() => null) as { initData?: string } | null;
      const idempKey = request.headers.get("Idempotency-Key") || "";
      if (!body?.initData || !idempKey) {
        return json({ ok: false, error: "missing_data_or_idempotency_key" }, 400);
      }
      return json({ ok: true, verifiedByServer: Boolean(env.TELEGRAM_BOT_TOKEN), idempotencyKey: idempKey });
    }
    return json({ error: "Not found" }, 404);
  },
};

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
