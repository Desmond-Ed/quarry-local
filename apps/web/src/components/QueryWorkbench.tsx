import type {
  SelfHealTraceStep,
  SqlAstVerdict,
  SqlBlockReason,
} from "@quarrylocal/sql-guard";
import {
  AlertTriangle,
  ArrowRight,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Wrench,
} from "lucide-react";

interface QueryWorkbenchProps {
  activeTable: string | null;
  mode: "nl" | "sql";
  question: string;
  sqlInput: string;
  running: boolean;
  verdict: SqlAstVerdict | null;
  trace: SelfHealTraceStep[];
  error: string | null;
  onModeChange: (mode: "nl" | "sql") => void;
  onQuestionChange: (q: string) => void;
  onSqlInputChange: (sql: string) => void;
  onRunNaturalLanguage: (overrideQuestion?: string) => void;
  onRunDirectSql: (overrideSql?: string) => void;
  onInspectSqlAst: () => void;
}

interface PromptChip {
  label: string;
  prompt: string;
}

const CLINIC_CHIPS: PromptChip[] = [
  {
    label: "Monthly trend",
    prompt: "Monthly billed vs paid trend over time",
  },
  {
    label: "Denials by dept",
    prompt: "Denied claims count and billed amount by department",
  },
  {
    label: "Denial rate %",
    prompt: "Denial rate percentage by payer type",
  },
];

const RETAIL_CHIPS: PromptChip[] = [
  {
    label: "Monthly trend",
    prompt: "Monthly net revenue trend",
  },
  {
    label: "Revenue by region",
    prompt: "Net revenue and units sold by region",
  },
  {
    label: "Avg discount %",
    prompt: "Average discount percentage by category",
  },
];

const BLOCK_GUIDANCE: Record<
  SqlBlockReason,
  { layer: string; summary: string; why: string }
> = {
  MULTI_STATEMENT: {
    layer: "Layer 1 · Lexer & Policy Gate",
    summary: "Stacked multi-statement SQL is prohibited.",
    why: "Preventing semicolon-separated statements stops piggybacked DDL/DML injection attacks (e.g., '; DROP TABLE ...').",
  },
  FORBIDDEN_KEYWORD_OR_PRAGMA: {
    layer: "Layer 1 · Lexer & Policy Gate",
    summary: "Destructive DDL/DML or engine control keyword detected.",
    why: "QuarryLocal enforces strict read-only analytics. Commands like DROP, DELETE, UPDATE, INSERT, COPY, PRAGMA, ATTACH, and LOAD are unconditionally blocked.",
  },
  FORBIDDEN_EXTERNAL_IO_FUNCTION: {
    layer: "Layer 1 · Lexer & Policy Gate",
    summary: "External file or network I/O function blocked.",
    why: "Blocking read_parquet(), read_csv(), read_json(), and http_*() inside user queries prevents SSRF and unauthorized data exfiltration.",
  },
  UNQUOTED_FILE_PATH_SOURCE: {
    layer: "Layer 1 · Lexer & Policy Gate",
    summary: "Direct file/URL source in FROM or JOIN is prohibited.",
    why: "Queries may only reference tables already loaded into the local in-memory DuckDB catalog.",
  },
  NON_SELECT_STATEMENT: {
    layer: "Layer 2 · AST Read-Only Verifier",
    summary: "AST root node is not a read-only SELECT statement.",
    why: "Every statement is parsed into an Abstract Syntax Tree; only single-statement SELECT (including CTE WITH ... SELECT) is permitted.",
  },
  PARSE_ERROR: {
    layer: "Layer 2 · AST Read-Only Verifier",
    summary: "SQL could not be safely parsed into a verified read-only AST.",
    why: "Unparseable or dialect-obfuscated SQL fails closed rather than being forwarded to DuckDB-WASM.",
  },
};

export function QueryWorkbench({
  activeTable,
  mode,
  question,
  sqlInput,
  running,
  verdict,
  trace,
  error,
  onModeChange,
  onQuestionChange,
  onSqlInputChange,
  onRunNaturalLanguage,
  onRunDirectSql,
  onInspectSqlAst,
}: QueryWorkbenchProps) {
  const targetTable = activeTable ?? "clinic_claims";
  const promptChips: PromptChip[] =
    activeTable === "retail_orders"
      ? RETAIL_CHIPS
      : activeTable === "clinic_claims" || !activeTable
        ? CLINIC_CHIPS
        : [
            {
              label: "Preview rows",
              prompt: `Show first 25 rows of ${targetTable}`,
            },
            {
              label: "Row count",
              prompt: `Count total rows in ${targetTable}`,
            },
            {
              label: "Summarize table",
              prompt: `Summarize ${targetTable}`,
            },
          ];

  const handleResetSafeSql = () => {
    const safeSql = `SELECT * FROM ${targetTable} LIMIT 25`;
    onSqlInputChange(safeSql);
    onRunDirectSql(safeSql);
  };

  const isBlocked = Boolean(verdict && !verdict.allowed);
  const blockInfo = verdict?.blockReason
    ? BLOCK_GUIDANCE[verdict.blockReason]
    : null;
  const showSeparateError = Boolean(error && (!verdict || verdict.allowed));
  const selfHealed = trace.length > 1;

  return (
    <section
      aria-label="Query workbench"
      className="flex flex-col gap-3 rounded-lg border border-slate-800 bg-slate-900/70 p-3.5"
    >
      {/* Mode Tabs */}
      <div
        role="tablist"
        aria-label="Query mode"
        className="flex items-center gap-5 border-b border-slate-800"
      >
        <button
          type="button"
          role="tab"
          aria-selected={mode === "nl"}
          onClick={() => onModeChange("nl")}
          className={`-mb-px border-b-2 pb-2 text-xs font-medium transition ${
            mode === "nl"
              ? "border-[#06B6D4] text-slate-100"
              : "border-transparent text-slate-400 hover:text-slate-200"
          }`}
        >
          Ask in English
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === "sql"}
          onClick={() => onModeChange("sql")}
          className={`-mb-px border-b-2 pb-2 text-xs font-medium transition ${
            mode === "sql"
              ? "border-[#06B6D4] text-slate-100"
              : "border-transparent text-slate-400 hover:text-slate-200"
          }`}
        >
          SQL
        </button>
      </div>

      {/* Query Input */}
      {mode === "nl" ? (
        <div className="flex flex-col gap-2">
          <div className="flex flex-col gap-2 sm:flex-row">
            <label htmlFor="nl-question-input" className="sr-only">
              Ask a question in English about your local dataset
            </label>
            <input
              id="nl-question-input"
              type="text"
              value={question}
              onChange={(e) => onQuestionChange(e.target.value)}
              onKeyDown={(e) => {
                if (
                  e.key === "Enter" &&
                  !running &&
                  activeTable &&
                  question.trim().length >= 2
                ) {
                  onRunNaturalLanguage();
                }
              }}
              placeholder={
                activeTable
                  ? `Ask a question about ${activeTable}...`
                  : "Loading local dataset..."
              }
              className="w-full flex-1 rounded-md border border-slate-700/90 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder-slate-500 transition focus:border-slate-500 focus:outline-none"
            />
            <button
              type="button"
              disabled={running || !activeTable || question.trim().length < 2}
              onClick={() => onRunNaturalLanguage()}
              className="flex shrink-0 items-center justify-center gap-1.5 rounded-md bg-[#06B6D4] px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-[#0891B2] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {running ? (
                <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{running ? "Running…" : "Run"}</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {promptChips.map((chip) => {
              const isSelected = question === chip.prompt;
              return (
                <button
                  key={chip.label}
                  type="button"
                  disabled={running || !activeTable}
                  onClick={() => {
                    onQuestionChange(chip.prompt);
                    onRunNaturalLanguage(chip.prompt);
                  }}
                  className={`rounded-md border px-2.5 py-1 text-[11px] transition disabled:cursor-not-allowed disabled:opacity-50 ${
                    isSelected
                      ? "border-slate-600 bg-slate-800 text-slate-100"
                      : "border-slate-800 bg-slate-950/70 text-slate-400 hover:border-slate-700 hover:text-slate-200"
                  }`}
                >
                  {chip.label}
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <label htmlFor="sql-sandbox-input" className="sr-only">
            Read-only SQL query editor
          </label>
          <textarea
            id="sql-sandbox-input"
            rows={4}
            value={sqlInput}
            onChange={(e) => onSqlInputChange(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && !running) {
                e.preventDefault();
                onRunDirectSql();
              }
            }}
            placeholder={`SELECT * FROM ${targetTable} LIMIT 25`}
            className="font-mono w-full rounded-md border border-slate-700/90 bg-slate-950 p-2.5 text-xs leading-relaxed text-slate-100 placeholder-slate-500 transition focus:border-slate-500 focus:outline-none"
          />

          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-slate-500">
              Read-only DuckDB SQL ·{" "}
              <kbd className="rounded bg-slate-800 px-1 py-0.5 font-mono text-[10px] text-slate-400">
                Ctrl+↵
              </kbd>{" "}
              to run
            </span>
            <button
              type="button"
              disabled={running || sqlInput.trim().length === 0}
              onClick={() => onRunDirectSql()}
              className="flex items-center gap-1.5 rounded-md bg-[#06B6D4] px-4 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-[#0891B2] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {running ? (
                <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{running ? "Running…" : "Run"}</span>
            </button>
          </div>
        </div>
      )}

      {/* Active AST Security Block Alert (only renders when a block actually fires) */}
      {isBlocked && verdict && (
        <div
          role="alert"
          className="flex flex-col gap-2 rounded-md border border-rose-500/45 bg-rose-950/25 p-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded bg-rose-950/80 px-2 py-0.5 text-[11px] font-semibold text-rose-200">
                <ShieldAlert className="h-3.5 w-3.5 text-rose-400" aria-hidden="true" />
                BLOCKED · {verdict.blockReason ?? "POLICY_VIOLATION"}
              </span>
              {blockInfo && (
                <span className="font-mono text-[11px] text-rose-200/80">
                  {blockInfo.layer}
                </span>
              )}
            </div>
            <span className="font-mono text-[11px] text-slate-300">
              0 retries · Never reached DuckDB
            </span>
          </div>

          <p className="text-xs text-rose-100">
            {blockInfo ? blockInfo.summary : "Query blocked by read-only AST guardrail."}{" "}
            <span className="font-mono text-[11px] text-rose-200/90">
              ({verdict.detail})
            </span>
          </p>

          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            <button
              type="button"
              disabled={running || !activeTable}
              onClick={handleResetSafeSql}
              className="inline-flex items-center gap-1.5 rounded border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-200 transition hover:border-slate-600 hover:text-white disabled:opacity-50"
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              Preview {targetTable}
            </button>
            <button
              type="button"
              onClick={onInspectSqlAst}
              className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-300 transition hover:border-slate-600 hover:text-white"
            >
              Inspect in SQL &amp; AST
              <ArrowRight className="h-3 w-3" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {/* Active Self-Healing Retry Banner (only renders when a retry actually fired) */}
      {selfHealed && !isBlocked && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/40 bg-amber-950/25 px-3 py-2 text-xs text-amber-200"
        >
          <div className="flex items-center gap-2">
            <Wrench className="h-3.5 w-3.5 shrink-0 text-amber-400" aria-hidden="true" />
            <span>
              Auto-repaired query in <strong>{trace.length} attempts</strong> after a DuckDB binder error.
            </span>
          </div>
          <button
            type="button"
            onClick={onInspectSqlAst}
            className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-950/40 px-2 py-0.5 text-[11px] font-medium text-amber-200 transition hover:bg-amber-950/70"
          >
            View repair trace
            <ArrowRight className="h-3 w-3" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Non-Guardrail Runtime Error */}
      {showSeparateError && error && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-md border border-rose-500/40 bg-rose-950/25 p-2.5 text-xs text-rose-200"
        >
          <AlertTriangle
            className="mt-0.5 h-4 w-4 shrink-0 text-rose-400"
            aria-hidden="true"
          />
          <span>{error}</span>
        </div>
      )}
    </section>
  );
}
