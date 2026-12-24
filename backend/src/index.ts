export interface Env {
  SIGNING_SECRET?: string;
  SIGNING_KID?: string;
  OPENAI_API_KEY?: string;
  TELEGRAM_BOT_TOKEN?: string;
}

const LEVELS = ["A1", "A2", "B1", "B2", "C1", "C2"] as const;
type Level = (typeof LEVELS)[number];

const idempotencyCache = new Map<string, { status: number; body: string; ts: number }>();

function corsHeaders(origin = "*"): HeadersInit {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type,X-Idempotency-Key,Authorization",
    "Content-Type": "application/json; charset=utf-8",
  };
}

function toHex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function signPayload(secret: string, data: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(data));
  return toHex(sig).slice(0, 16);
}

async function verifySignature(secret: string, data: string, sigHex: string): Promise<boolean> {
  const expected = await signPayload(secret, data);
  if (expected.length !== sigHex.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) {
    diff |= expected.charCodeAt(i) ^ sigHex.charCodeAt(i);
  }
  return diff === 0;
}

function cleanIdemCache(now: number): void {
  if (idempotencyCache.size < 200) return;
  for (const [k, v] of idempotencyCache.entries()) {
    if (now - v.ts > 10 * 60 * 1000) idempotencyCache.delete(k);
  }
}

async function generateAiReply(env: Env, level: Level, message: string): Promise<string> {
  const fallback =
    `[${level}] «${message}» bo‘yicha tavsiya: avval 3 harfli o‘zakni ajrating, keyin i‘rob (harakat) va kontekstdagi ma’nosini solishtiring.`;

  if (!env.OPENAI_API_KEY) return fallback;

  try {
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${env.OPENAI_API_KEY}`,
      },
      body: JSON.stringify({
        model: "gpt-4o-mini",
        temperature: 0.4,
        messages: [
          {
            role: "system",
            content: `You are LISAN ACADEMY Arabic tutor. Reply in Uzbek with Arabic examples suitable for CEFR level ${level}. Keep it concise and structured.`,
          },
          { role: "user", content: message },
        ],
      }),
    });
    if (!res.ok) return fallback;
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = data.choices?.[0]?.message?.content?.trim();
    return text || fallback;
  } catch {
    return fallback;
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const origin = request.headers.get("Origin") || "*";
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    const url = new URL(request.url);
    const secret = env.SIGNING_SECRET || "dev-secret-change-in-prod";
    const kid = env.SIGNING_KID || "k1";

    if (request.method === "GET" && url.pathname === "/api/health") {
      return new Response(
        JSON.stringify({ ok: true, service: "lisan-academy", version: "0.8-pro", kid }),
        { headers: corsHeaders(origin) }
      );
    }

    if (request.method === "POST" && url.pathname === "/api/ai/chat") {
      const idemKey = request.headers.get("X-Idempotency-Key") || "";
      const now = Date.now();
      cleanIdemCache(now);
      if (idemKey && idempotencyCache.has(idemKey)) {
        const cached = idempotencyCache.get(idemKey)!;
        return new Response(cached.body, { status: cached.status, headers: corsHeaders(origin) });
      }

      let body: { level?: string; message?: string } = {};
      try {
        body = await request.json();
      } catch {
        return new Response(JSON.stringify({ error: "Invalid JSON" }), {
          status: 400,
          headers: corsHeaders(origin),
        });
      }

      const level = LEVELS.includes(body.level as Level) ? (body.level as Level) : "A1";
      const message = (body.message || "").trim();
      if (!message) {
        return new Response(JSON.stringify({ error: "Message is required" }), {
          status: 400,
          headers: corsHeaders(origin),
        });
      }

      const reply = await generateAiReply(env, level, message);
      const payload = JSON.stringify({ ok: true, level, reply });
      if (idemKey) idempotencyCache.set(idemKey, { status: 200, body: payload, ts: now });

      return new Response(payload, { status: 200, headers: corsHeaders(origin) });
    }

    if (request.method === "POST" && url.pathname === "/api/telegram/verify") {
      let body: { userId?: number | string; username?: string } = {};
      try {
        body = await request.json();
      } catch {
        return new Response(JSON.stringify({ error: "Invalid JSON" }), {
          status: 400,
          headers: corsHeaders(origin),
        });
      }
      if (!body.userId) {
        return new Response(JSON.stringify({ ok: false, error: "userId is required" }), {
          status: 400,
          headers: corsHeaders(origin),
        });
      }
      return new Response(
        JSON.stringify({ ok: true, verified: true, userId: String(body.userId), username: body.username || null }),
        { status: 200, headers: corsHeaders(origin) }
      );
    }

    if (request.method === "POST" && url.pathname === "/api/certificates/sign") {
      let body: { level?: string; fullName?: string } = {};
      try {
        body = await request.json();
      } catch {
        return new Response(JSON.stringify({ error: "Invalid JSON" }), {
          status: 400,
          headers: corsHeaders(origin),
        });
      }

      const level = LEVELS.includes(body.level as Level) ? (body.level as Level) : "A1";
      const fullName = (body.fullName || "").trim();
      if (fullName.length < 2) {
        return new Response(JSON.stringify({ error: "fullName is required" }), {
          status: 400,
          headers: corsHeaders(origin),
        });
      }

      const year = new Date().getUTCFullYear();
      const base = `${level}-${year}-${encodeURIComponent(fullName.toLowerCase())}`;
      const sig = await signPayload(secret, `${kid}:${base}`);
      const certId = `LSN-${level}-${year}-${kid}-${sig.toUpperCase()}`;

      return new Response(
        JSON.stringify({ ok: true, certId, kid, level, fullName, issuedAt: new Date().toISOString() }),
        { status: 200, headers: corsHeaders(origin) }
      );
    }

    if (request.method === "GET" && url.pathname === "/api/certificates/verify") {
      const certId = (url.searchParams.get("id") || "").trim().toUpperCase();
      const match = /^LSN-(A1|A2|B1|B2|C1|C2)-(\d{4})-([A-Z0-9]+)-([A-F0-9]{16})$/.exec(certId);
      if (!match) {
        return new Response(JSON.stringify({ valid: false, reason: "INVALID_FORMAT" }), {
          status: 200,
          headers: corsHeaders(origin),
        });
      }

      const [, level, year, partKid, sig] = match;
      const fullName = (url.searchParams.get("fullName") || "").trim();
      if (!fullName) {
        return new Response(
          JSON.stringify({ valid: true, formatValid: true, signatureVerified: false, level, year, kid: partKid }),
          { status: 200, headers: corsHeaders(origin) }
        );
      }

      const base = `${level}-${year}-${encodeURIComponent(fullName.toLowerCase())}`;
      const valid = await verifySignature(secret, `${partKid.toLowerCase()}:${base}`, sig.toLowerCase());
      return new Response(JSON.stringify({ valid, level, year, kid: partKid }), {
        status: 200,
        headers: corsHeaders(origin),
      });
    }

    return new Response(JSON.stringify({ error: "Not found" }), {
      status: 404,
      headers: corsHeaders(origin),
    });
  },
};
