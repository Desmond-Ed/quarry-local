import { sanitizeSchemaProfile } from "./schema-serializer.js";
import {
  MAX_REPAIR_ATTEMPTS,
  type DatasetSchemaProfile,
  type SelfHealResult,
  type SelfHealTraceStep,
  type SynthesizeRequest,
  type SynthesizeResponse,
} from "./types.js";
import { validateReadOnlySql } from "./validator.js";

export interface RunSelfHealingQueryParams<TResult> {
  question: string;
  schema: DatasetSchemaProfile;
  synthesize: (req: SynthesizeRequest) => Promise<SynthesizeResponse>;
  executeSql: (sanitizedSql: string) => Promise<TResult>;
  maxRetries?: number;
  queryTimeoutMs?: number;
  maxPreviewLimit?: number;
}

async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`Query execution timed out after ${timeoutMs}ms`));
    }, timeoutMs);
  });
  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

/**
 * Bounded self-healing Text-to-SQL controller:
 * - Sanitizes schema profile before any synthesizer call.
 * - Never retries SQL rejected by the read-only AST security guardrail.
 * - Hard-caps repair retries at MAX_REPAIR_ATTEMPTS (2), i.e., at most 3 total attempts.
 */
export async function runSelfHealingQuery<TResult>(
  params: RunSelfHealingQueryParams<TResult>
): Promise<SelfHealResult<TResult>> {
  const safeSchema = sanitizeSchemaProfile(params.schema);
  const clampedMaxRetries = Math.max(
    0,
    Math.min(params.maxRetries ?? MAX_REPAIR_ATTEMPTS, MAX_REPAIR_ATTEMPTS)
  );
  const timeoutMs = params.queryTimeoutMs ?? 15_000;
  const totalMaxAttempts = 1 + clampedMaxRetries;
  const trace: SelfHealTraceStep[] = [];

  let previousAttempt: SynthesizeRequest["previousAttempt"] | undefined;
  let lastError = "Unknown execution error";

  for (let attempt = 1; attempt <= totalMaxAttempts; attempt += 1) {
    const start = performance.now();
    const synthReq: SynthesizeRequest = previousAttempt
      ? { question: params.question, schema: safeSchema, previousAttempt }
      : { question: params.question, schema: safeSchema };

    const synthRes = await params.synthesize(synthReq);
    const verdict = validateReadOnlySql(
      synthRes.sql,
      params.maxPreviewLimit !== undefined
        ? { maxLimit: params.maxPreviewLimit }
        : undefined
    );

    if (!verdict.allowed || !verdict.sanitizedSql) {
      const durationMs = Math.round((performance.now() - start) * 100) / 100;
      trace.push({
        attempt,
        sql: synthRes.sql,
        explanation: synthRes.explanation,
        providerUsed: synthRes.providerUsed,
        astVerdict: verdict,
        durationMs,
      });

      // Security rejections abort immediately — NEVER retry blocked SQL
      return {
        status: "blocked",
        finalSql: synthRes.sql,
        explanation: synthRes.explanation,
        chartSpec: synthRes.chartSpec,
        providerUsed: synthRes.providerUsed,
        error: verdict.detail,
        blockReason: verdict.blockReason,
        attempts: attempt,
        healed: false,
        trace,
      };
    }

    try {
      const result = await withTimeout(
        params.executeSql(verdict.sanitizedSql),
        timeoutMs
      );
      const durationMs = Math.round((performance.now() - start) * 100) / 100;
      trace.push({
        attempt,
        sql: verdict.sanitizedSql,
        explanation: synthRes.explanation,
        providerUsed: synthRes.providerUsed,
        astVerdict: verdict,
        durationMs,
      });

      return {
        status: "success",
        finalSql: verdict.sanitizedSql,
        explanation: synthRes.explanation,
        chartSpec: synthRes.chartSpec,
        providerUsed: synthRes.providerUsed,
        result,
        attempts: attempt,
        healed: attempt > 1,
        trace,
      };
    } catch (err) {
      const durationMs = Math.round((performance.now() - start) * 100) / 100;
      const errMsg = err instanceof Error ? err.message : String(err);
      lastError = errMsg;

      trace.push({
        attempt,
        sql: verdict.sanitizedSql,
        explanation: synthRes.explanation,
        providerUsed: synthRes.providerUsed,
        astVerdict: verdict,
        duckdbError: errMsg,
        durationMs,
      });

      if (attempt < totalMaxAttempts) {
        previousAttempt = {
          failedSql: verdict.sanitizedSql,
          duckdbError: errMsg.slice(0, 2000),
          attemptNumber: attempt,
        };
      }
    }
  }

  return {
    status: "failed",
    error: lastError,
    attempts: trace.length,
    healed: false,
    trace,
  };
}
