import { z } from "zod";

export const MAX_REPAIR_ATTEMPTS = 2 as const;
export const DEFAULT_PREVIEW_LIMIT = 1000 as const;

export const ColumnProfileSchema = z
  .object({
    name: z.string().min(1).max(128),
    duckdbType: z.string().min(1).max(64),
    nullable: z.boolean(),
    distinctCount: z.number().int().nonnegative().optional(),
    nullPercentage: z.number().min(0).max(100).optional(),
    // Numeric/Date bounds ONLY — NEVER string sample values
    minNumericOrDate: z.union([z.number(), z.string()]).optional(),
    maxNumericOrDate: z.union([z.number(), z.string()]).optional(),
  })
  .strict();
export type ColumnProfile = z.infer<typeof ColumnProfileSchema>;

export const TableProfileSchema = z
  .object({
    tableName: z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]*$/),
    rowCount: z.number().int().nonnegative(),
    columns: z.array(ColumnProfileSchema).min(1).max(200),
  })
  .strict();
export type TableProfile = z.infer<typeof TableProfileSchema>;

export const DatasetSchemaProfileSchema = z
  .object({
    tables: z.array(TableProfileSchema).min(1).max(20),
  })
  .strict();
export type DatasetSchemaProfile = z.infer<typeof DatasetSchemaProfileSchema>;

export const ChartSpecSchema = z
  .object({
    type: z.enum(["table", "bar", "line", "area"]),
    xKey: z.string().optional(),
    yKeys: z.array(z.string()).default([]),
    title: z.string().max(120).optional(),
  })
  .strict();
export type ChartSpec = z.infer<typeof ChartSpecSchema>;

export type SqlBlockReason =
  | "PARSE_ERROR"
  | "MULTI_STATEMENT"
  | "NON_SELECT_STATEMENT"
  | "FORBIDDEN_KEYWORD_OR_PRAGMA"
  | "FORBIDDEN_EXTERNAL_IO_FUNCTION"
  | "UNQUOTED_FILE_PATH_SOURCE";

export interface SqlAstVerdict {
  allowed: boolean;
  sanitizedSql?: string;
  blockReason?: SqlBlockReason;
  detail: string;
  limitApplied: boolean;
}

export const SynthesizeRequestSchema = z
  .object({
    question: z.string().min(2).max(1000),
    schema: DatasetSchemaProfileSchema,
    previousAttempt: z
      .object({
        failedSql: z.string().max(8000),
        duckdbError: z.string().max(2000),
        attemptNumber: z.number().int().min(1).max(MAX_REPAIR_ATTEMPTS),
      })
      .strict()
      .optional(),
  })
  .strict();
export type SynthesizeRequest = z.infer<typeof SynthesizeRequestSchema>;

export const SynthesizeResponseSchema = z
  .object({
    sql: z.string().min(1).max(8000),
    explanation: z.string().max(1000),
    chartSpec: ChartSpecSchema,
    providerUsed: z.string().min(1).max(128),
  })
  .strict();
export type SynthesizeResponse = z.infer<typeof SynthesizeResponseSchema>;

export interface SelfHealTraceStep {
  attempt: number;
  sql: string;
  explanation: string;
  providerUsed: string;
  astVerdict: SqlAstVerdict;
  duckdbError?: string;
  durationMs: number;
}

export interface SelfHealResult<TResult> {
  status: "success" | "blocked" | "failed";
  finalSql?: string;
  explanation?: string;
  chartSpec?: ChartSpec;
  providerUsed?: string;
  result?: TResult;
  error?: string;
  blockReason?: SqlBlockReason;
  attempts: number;
  healed: boolean;
  trace: SelfHealTraceStep[];
}
