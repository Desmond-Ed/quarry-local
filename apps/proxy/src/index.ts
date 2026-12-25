import {
  SynthesizeRequestSchema,
  sanitizeSchemaProfile,
} from "@quarrylocal/sql-guard/schema";
import { Hono, type Context } from "hono";
import type { ProxyEnv } from "./env.js";
import { callLlmProvider } from "./llm-client.js";
import { offlineSynthesize } from "./offline-synthesizer.js";

const MAX_PAYLOAD_BYTES = 32_768;

const FORBIDDEN_RAW_KEYS = new Set([
  "rows",
  "rawRows",
  "data",
  "records",
  "samples",
  "sampleValues",
  "fileBytes",
  "csv",
]);

function findForbiddenRawKey(node: unknown): string | null {
  if (!node || typeof node !== "object") {
    return null;
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findForbiddenRawKey(item);
      if (found) return found;
    }
    return null;
  }
  const obj = node as Record<string, unknown>;
  for (const [key, value] of Object.entries(obj)) {
    if (FORBIDDEN_RAW_KEYS.has(key)) {
      return key;
    }
    if (value && typeof value === "object") {
      const found = findForbiddenRawKey(value);
      if (found) return found;
    }
  }
  return null;
}

function parseAllowedOrigins(raw: string | undefined): string[] {
  if (!raw) return ["http://localhost:5173"];
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

const PAGES_PREVIEW_ORIGIN_RE =
  /^https:\/\/[a-z0-9-]+\.quarry-local\.pages\.dev$/;

function isOriginAllowed(origin: string, allowedOrigins: string[]): boolean {
  return (
    allowedOrigins.includes(origin) || PAGES_PREVIEW_ORIGIN_RE.test(origin)
  );
}

const app = new Hono<{ Bindings: ProxyEnv }>();

app.use("*", async (c, next) => {
  await next();
  c.header("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  c.header("X-Content-Type-Options", "nosniff");
  c.header("X-Frame-Options", "DENY");
  c.header("Referrer-Policy", "strict-origin-when-cross-origin");
  c.header("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
});

// Strict Origin CORS enforcement
app.use("/api/*", async (c, next) => {
  const origin = c.req.header("Origin");
  const allowedOrigins = parseAllowedOrigins(c.env?.ALLOWED_ORIGINS);

  if (origin && !isOriginAllowed(origin, allowedOrigins)) {
    return c.json(
      { error: `Origin '${origin}' is not permitted by CORS policy.` },
      403
    );
  }

  if (origin) {
    c.header("Access-Control-Allow-Origin", origin);
    c.header("Vary", "Origin");
  }
  c.header("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  c.header("Access-Control-Allow-Headers", "Content-Type, Authorization");

  if (c.req.method === "OPTIONS") {
    return c.body(null, 204);
  }

  await next();
  return;
});

app.get("/api/v1/health", (c) => {
  return c.json({
    status: "ok",
    mode: "schema-only",
    version: "1.0.0",
    llmConfigured: Boolean(c.env?.LLM_API_KEY?.trim()),
  });
});

async function handleSynthesize(
  c: Context<{ Bindings: ProxyEnv }>,
  requirePreviousAttempt: boolean
) {
  const rawBody = await c.req.text();
  const byteLength = new TextEncoder().encode(rawBody).byteLength;

  if (byteLength > MAX_PAYLOAD_BYTES) {
    return c.json(
      {
        error: `Payload exceeds 32KB schema-only limit (${byteLength} bytes).`,
      },
      413
    );
  }

  let jsonBody: unknown;
  try {
    jsonBody = JSON.parse(rawBody);
  } catch {
    return c.json({ error: "Request body must be valid JSON." }, 400);
  }

  const forbiddenKey = findForbiddenRawKey(jsonBody);
  if (forbiddenKey) {
    return c.json(
      {
        error: `Raw dataset field '${forbiddenKey}' is strictly forbidden. Only DatasetSchemaProfile is permitted.`,
      },
      400
    );
  }

  const parsed = SynthesizeRequestSchema.safeParse(jsonBody);
  if (!parsed.success) {
    return c.json(
      {
        error: "Invalid schema-only request payload.",
        issues: parsed.error.issues,
      },
      400
    );
  }

  if (requirePreviousAttempt && !parsed.data.previousAttempt) {
    return c.json(
      {
        error: "POST /api/v1/repair requires previousAttempt details.",
      },
      400
    );
  }

  const sanitizedRequest = {
    ...parsed.data,
    schema: sanitizeSchemaProfile(parsed.data.schema),
  };

  const apiKey = c.env?.LLM_API_KEY?.trim();
  if (apiKey) {
    try {
      const llmRes = await callLlmProvider(sanitizedRequest, c.env);
      return c.json(llmRes, 200);
    } catch (err) {
      const message = err instanceof Error ? err.message : "LLM synthesis failed";
      return c.json({ error: message }, 502);
    }
  }

  const offlineRes = offlineSynthesize(sanitizedRequest);
  return c.json(offlineRes, 200);
}

app.post("/api/v1/synthesize", (c) => handleSynthesize(c, false));
app.post("/api/v1/repair", (c) => handleSynthesize(c, true));

export { app };
export default app;
