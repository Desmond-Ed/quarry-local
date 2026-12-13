# Milestone 1 Core Specification — QuarryLocal v1.0

## 1. Objective
Scaffold the QuarryLocal pnpm monorepo (`packages/sql-guard`, `apps/proxy`, `apps/web`, `benchmarks/`, `migrations/`), freeze the privacy-preserving `DatasetSchemaProfile`, `SqlAstVerdict`, and `ChartSpec` contracts, bundle two synthetic demo CSV datasets, and verify a passing Vitest + `@cloudflare/vitest-pool-workers` + Vite build baseline.

## 2. Monorepo Layout & Tooling
- **Package Manager:** `pnpm` (`pnpm-workspace.yaml`: `apps/*`, `packages/*`)
- **TypeScript:** v5.7+ (`tsconfig.base.json`: `strict: true`, `noUncheckedIndexedAccess: true`, `target: "ES2022"`, `moduleResolution: "Bundler"`)
- **Workspaces:**
  - `packages/sql-guard` (`@quarrylocal/sql-guard`): Pure Web-Standard TS + `zod` + `node-sql-parser` (AST validator, schema serializer, self-healing controller).
  - `apps/proxy` (`@quarrylocal/proxy`): Cloudflare Workers + Hono stateless LLM synthesis/repair proxy (`@cloudflare/vitest-pool-workers`).
  - `apps/web` (`@quarrylocal/web`): Vite + React + Tailwind + `@duckdb/duckdb-wasm` + `apache-arrow` + Recharts.
  - `migrations/`: Optional Neon Postgres DDL (`0001_saved_queries.sql`).

## 3. Canonical Contracts (`packages/sql-guard/src/types.ts`)
```ts
import { z } from "zod";

export const ColumnProfileSchema = z.object({
  name: z.string().min(1).max(128),
  duckdbType: z.string().min(1).max(64),
  nullable: z.boolean(),
  distinctCount: z.number().int().nonnegative().optional(),
  nullPercentage: z.number().min(0).max(100).optional(),
  // Numeric/Date bounds ONLY — NEVER string sample values
  minNumericOrDate: z.union([z.number(), z.string()]).optional(),
  maxNumericOrDate: z.union([z.number(), z.string()]).optional(),
});

export const TableProfileSchema = z.object({
  tableName: z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]*$/),
  rowCount: z.number().int().nonnegative(),
  columns: z.array(ColumnProfileSchema).min(1).max(200),
});

export const DatasetSchemaProfileSchema = z.object({
  tables: z.array(TableProfileSchema).min(1).max(20),
});
export type DatasetSchemaProfile = z.infer<typeof DatasetSchemaProfileSchema>;

export const ChartSpecSchema = z.object({
  type: z.enum(["table", "bar", "line", "area"]),
  xKey: z.string().optional(),
  yKeys: z.array(z.string()).default([]),
  title: z.string().max(120).optional(),
});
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

export const SynthesizeRequestSchema = z.object({
  question: z.string().min(2).max(1000),
  schema: DatasetSchemaProfileSchema,
  previousAttempt: z
    .object({
      failedSql: z.string().max(8000),
      duckdbError: z.string().max(2000),
      attemptNumber: z.number().int().min(1).max(2),
    })
    .optional(),
});
export type SynthesizeRequest = z.infer<typeof SynthesizeRequestSchema>;

export const SynthesizeResponseSchema = z.object({
  sql: z.string().min(1).max(8000),
  explanation: z.string().max(1000),
  chartSpec: ChartSpecSchema,
  providerUsed: z.string(),
});
export type SynthesizeResponse = z.infer<typeof SynthesizeResponseSchema>;
```

## 4. Bundled Zero-PII Demo Datasets (`apps/web/public/datasets/`)
1. `clinic_claims.csv` (~250 synthetic rows): `claim_id, department, procedure_code, payer_type, billed_amount, paid_amount, claim_status, service_date` (zero real patient names or PHI).
2. `retail_orders.csv` (~300 synthetic rows): `order_id, region, category, channel, units, unit_price, discount_pct, order_date`.

## 5. Milestone 1 Acceptance Criteria
1. `pnpm install` resolves cleanly across all workspaces.
2. `packages/sql-guard` exports all Zod schemas and a passing baseline unit test suite.
3. `apps/proxy` exposes `GET /api/v1/health` (`{ status: "ok", mode: "schema-only" }`) and stubbed `POST /api/v1/synthesize` rejecting payloads without valid `DatasetSchemaProfile`.
4. `apps/web` builds cleanly (`pnpm --filter @quarrylocal/web build`) with both synthetic CSV files in `public/datasets/`.
5. `pnpm typecheck && pnpm test` exits `0` in under 5 seconds.
