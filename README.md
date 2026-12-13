# QuarryLocal (`quarry-local`)

[![CI](https://github.com/Desmond-Ed/quarry-local/actions/workflows/ci.yml/badge.svg)](https://github.com/Desmond-Ed/quarry-local/actions/workflows/ci.yml)
[![Live Demo](https://img.shields.io/badge/Live%20Demo-Cloudflare%20Workers-F38020?logo=cloudflare&logoColor=white)](https://quarry-local.sluicewall.workers.dev)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

**Zero-Backend "Chat With Your Data" Workbench** powered by **DuckDB-WASM**, **Dual-Layer SQL AST Guardrails**, **Zero-Row Schema Serialization**, and a **Bounded Self-Healing Agent Loop** — running with **$0 server compute** because the user's browser is the analytical engine.

---

## Live Deployment

- **Web Workbench (Cloudflare Workers Static Assets):** https://quarry-local.sluicewall.workers.dev
- **Stateless Schema-Only Proxy (Cloudflare Workers + Hono):** https://quarry-local-proxy.sluicewall.workers.dev
- **GitHub Repository:** https://github.com/Desmond-Ed/quarry-local

> **Optional Live LLM Configuration:** The deployed proxy runs out-of-the-box in zero-cost `offline-deterministic` schema-only mode (`LLM_API_KEY` unset). To enable live LLM synthesis via Groq / OpenAI-compatible providers, configure the secret with Wrangler (never commit keys):
> ```bash
> pnpm --filter @quarrylocal/proxy exec wrangler secret put LLM_API_KEY
> ```

---

## System Architecture

```mermaid
flowchart LR
    File["Local CSV / Parquet / JSON\n(Never Uploaded to Server)"] -->|"Zero-Copy File Handle"| Duck["DuckDB-WASM Web Worker\n(Browser Compute + Apache Arrow)"]
    Duck -->|"Extract Schema Profile ONLY\n(Columns, Types, Cardinality)"| Agent["Browser Agent Controller\n(Bounded Self-Healing Loop <= 2 Retries)"]

    Agent -->|"POST /api/v1/synthesize\n(Question + Schema Profile Only)"| Proxy["Stateless LLM Proxy\n(Cloudflare Workers + Hono)"]
    Proxy <-->|"Structured SQL + ChartSpec"| LLM["Free LLM Pool\n(Google AI Studio / Groq / CordonRelay)"]

    Proxy -->|"Candidate SQL"| AST["Dual-Layer SQL AST Guardrail\n(node-sql-parser + Blocked Pragmas/Functions)"]
    AST -->|"REJECTED (DDL/DML/HTTP/FS)"| Block["Deterministic Block + Explain"]
    AST -->|"VERIFIED READ-ONLY SELECT"| Duck
    Duck -->|"DuckDB Execution Error"| Agent
    Duck -->|"Arrow Table Result (< 50ms)"| UI["Interactive Grid + Auto-Chart UI\n(Cloudflare Pages + React + Recharts)"]
    UI -.->|"Optional Saved Queries / Eval Runs\n(Zero User Data)"| Neon[("Neon Free Postgres")]
```

---

## Core Engineering & Privacy Guarantees

1. **Zero Raw Row Exfiltration:** Datasets stay 100% inside the browser's `@duckdb/duckdb-wasm` Web Worker. Only `DatasetSchemaProfile` (table name, column name, DuckDB type, null %, distinct count, and numeric/date min/max) is serialized by `packages/sql-guard/src/schema-serializer.ts`.
2. **Dual-Layer Read-Only SQL AST Gate (`packages/sql-guard/src/validator.ts`):**
   - **Layer 1:** Character-level lexer stripping `--` and nested `/* ... */` comments, rejecting stacked `;` statements, DDL/DML/control keywords (`PRAGMA`, `COPY`, `ATTACH`, `INSTALL`, `LOAD`, `DROP`, `DELETE`, `UPDATE`, `INSERT`), external I/O functions (`read_csv*`, `read_parquet*`, `read_json*`, `http_*`, `duckdb_*`), and quoted file/URL sources in `FROM`/`JOIN`.
   - **Layer 2:** Full AST walk via `node-sql-parser` (PostgreSQL dialect) verifying single-statement `SELECT` / `WITH ... SELECT` and enforcing preview `LIMIT 1000`.
3. **Bounded Self-Healing Agent Loop (`packages/sql-guard/src/self-heal.ts`):** Retries DuckDB binder/syntax errors at most **2 times** (`MAX_REPAIR_ATTEMPTS = 2`) with a per-query timeout, and **aborts immediately (0 retries)** on SQL AST security rejections.
4. **Stateless Edge Proxy (`apps/proxy`):** Cloudflare Workers + Hono endpoint enforcing strict CORS origins, a 32 KB payload cap (`HTTP 413`), and Zod `.strict()` schema validation—plus a deterministic offline synthesizer when `LLM_API_KEY` is unset.

---

## Reproducible Benchmark Results (`pnpm run benchmark`)

| Metric | Result | Target |
| --- | --- | --- |
| Adversarial SQL AST Block Precision | 15/15 (100.0%) | 100.0% |
| Zero Retry on AST Security Block | PASS (1 attempt) | 0 retries |
| Analytical Query AST Pass Rate | 30/30 (100.0%) | 100.0% |
| Self-Healing Recovery Rate (<=2 retries) | 5/5 (100.0%) | 100.0% |
| Raw String Cell Leaks in Outbound JSON | 0 | 0 |
| Max Outbound Schema Payload Size | 1125 bytes | < 8,192 bytes |
| Avg Offline Synthesis + AST Latency | 9.19 ms | < 50 ms |

---

## Quickstart

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm run benchmark
```

Run local development servers in two terminals:

```bash
# Terminal 1 — Stateless Hono Proxy (http://127.0.0.1:8787)
pnpm dev:proxy

# Terminal 2 — React + DuckDB-WASM Workbench (http://localhost:5173)
pnpm dev:web
```

Build production static assets:

```bash
pnpm --filter @quarrylocal/web build
```

---

## Documentation
- [Security & Privacy Threat Model](docs/SECURITY.md)
- [Architecture & Engineering Trade-Offs](docs/TRADEOFFS.md)
- [Master Specification](plans/full-spec.md)
