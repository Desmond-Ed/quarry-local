import type { ChartSpec } from "@quarrylocal/sql-guard";
import {
  AlertTriangle,
  BarChart3,
  Cpu,
  Download,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Table as TableIcon,
  Wrench,
  Zap,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type {
  EngineInitProgress,
  QueryExecutionResult,
  ResultRow,
} from "../engine/duckdb.js";

interface ResultViewerProps {
  result: QueryExecutionResult | null;
  chartSpec: ChartSpec | null;
  running: boolean;
  activeTable: string | null;
  engineProgress: EngineInitProgress;
  lastQueryBlocked: boolean;
  onRetryEngineInit: () => void;
  onQuickRunSample: () => void;
  onQuickTestBlock: () => void;
  onQuickTestSelfHeal: () => void;
}

const CHART_COLORS = ["#22d3ee", "#818cf8", "#34d399", "#fbbf24"];
const PAGE_SIZE = 20;

const INTEGER_FMT = new Intl.NumberFormat(undefined, {
  maximumFractionDigits: 0,
});
const DECIMAL_FMT = new Intl.NumberFormat(undefined, {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

function formatCellDisplay(val: unknown): string {
  if (typeof val === "number") {
    if (Number.isInteger(val)) return INTEGER_FMT.format(val);
    return DECIMAL_FMT.format(val);
  }
  return String(val);
}

function toCsv(columns: string[], rows: ResultRow[]): string {
  const escape = (val: unknown): string => {
    const s = val === null || val === undefined ? "" : String(val);
    if (s.includes(",") || s.includes('"') || s.includes("\n")) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };
  const header = columns.map(escape).join(",");
  const body = rows
    .map((r) => columns.map((c) => escape(r[c])).join(","))
    .join("\n");
  return `${header}\n${body}`;
}

export function ResultViewer({
  result,
  chartSpec,
  running,
  activeTable,
  engineProgress,
  lastQueryBlocked,
  onRetryEngineInit,
  onQuickRunSample,
  onQuickTestBlock,
  onQuickTestSelfHeal,
}: ResultViewerProps) {
  const [viewMode, setViewMode] = useState<"split" | "chart" | "table">("split");
  const [chartOverride, setChartOverride] = useState<ChartSpec["type"] | null>(
    null
  );
  const [page, setPage] = useState(0);
  const [sortCol, setSortCol] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");

  useEffect(() => {
    setPage(0);
    setSortCol(null);
    setChartOverride(null);
  }, [result]);

  const numericColumns = useMemo<Set<string>>(() => {
    const set = new Set<string>();
    if (!result || result.rows.length === 0) return set;
    for (const col of result.columns) {
      const sample = result.rows.find(
        (r) => r[col] !== null && r[col] !== undefined
      )?.[col];
      if (typeof sample === "number") {
        set.add(col);
      }
    }
    return set;
  }, [result]);

  const sortedRows = useMemo<ResultRow[]>(() => {
    if (!result) return [];
    if (!sortCol || !result.columns.includes(sortCol)) {
      return result.rows;
    }
    const copy = [...result.rows];
    copy.sort((a, b) => {
      const va = a[sortCol];
      const vb = b[sortCol];
      if (va === null || va === undefined) return 1;
      if (vb === null || vb === undefined) return -1;
      let cmp: number;
      if (typeof va === "number" && typeof vb === "number") {
        cmp = va - vb;
      } else {
        cmp = String(va).localeCompare(String(vb), undefined, {
          numeric: true,
        });
      }
      return sortDir === "asc" ? cmp : -cmp;
    });
    return copy;
  }, [result, sortCol, sortDir]);

  const handleToggleSort = (col: string) => {
    setPage(0);
    if (sortCol === col) {
      setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortCol(col);
      setSortDir("asc");
    }
  };

  const effectiveChartSpec = useMemo<ChartSpec>(() => {
    if (!result || result.rows.length === 0) {
      return { type: "table", yKeys: [] };
    }
    const base = chartSpec ?? { type: "table", yKeys: [] };
    const xKey = base.xKey ?? result.columns[0];
    const yKeys =
      base.yKeys.length > 0
        ? base.yKeys.filter((k) => result.columns.includes(k))
        : result.columns.filter((col) => {
            if (col === xKey) return false;
            return numericColumns.has(col);
          });

    // Smart auto-charting: if no explicit chart type was provided for compact aggregated results, infer bar chart
    const inferredType: ChartSpec["type"] =
      base.type === "table" &&
      result.rows.length > 1 &&
      result.rows.length <= 30 &&
      xKey &&
      !numericColumns.has(xKey) &&
      yKeys.length > 0
        ? "bar"
        : base.type;

    const chosenType = chartOverride ?? inferredType;
    if (chosenType === "table" || !xKey || yKeys.length === 0) {
      return { ...base, type: "table", xKey, yKeys };
    }
    return { ...base, type: chosenType, xKey, yKeys };
  }, [result, chartSpec, chartOverride, numericColumns]);

  const totalPages = result
    ? Math.max(1, Math.ceil(sortedRows.length / PAGE_SIZE))
    : 1;
  const safePage = Math.min(page, totalPages - 1);
  const pageRows = result
    ? sortedRows.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE)
    : [];

  // 1. Engine Initialization Progress State (before first dataset is ready)
  if (!result && !activeTable) {
    const isError = engineProgress.phase === "error";
    const steps = [
      { key: "selecting_bundle", label: "Select WASM bundle", threshold: 15 },
      { key: "booting_worker", label: "Boot Web Worker", threshold: 45 },
      { key: "connecting", label: "Open in-memory DB", threshold: 75 },
      { key: "ingesting_dataset", label: "Load sample CSV", threshold: 90 },
    ] as const;

    return (
      <section
        aria-live="polite"
        aria-label="DuckDB-WASM initialization status"
        className="flex min-h-[260px] flex-col items-center justify-center rounded-xl border border-slate-800 bg-slate-900/50 p-6 text-center"
      >
        <div className="w-full max-w-md space-y-4">
          <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl border border-cyan-500/30 bg-cyan-950/40 text-cyan-400">
            {isError ? (
              <AlertTriangle className="h-5 w-5 text-rose-400" aria-hidden="true" />
            ) : (
              <Cpu className="h-5 w-5 animate-pulse" aria-hidden="true" />
            )}
          </div>

          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-slate-100">
              {isError
                ? "DuckDB-WASM failed to initialize"
                : "Starting Local DuckDB-WASM Engine"}
            </h2>
            <p className="text-xs text-slate-400">{engineProgress.label}</p>
          </div>

          {!isError ? (
            <>
              <div
                role="progressbar"
                aria-valuenow={engineProgress.percent}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="DuckDB-WASM boot progress"
                className="h-2 w-full overflow-hidden rounded-full bg-slate-800"
              >
                <div
                  className="h-full rounded-full bg-gradient-to-r from-cyan-400 to-emerald-400 transition-all duration-300"
                  style={{ width: `${Math.max(8, engineProgress.percent)}%` }}
                />
              </div>

              <div className="grid grid-cols-2 gap-1.5 text-left text-[11px]">
                {steps.map((s) => {
                  const done = engineProgress.percent > s.threshold;
                  const active = engineProgress.phase === s.key;
                  return (
                    <div
                      key={s.key}
                      className={`flex items-center gap-1.5 rounded-md border px-2 py-1 ${
                        done
                          ? "border-emerald-500/30 bg-emerald-950/25 text-emerald-300"
                          : active
                            ? "border-cyan-500/40 bg-cyan-950/30 text-cyan-200"
                            : "border-slate-800 bg-slate-950/40 text-slate-500"
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          done
                            ? "bg-emerald-400"
                            : active
                              ? "animate-pulse bg-cyan-400"
                              : "bg-slate-700"
                        }`}
                      />
                      <span className="truncate">{s.label}</span>
                    </div>
                  );
                })}
              </div>

              <p className="text-[11px] text-slate-400">
                First load fetches the DuckDB WebAssembly binary once into your browser cache. Zero dataset bytes leave your device.
              </p>
            </>
          ) : (
            <button
              type="button"
              onClick={onRetryEngineInit}
              className="inline-flex items-center gap-2 rounded-lg bg-cyan-400 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-cyan-300"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Retry Engine Init
            </button>
          )}
        </div>
      </section>
    );
  }

  // 2. Running Skeleton (when first query is executing)
  if (running && !result) {
    return (
      <section
        aria-live="polite"
        aria-label="Executing query"
        className="flex flex-col gap-3 rounded-xl border border-slate-800 bg-slate-900/60 p-4"
      >
        <div className="flex items-center gap-2 text-xs text-cyan-300">
          <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          <span>Synthesizing SQL, verifying AST guardrails, and querying DuckDB-WASM…</span>
        </div>
        <div className="h-52 animate-pulse rounded-lg border border-slate-800 bg-slate-950/70" />
        <div className="space-y-2">
          {[1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="h-8 animate-pulse rounded bg-slate-950/70"
            />
          ))}
        </div>
      </section>
    );
  }

  // 3. Ready Empty State — 60-Second Reviewer Quick-Start
  if (!result) {
    return (
      <section
        aria-label="Quick start guide"
        className="flex flex-col justify-center gap-4 rounded-xl border border-slate-800 bg-slate-900/50 p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">
              Ready to Explore{" "}
              <span className="font-mono text-cyan-300">{activeTable}</span>
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Your sample dataset is loaded in-memory inside a DuckDB-WASM Web Worker. Try the 3 core flows below:
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-950/35 px-2.5 py-1 text-[11px] font-medium text-emerald-300">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            WASM Engine Ready
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <button
            type="button"
            disabled={running}
            onClick={onQuickRunSample}
            className="group flex flex-col items-start gap-1.5 rounded-xl border border-cyan-500/35 bg-slate-950/75 p-3.5 text-left transition hover:border-cyan-400 hover:bg-slate-900/90"
          >
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-cyan-300">
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              1. Run Sample Analysis
            </span>
            <span className="text-[11px] leading-relaxed text-slate-400 group-hover:text-slate-300">
              Synthesize SQL from schema metadata only, verify read-only AST, and render Arrow grid + chart.
            </span>
          </button>

          <button
            type="button"
            disabled={running}
            onClick={onQuickTestBlock}
            className="group flex flex-col items-start gap-1.5 rounded-xl border border-rose-500/35 bg-slate-950/75 p-3.5 text-left transition hover:border-rose-400 hover:bg-slate-900/90"
          >
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-300">
              <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
              2. Test SQL Injection Block
            </span>
            <span className="text-[11px] leading-relaxed text-slate-400 group-hover:text-slate-300">
              Run a stacked <code className="text-rose-200">read_parquet</code> +{" "}
              <code className="text-rose-200">DROP TABLE</code> attack and inspect the deterministic block.
            </span>
          </button>

          <button
            type="button"
            disabled={running}
            onClick={onQuickTestSelfHeal}
            className="group flex flex-col items-start gap-1.5 rounded-xl border border-amber-500/35 bg-slate-950/75 p-3.5 text-left transition hover:border-amber-400 hover:bg-slate-900/90"
          >
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-300">
              <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
              3. Watch Self-Healing Loop
            </span>
            <span className="text-[11px] leading-relaxed text-slate-400 group-hover:text-slate-300">
              Simulate a DuckDB binder error on Attempt #1 and watch the bounded 2-retry loop auto-repair it.
            </span>
          </button>
        </div>
      </section>
    );
  }

  const handleExportCsv = () => {
    const csv = toCsv(result.columns, result.rows);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "quarrylocal_result.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  const showChart =
    (viewMode === "split" || viewMode === "chart") &&
    effectiveChartSpec.type !== "table" &&
    Boolean(effectiveChartSpec.xKey) &&
    effectiveChartSpec.yKeys.length > 0;

  return (
    <section
      aria-label="Query results"
      className={`flex flex-col gap-3 rounded-xl border border-slate-800 bg-slate-900/75 p-4 transition ${
        lastQueryBlocked ? "opacity-75" : ""
      }`}
    >
      {lastQueryBlocked && (
        <div className="flex items-center gap-2 rounded-md border border-slate-700/80 bg-slate-950/80 px-3 py-1.5 text-[11px] text-slate-300">
          <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-400" aria-hidden="true" />
          <span>
            Showing previous verified result — the blocked query above was never executed against DuckDB.
          </span>
        </div>
      )}

      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-cyan-500/30 bg-cyan-950/40 px-2.5 py-0.5 font-mono text-[11px] text-cyan-300">
            <Zap className="h-3 w-3" aria-hidden="true" />
            {result.executionMs.toFixed(1)} ms WASM
          </span>
          <span className="font-mono text-xs text-slate-300">
            Showing {result.previewRowCount.toLocaleString()} of{" "}
            {result.totalRowCount.toLocaleString()} rows
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Result view mode"
            className="inline-flex rounded-lg border border-slate-700 bg-slate-950 p-0.5 text-[11px]"
          >
            {(["split", "chart", "table"] as const).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={viewMode === m}
                onClick={() => setViewMode(m)}
                className={`rounded px-2.5 py-1 capitalize transition ${
                  viewMode === m
                    ? "bg-slate-800 font-medium text-slate-100"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                {m}
              </button>
            ))}
          </div>

          <select
            aria-label="Chart Type"
            value={chartOverride ?? effectiveChartSpec.type}
            onChange={(e) =>
              setChartOverride(e.target.value as ChartSpec["type"])
            }
            className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-[11px] text-slate-200"
          >
            <option value="bar">Bar Chart</option>
            <option value="line">Line Chart</option>
            <option value="area">Area Chart</option>
            <option value="table">Table Only</option>
          </select>

          <button
            type="button"
            onClick={handleExportCsv}
            aria-label="Export result rows to CSV"
            className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200 transition hover:bg-slate-700"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            CSV
          </button>
        </div>
      </div>

      {/* Auto-Chart */}
      {showChart && effectiveChartSpec.xKey && (
        <div className="rounded-lg border border-slate-800 bg-slate-950/75 p-3">
          <div className="mb-2 flex items-center gap-2 text-xs font-medium text-slate-200">
            <BarChart3 className="h-4 w-4 text-cyan-400" aria-hidden="true" />
            <span>{effectiveChartSpec.title ?? "Query Visualization"}</span>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              {effectiveChartSpec.type === "line" ? (
                <LineChart data={result.rows}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                  <XAxis dataKey={effectiveChartSpec.xKey} stroke="#94a3b8" fontSize={11} />
                  <YAxis stroke="#94a3b8" fontSize={11} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "#0f172a",
                      borderColor: "#334155",
                      borderRadius: "8px",
                      fontSize: "12px",
                    }}
                  />
                  <Legend />
                  {effectiveChartSpec.yKeys.map((key, idx) => (
                    <Line
                      key={key}
                      type="monotone"
                      dataKey={key}
                      stroke={CHART_COLORS[idx % CHART_COLORS.length]}
                      strokeWidth={2}
                      dot={false}
                    />
                  ))}
                </LineChart>
              ) : effectiveChartSpec.type === "area" ? (
                <AreaChart data={result.rows}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                  <XAxis dataKey={effectiveChartSpec.xKey} stroke="#94a3b8" fontSize={11} />
                  <YAxis stroke="#94a3b8" fontSize={11} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "#0f172a",
                      borderColor: "#334155",
                      borderRadius: "8px",
                      fontSize: "12px",
                    }}
                  />
                  <Legend />
                  {effectiveChartSpec.yKeys.map((key, idx) => (
                    <Area
                      key={key}
                      type="monotone"
                      dataKey={key}
                      stroke={CHART_COLORS[idx % CHART_COLORS.length]}
                      fill={CHART_COLORS[idx % CHART_COLORS.length]}
                      fillOpacity={0.25}
                    />
                  ))}
                </AreaChart>
              ) : (
                <BarChart data={result.rows}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                  <XAxis dataKey={effectiveChartSpec.xKey} stroke="#94a3b8" fontSize={11} />
                  <YAxis stroke="#94a3b8" fontSize={11} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "#0f172a",
                      borderColor: "#334155",
                      borderRadius: "8px",
                      fontSize: "12px",
                    }}
                  />
                  <Legend />
                  {effectiveChartSpec.yKeys.map((key, idx) => (
                    <Bar
                      key={key}
                      dataKey={key}
                      fill={CHART_COLORS[idx % CHART_COLORS.length]}
                      radius={[4, 4, 0, 0]}
                    />
                  ))}
                </BarChart>
              )}
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Result Grid */}
      {(viewMode === "split" || viewMode === "table") && (
        <div className="overflow-hidden rounded-lg border border-slate-800 bg-slate-950/75">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-3 py-2 text-xs text-slate-300">
            <span className="flex items-center gap-1.5 font-medium">
              <TableIcon className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
              Arrow Result Grid
            </span>
            {totalPages > 1 && (
              <div className="flex items-center gap-2 text-[11px]">
                <button
                  type="button"
                  disabled={safePage === 0}
                  onClick={() => setPage((p) => Math.max(0, p - 1))}
                  className="rounded border border-slate-700 px-2 py-0.5 transition hover:border-slate-500 disabled:opacity-40"
                >
                  Prev
                </button>
                <span className="font-mono">
                  Page {safePage + 1} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={safePage + 1 >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                  className="rounded border border-slate-700 px-2 py-0.5 transition hover:border-slate-500 disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            )}
          </div>

          <div
            tabIndex={0}
            aria-label="Scrollable query results table"
            className="overflow-x-auto"
          >
            <table className="w-full border-collapse text-left text-xs">
              <caption className="sr-only">
                Query result table showing {result.previewRowCount} of{" "}
                {result.totalRowCount} rows
              </caption>
              <thead className="bg-slate-900 text-[11px] font-semibold text-slate-300 uppercase">
                <tr>
                  {result.columns.map((col) => {
                    const isSorted = sortCol === col;
                    const isNum = numericColumns.has(col);
                    return (
                      <th
                        key={col}
                        scope="col"
                        aria-sort={
                          isSorted
                            ? sortDir === "asc"
                              ? "ascending"
                              : "descending"
                            : "none"
                        }
                        className={`border-b border-slate-800 px-3 py-2 font-mono whitespace-nowrap ${
                          isNum ? "text-right" : "text-left"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => handleToggleSort(col)}
                          className={`inline-flex items-center gap-1 transition hover:text-cyan-300 ${
                            isNum ? "flex-row-reverse" : ""
                          }`}
                        >
                          <span>{col}</span>
                          {isSorted && (
                            <span className="text-cyan-400" aria-hidden="true">
                              {sortDir === "asc" ? "▲" : "▼"}
                            </span>
                          )}
                        </button>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {pageRows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={Math.max(1, result.columns.length)}
                      className="px-3 py-6 text-center text-xs text-slate-400"
                    >
                      Query succeeded with 0 matching rows.
                    </td>
                  </tr>
                ) : (
                  pageRows.map((row, rIdx) => (
                    <tr
                      key={rIdx}
                      className="transition hover:bg-slate-900/60"
                    >
                      {result.columns.map((col) => {
                        const val = row[col];
                        const isNum = numericColumns.has(col);
                        return (
                          <td
                            key={col}
                            className={`px-3 py-2 font-mono text-[11px] whitespace-nowrap text-slate-200 ${
                              isNum ? "text-right tabular-nums" : "text-left"
                            }`}
                          >
                            {val === null || val === undefined ? (
                              <span className="text-slate-500 italic">NULL</span>
                            ) : (
                              formatCellDisplay(val)
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
