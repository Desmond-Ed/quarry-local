# QuarryLocal Workspace Rules

## Hard Engineering & Privacy Invariants
1. **Zero Raw Row Exfiltration:** NEVER send raw dataset rows, sample string values, or uploaded file bytes to `apps/proxy`, any LLM API, or Neon Postgres. Only `DatasetSchemaProfile` (table name, column name, DuckDB type, null %, distinct count, and numeric min/max) may leave the browser.
2. **Strict Read-Only SQL AST Gate:** Every LLM-generated or user-run SQL string in `packages/sql-guard` MUST pass AST parsing and static validation BEFORE reaching `conn.query()`. Allow ONLY single-statement `SELECT` (including CTE `WITH ... SELECT`). Unconditionally block DDL, DML, `PRAGMA`, `COPY`, `ATTACH`, `CALL`, `INSTALL`, `LOAD`, and external I/O functions (`read_csv*`, `read_parquet*`, `read_json*`, `http*`).
3. **Bounded Self-Healing Loop:** The agent controller MUST enforce `MAX_REPAIR_ATTEMPTS = 2` and a per-query execution timeout, and never auto-retry a query rejected by the SQL AST security guardrail (only retry DuckDB syntax/binder errors).
4. **Browser Memory & Web Worker Safety:** All DuckDB-WASM execution MUST run inside a Web Worker with `LIMIT 1000` enforced on display previews (while preserving exact total row counts) so large Parquet files never freeze the React main thread.
5. **Cloudflare Workers Compatibility:** `apps/proxy` and `packages/sql-guard` must use Web Standard APIs only (no Node-only `fs`, `net`, or `node:crypto` imports).
6. **TypeScript Strictness & Verification Gate:** `strict: true`, `noUncheckedIndexedAccess: true`, zero `any`. Every change must pass `pnpm typecheck && pnpm test` before completion.
