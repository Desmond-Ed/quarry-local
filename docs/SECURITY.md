# Security & Privacy Threat Model (`SECURITY.md`)

QuarryLocal is designed around two hard security invariants: **zero raw row exfiltration** and **strictly read-only local SQL execution**.

## 1. Zero Raw Row Exfiltration
- **In-Browser Execution:** Uploaded CSV, JSON, and Parquet files are read directly inside the browser's `@duckdb/duckdb-wasm` Web Worker via `registerFileBuffer`. No file bytes are uploaded to any server.
- **Schema-Only Serialization (`packages/sql-guard/src/schema-serializer.ts`):** Only `DatasetSchemaProfile` (table names, column names, DuckDB types, nullability, distinct counts, null percentages, and numeric/date min/max bounds) may leave the browser.
- **String Cell Stripping:** `isNumericOrDateDuckDbType` + `sanitizeSchemaProfile` strip `minNumericOrDate`/`maxNumericOrDate` from `VARCHAR`/`TEXT`/`BOOLEAN` columns and reject any string bound not matching numeric or ISO-8601 date patterns.
- **Strict Proxy Rejection (`apps/proxy/src/index.ts`):** `SynthesizeRequestSchema` uses `.strict()` and the proxy explicitly rejects payloads exceeding 32 KB (`HTTP 413`) or containing raw row keys (`rows`, `rawRows`, `data`, `records`, `samples`, `sampleValues`, `fileBytes`, `csv`).

## 2. Dual-Layer Read-Only SQL AST Guardrail (`packages/sql-guard/src/validator.ts`)
Prompt injection inside a natural-language question or a compromised upstream LLM response cannot execute arbitrary DuckDB commands because every SQL query passes two independent static checks before `conn.query()`:
1. **Layer 1 — Deterministic Lexer & Blocklist:**
   - Strips `--` and nested `/* ... */` comments (rejecting unclosed comments, unclosed quotes, and dollar-quoted strings).
   - Rejects multi-statement `;` batches (`MULTI_STATEMENT`).
   - Blocks control, DDL, and DML keywords (`PRAGMA`, `COPY`, `ATTACH`, `DETACH`, `INSTALL`, `LOAD`, `CALL`, `EXPORT`, `IMPORT`, `CREATE`, `DROP`, `ALTER`, `INSERT`, `UPDATE`, `DELETE`, `TRUNCATE`, `MERGE`, `SET`, etc.).
   - Blocks external I/O and DuckDB introspection functions (`read_csv*`, `read_parquet*`, `read_json*`, `http_*`, `glob`, `sqlite_*`, `postgres_*`, `duckdb_*`, `current_setting`, `getenv`, etc.).
   - Blocks quoted file paths and URLs in `FROM`/`JOIN` clauses (`UNQUOTED_FILE_PATH_SOURCE`).
2. **Layer 2 — `node-sql-parser` (PostgreSQL Dialect) AST Walk:**
   - Verifies a single top-level `select` AST node (no `SELECT ... INTO`).
   - Recursively inspects CTEs (`with`), compound queries (`_next`), and subqueries for any mutating node or blocked function.
   - Enforces a preview bound (`LIMIT 1000` by default) to protect browser memory.

## 3. Bounded Self-Healing Loop (`packages/sql-guard/src/self-heal.ts`)
- Retries are hard-capped at `MAX_REPAIR_ATTEMPTS = 2` (at most 3 total attempts) with a per-query execution timeout.
- Security guardrail rejections (`!verdict.allowed`) abort immediately with **0 retries** so a blocked injection can never iterate.
