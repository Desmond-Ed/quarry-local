# Architecture & Engineering Trade-Offs (`TRADEOFFS.md`)

## 1. Browser DuckDB-WASM vs. Backend Analytical Database
- **Choice:** `@duckdb/duckdb-wasm` running inside a dedicated browser Web Worker.
- **Benefit:** `$0` server compute, zero file upload latency for local CSV/Parquet files, and strict data residency (sensitive rows never leave the user's machine).
- **Trade-Off:** Dataset size is bounded by browser tab WASM memory (~1–2 GB practical ceiling depending on device), whereas a server-side DuckDB or warehouse scales to tens of GBs.

## 2. `node-sql-parser` (PostgreSQL Dialect) + Deterministic Lexer vs. Full DuckDB C++ Parser
- **Choice:** Dual-layer TypeScript static guardrail combining a custom SQL lexer/blocklist with `node-sql-parser` (`PostgreSQL` dialect).
- **Benefit:** Runs identically in both the browser and Cloudflare Workers using pure Web Standard APIs with zero native bindings or WASM double-instantiation.
- **Trade-Off:** Some DuckDB-specific syntactic sugar (e.g., `EXCLUDE`, `COLUMNS(...)`, `PIVOT`, `SUMMARIZE`) is intentionally rejected or normalized to standard PostgreSQL-compatible `SELECT` / `WITH` / `GROUP BY` / window syntax.

## 3. Single-Threaded `eh` / `mvp` WASM Bundles via jsDelivr CDN vs. Bundled / Multi-Threaded `COI`
- **Choice:** Standard `mvp` / `eh` Web Worker bundles loaded from jsDelivr CDN (`duckdb.getJsDelivrBundles()`) via a Blob `importScripts(...)` wrapper.
- **Benefit:** Keeps `apps/web/dist/` well under Cloudflare Pages' 25 MiB per-file static asset limit (since `duckdb-eh.wasm` is ~35.9 MB and `duckdb-mvp.wasm` is ~41.3 MB) and works out of the box without requiring strict `Cross-Origin-Opener-Policy` / `Cross-Origin-Embedder-Policy` headers.
- **Trade-Off:** Single-threaded WASM execution rather than `SharedArrayBuffer` pthreads and requires client browser access to `cdn.jsdelivr.net` on first load (cached thereafter); still executes analytical queries over tens/hundreds of thousands of rows in milliseconds.

## 4. Schema-Only Prompting vs. Few-Shot Sample Rows
- **Choice:** Send only `DatasetSchemaProfile` (types, null ratios, distinct counts, numeric/date min/max) and never string sample rows.
- **Benefit:** Mathematically eliminates PII/PHI row leakage to third-party LLM providers.
- **Trade-Off:** When string columns contain non-obvious categorical codes (e.g. `'Paid'` vs `'PAID'`), first-pass Text-to-SQL accuracy relies on clean column naming or the bounded 2-retry self-healing loop.
