import {
  SynthesizeResponseSchema,
  serializeSchemaForPrompt,
  type SynthesizeRequest,
  type SynthesizeResponse,
} from "@quarrylocal/sql-guard/schema";
import type { ProxyEnv } from "./env.js";

interface ChatCompletionsPayload {
  choices?: Array<{
    message?: {
      content?: string;
    };
  }>;
}

const SYSTEM_PROMPT = [
  "You are QuarryLocal's Text-to-SQL compiler for DuckDB (PostgreSQL-compatible SQL).",
  "You ONLY receive anonymized schema metadata (table names, column names, types, null %, distinct count, and numeric/date bounds). Never assume or invent raw cell values.",
  "Rules:",
  "1. Output strictly a single read-only SELECT statement (or WITH ... SELECT). Never output DDL, DML, PRAGMA, COPY, ATTACH, INSTALL, LOAD, or read_csv/read_parquet/http functions.",
  "2. Use exact table and column identifiers from the provided schema.",
  "3. For date columns stored as DATE or VARCHAR ISO dates, use CAST(col AS DATE) before DATE_TRUNC.",
  '4. Return valid JSON ONLY with keys: "sql" (string), "explanation" (string), "chartSpec" ({ "type": "table" | "bar" | "line" | "area", "xKey"?: string, "yKeys": string[], "title"?: string }).',
].join("\n");

export async function callLlmProvider(
  req: SynthesizeRequest,
  env: ProxyEnv
): Promise<SynthesizeResponse> {
  const schemaText = serializeSchemaForPrompt(req.schema);
  const parts: string[] = [
    "Schema Profile (zero raw rows):",
    schemaText,
    "",
    `User Question: ${req.question}`,
  ];

  if (req.previousAttempt) {
    parts.push(
      "",
      `Previous Attempt #${req.previousAttempt.attemptNumber} Failed:`,
      `Failed SQL:\n${req.previousAttempt.failedSql}`,
      `DuckDB Error:\n${req.previousAttempt.duckdbError}`,
      "Fix the SQL error using ONLY columns/tables present in the Schema Profile."
    );
  }

  const baseUrl = env.LLM_BASE_URL.replace(/\/+$/, "");
  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${env.LLM_API_KEY ?? ""}`,
    },
    body: JSON.stringify({
      model: env.LLM_MODEL,
      temperature: 0,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: parts.join("\n") },
      ],
    }),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(
      `Upstream LLM provider returned ${response.status}: ${errText.slice(0, 300)}`
    );
  }

  const data = (await response.json()) as ChatCompletionsPayload;
  const content = data.choices?.[0]?.message?.content;
  if (!content) {
    throw new Error("Upstream LLM provider returned an empty response.");
  }

  const parsedJson = JSON.parse(content) as Record<string, unknown>;
  const validated = SynthesizeResponseSchema.parse({
    ...parsedJson,
    providerUsed: env.LLM_MODEL,
  });
  return validated;
}
