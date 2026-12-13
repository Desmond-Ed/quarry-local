import type {
  SelfHealTraceStep,
  SqlAstVerdict,
} from "@quarrylocal/sql-guard";
import {
  AlertTriangle,
  CheckCircle2,
  Code2,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Wrench,
} from "lucide-react";

interface QueryWorkbenchProps {
  activeTable: string | null;
  mode: "nl" | "sql";
  question: string;
  sqlInput: string;
  running: boolean;
  verdict: SqlAstVerdict | null;
  explanation: string | null;
  trace: SelfHealTraceStep[];
  error: string | null;
  onModeChange: (mode: "nl" | "sql") => void;
  onQuestionChange: (q: string) => void;
  onSqlInputChange: (sql: string) => void;
  onRunNaturalLanguage: () => void;
  onRunDirectSql: () => void;
  onTestSelfHealDemo: () => void;
  onTestInjectionBlock: () => void;
}

const CLINIC_PROMPTS = [
  "Total billed and paid amounts by department",
  "Monthly billed vs paid trend over time",
  "Denied claims count and billed amount by department",
  "Denial rate percentage by payer type",
];

const RETAIL_PROMPTS = [
  "Net revenue by product category",
  "Monthly net revenue trend",
  "Net revenue and units sold by region",
  "Average discount percentage by category",
];

export function QueryWorkbench({
  activeTable,
  mode,
  question,
  sqlInput,
  running,
  verdict,
  explanation,
  trace,
  error,
  onModeChange,
  onQuestionChange,
  onSqlInputChange,
  onRunNaturalLanguage,
  onRunDirectSql,
  onTestSelfHealDemo,
  onTestInjectionBlock,
}: QueryWorkbenchProps) {
  const suggestions =
    activeTable === "retail_orders" ? RETAIL_PROMPTS : CLINIC_PROMPTS;

  return (
    <section className="flex flex-col gap-3 rounded-xl border border-slate-800 bg-slate-900/70 p-4">
      {/* Mode Switcher + Security/Heal Demo Triggers */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-lg border border-slate-700 bg-slate-950 p-0.5">
          <button
            type="button"
            onClick={() => onModeChange("nl")}
            className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
              mode === "nl"
                ? "bg-cyan-500/20 text-cyan-300"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            Natural Language
          </button>
          <button
            type="button"
            onClick={() => onModeChange("sql")}
            className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
              mode === "sql"
                ? "bg-cyan-500/20 text-cyan-300"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <Code2 className="h-3.5 w-3.5" />
            SQL AST Sandbox
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={running || !activeTable}
            onClick={onTestSelfHealDemo}
            className="flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-950/30 px-2.5 py-1.5 text-[11px] font-medium text-amber-300 transition hover:bg-amber-950/60 disabled:opacity-50"
          >
            <Wrench className="h-3.5 w-3.5" />
            Demo Self-Heal Loop
          </button>
          <button
            type="button"
            disabled={running}
            onClick={onTestInjectionBlock}
            className="flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-950/30 px-2.5 py-1.5 text-[11px] font-medium text-rose-300 transition hover:bg-rose-950/60 disabled:opacity-50"
          >
            <ShieldAlert className="h-3.5 w-3.5" />
            Test SQL Injection Block
          </button>
        </div>
      </div>

      {/* Input Area */}
      {mode === "nl" ? (
        <div className="flex flex-col gap-2">
          <div className="flex gap-2">
            <input
              type="text"
              value={question}
              onChange={(e) => onQuestionChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !running && activeTable) {
                  onRunNaturalLanguage();
                }
              }}
              placeholder={
                activeTable
                  ? `Ask a question about ${activeTable}...`
                  : "Load a dataset first..."
              }
              className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-slate-100 placeholder-slate-500 focus:border-cyan-500 focus:outline-none"
            />
            <button
              type="button"
              disabled={running || !activeTable || question.trim().length < 2}
              onClick={onRunNaturalLanguage}
              className="flex items-center gap-2 rounded-lg bg-cyan-500 px-4 py-2.5 text-xs font-semibold text-slate-950 transition hover:bg-cyan-400 disabled:opacity-50"
            >
              {running ? (
                <RefreshCw className="h-4 w-4 animate-spin" />
              ) : (
                <Play className="h-4 w-4" />
              )}
              Run Query
            </button>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {suggestions.map((prompt) => (
              <button
                key={prompt}
                type="button"
                onClick={() => onQuestionChange(prompt)}
                className="rounded-full border border-slate-700/80 bg-slate-950/80 px-2.5 py-1 text-[11px] text-slate-300 transition hover:border-cyan-500/50 hover:text-cyan-300"
              >
                {prompt}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <textarea
            rows={4}
            value={sqlInput}
            onChange={(e) => onSqlInputChange(e.target.value)}
            placeholder="SELECT * FROM clinic_claims LIMIT 25"
            className="font-mono w-full rounded-lg border border-slate-700 bg-slate-950 p-3 text-xs text-slate-100 placeholder-slate-500 focus:border-cyan-500 focus:outline-none"
          />
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-slate-400">
              Every query passes dual-layer SQL AST validation before DuckDB-WASM execution.
            </span>
            <button
              type="button"
              disabled={running || sqlInput.trim().length === 0}
              onClick={onRunDirectSql}
              className="flex items-center gap-2 rounded-lg bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-cyan-400 disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5" />
              Validate & Execute SQL
            </button>
          </div>
        </div>
      )}

      {/* AST Security Verdict & Explanation */}
      {(verdict || error) && (
        <div className="flex flex-col gap-2 rounded-lg border border-slate-800 bg-slate-950/70 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {verdict?.allowed ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-950/50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300">
                <ShieldCheck className="h-3.5 w-3.5" />
                READ_ONLY_VERIFIED
              </span>
            ) : verdict ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-500/40 bg-rose-950/50 px-2.5 py-0.5 text-[11px] font-semibold text-rose-300">
                <ShieldAlert className="h-3.5 w-3.5" />
                BLOCKED: {verdict.blockReason}
              </span>
            ) : null}

            {verdict?.limitApplied && (
              <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-[10px] text-slate-300">
                Preview LIMIT 1000 enforced
              </span>
            )}
          </div>

          {verdict && (
            <p className="text-xs text-slate-300">{verdict.detail}</p>
          )}
          {explanation && (
            <p className="text-xs text-cyan-200/90">{explanation}</p>
          )}
          {verdict?.sanitizedSql && (
            <pre className="overflow-x-auto rounded-md border border-slate-800 bg-slate-900 p-2.5 font-mono text-[11px] text-slate-200">
              {verdict.sanitizedSql}
            </pre>
          )}
          {error && (
            <div className="flex items-start gap-2 rounded-md border border-rose-500/30 bg-rose-950/30 p-2.5 text-xs text-rose-300">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
        </div>
      )}

      {/* Self-Healing Trace Timeline */}
      {trace.length > 0 && (
        <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
          <h3 className="mb-2 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
            Bounded Self-Healing Trace (Max 2 Retries)
          </h3>
          <div className="flex flex-col gap-2">
            {trace.map((step) => (
              <div
                key={step.attempt}
                className="rounded-md border border-slate-800 bg-slate-900/80 p-2.5 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 font-semibold text-slate-200">
                    {step.astVerdict.allowed && !step.duckdbError ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                    ) : (
                      <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
                    )}
                    Attempt #{step.attempt}
                  </span>
                  <span className="font-mono text-[10px] text-slate-400">
                    {step.providerUsed} · {step.durationMs.toFixed(1)} ms
                  </span>
                </div>
                <pre className="mt-1.5 overflow-x-auto rounded bg-slate-950 p-2 font-mono text-[11px] text-slate-300">
                  {step.sql}
                </pre>
                {step.duckdbError && (
                  <p className="mt-1.5 font-mono text-[11px] text-amber-300">
                    DuckDB Error: {step.duckdbError}
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
