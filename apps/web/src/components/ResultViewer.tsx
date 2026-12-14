import type {
  ChartSpec,
  SelfHealTraceStep,
  SqlAstVerdict,
} from "@quarrylocal/sql-guard";
import {
  AlertTriangle,
  BarChart3,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Cpu,
  Download,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Table as TableIcon,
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

export type ResultTab = "table" | "chart" | "sql";

interface ResultViewerProps {
  result: QueryExecutionResult | null;
  chartSpec: ChartSpec | null;
  verdict: SqlAstVerdict | null;
  explanation: string | null;
  trace: SelfHealTraceStep[];
  activeTab: ResultTab;
  onTabChange: (tab: ResultTab) => void;
  onEditSql: (sql: string) => void;
  running: boolean;
  activeTable: string | null;
  engineProgress: EngineInitProgress;
  lastQueryBlocked: boolean;
  onRetryEngineInit: () => void;
}

const CHART_COLORS = ["#06B6D4", "#818cf8", "#34d399", "#fbbf24"];
const PAGE_SIZE = 25;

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
  verdict,
  explanation,
  trace,
  activeTab,
  onTabChange,
  onEditSql,
  running,
  activeTable,
  engineProgress,
  lastQueryBlocked,
  onRetryEngineInit,
}: ResultViewerProps) {
  const [chartOverride, setChartOverride] = useState<
    Exclude<ChartSpec["type"], "table"> | null
  >(null);
  const [page, setPage] = useState(0);
  const [sortCol, setSortCol] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [copiedSql, setCopiedSql] = useState(false);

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
    const xKey =
      base.xKey ??
      result.columns.find((col) => !numericColumns.has(col)) ??
      result.columns[0];
    const yKeys =
      base.yKeys.length > 0
        ? base.yKeys.filter((k) => result.columns.includes(k))
        : result.columns.filter((col) => {
            if (col === xKey) return false;
            return numericColumns.has(col);
          });

    const chosenType: ChartSpec["type"] =
      chartOverride ??
      (base.type !== "table"
        ? base.type
        : xKey && yKeys.length > 0
          ? "bar"
          : "table");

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

  const handleCopySql = async (sql: string) => {
    try {
      await navigator.clipboard.writeText(sql);
      setCopiedSql(true);
      window.setTimeout(() => setCopiedSql(false), 1800);
    } catch {
      // Clipboard may be unavailable
    }
  };

  // 1. Engine Initialization Progress State (only before initial dataset & preview finish booting)
  if (!result && (!activeTable || engineProgress.phase === "error")) {
    const isError = engineProgress.phase === "error";
    return (
      <section
        aria-live="polite"
        aria-label="DuckDB-WASM initialization status"
        className="flex min-h-[260px] flex-col items-center justify-center rounded-lg border border-slate-800 bg-slate-900/50 p-6 text-center"
      >
        <div className="w-full max-w-sm space-y-3">
          <div className="mx-auto flex h-9 w-9 items-center justify-center rounded-lg border border-slate-700 bg-slate-900 text-slate-300">
            {isError ? (
              <AlertTriangle className="h-4 w-4 text-rose-400" aria-hidden="true" />
            ) : (
              <Cpu className="h-4 w-4 animate-pulse text-[#06B6D4]" aria-hidden="true" />
            )}
          </div>

          <div className="space-y-1">
            <h2 className="text-sm font-medium text-slate-100">
              {isError
                ? "DuckDB-WASM failed to initialize"
                : "Starting Local DuckDB-WASM Engine"}
            </h2>
            <p className="text-xs text-slate-400">{engineProgress.label}</p>
          </div>

          {!isError ? (
            <div
              role="progressbar"
              aria-valuenow={engineProgress.percent}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="DuckDB-WASM boot progress"
              className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800"
            >
              <div
                className="h-full rounded-full bg-[#06B6D4] transition-all duration-300"
                style={{ width: `${Math.max(10, engineProgress.percent)}%` }}
              />
            </div>
          ) : (
            <button
              type="button"
              onClick={onRetryEngineInit}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#06B6D4] px-3.5 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-[#0891B2]"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Retry
            </button>
          )}
        </div>
      </section>
    );
  }

  // 2. Loading Skeleton (while initial 25-row preview or first query is running)
  if (!result) {
    return (
      <section
        aria-live="polite"
        aria-label="Loading query results"
        className="flex flex-col gap-2.5 rounded-lg border border-slate-800 bg-slate-900/60 p-4"
      >
        <div className="flex items-center gap-2 text-xs text-slate-400">
          <RefreshCw className="h-3.5 w-3.5 animate-spin text-[#06B6D4]" aria-hidden="true" />
          <span>
            {running
              ? "Running query in DuckDB-WASM…"
              : `Loading preview rows for ${activeTable}…`}
          </span>
        </div>
        <div className="space-y-1.5">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <div
              key={i}
              className="h-7 animate-pulse rounded bg-slate-950/70"
            />
          ))}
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
    a.download = `${activeTable ?? "quarrylocal"}_result.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const activeVerdict = verdict ?? result.verdict;
  const canRenderChart =
    effectiveChartSpec.type !== "table" &&
    Boolean(effectiveChartSpec.xKey) &&
    effectiveChartSpec.yKeys.length > 0;

  return (
    <section
      aria-label="Query results"
      className="flex flex-1 flex-col overflow-hidden rounded-lg border border-slate-800 bg-slate-900/70"
    >
      {/* Tab Bar Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-3.5">
        <div
          role="tablist"
          aria-label="Result views"
          className="flex items-center gap-5"
        >
          {(
            [
              { id: "table", label: "Table", Icon: TableIcon },
              { id: "chart", label: "Chart", Icon: BarChart3 },
              { id: "sql", label: "SQL & AST", Icon: Code2 },
            ] as const
          ).map(({ id, label, Icon }) => {
            const isSelected = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => onTabChange(id)}
                className={`-mb-px inline-flex items-center gap-1.5 border-b-2 py-2.5 text-xs font-medium transition ${
                  isSelected
                    ? "border-[#06B6D4] text-slate-100"
                    : "border-transparent text-slate-400 hover:text-slate-200"
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2 py-1.5 text-[11px]">
          <span className="font-mono text-slate-400">
            {result.executionMs.toFixed(1)} ms
          </span>
          <span className="text-slate-700" aria-hidden="true">
            ·
          </span>
          <span className="font-mono text-slate-400">
            {result.previewRowCount.toLocaleString()}
            {result.totalRowCount > result.previewRowCount
              ? ` / ${result.totalRowCount.toLocaleString()}`
              : ""}{" "}
            rows
          </span>

          {lastQueryBlocked ? (
            <span className="inline-flex items-center gap-1 rounded border border-rose-500/40 bg-rose-950/30 px-2 py-0.5 font-medium text-rose-300">
              <ShieldAlert className="h-3 w-3" aria-hidden="true" />
              AST Blocked
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded border border-slate-700/80 bg-slate-950/80 px-2 py-0.5 font-medium text-slate-300">
              <ShieldCheck className="h-3 w-3 text-slate-400" aria-hidden="true" />
              Verified Read-Only
            </span>
          )}

          <button
            type="button"
            onClick={handleExportCsv}
            aria-label="Export result rows to CSV"
            className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800/80 px-2 py-0.5 font-medium text-slate-200 transition hover:border-slate-600 hover:bg-slate-800"
          >
            <Download className="h-3 w-3" aria-hidden="true" />
            CSV
          </button>
        </div>
      </div>

      {lastQueryBlocked && activeTab !== "sql" && (
        <div className="flex items-center gap-2 border-b border-slate-800 bg-slate-950/70 px-3.5 py-1.5 text-[11px] text-slate-400">
          <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
          <span>
            Showing previous verified result — the blocked query was never executed against DuckDB.
          </span>
        </div>
      )}

      {/* TABLE TAB */}
      {activeTab === "table" && (
        <div className="flex flex-1 flex-col">
          <div
            tabIndex={0}
            aria-label="Scrollable query results table"
            className="flex-1 overflow-x-auto"
          >
            <table className="w-full border-collapse text-left text-xs">
              <caption className="sr-only">
                Query result table showing {result.previewRowCount} of{" "}
                {result.totalRowCount} rows
              </caption>
              <thead className="bg-slate-950/80 text-[11px] font-semibold text-slate-400 uppercase">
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
                          className={`inline-flex items-center gap-1 transition hover:text-slate-100 ${
                            isNum ? "flex-row-reverse" : ""
                          }`}
                        >
                          <span>{col}</span>
                          {isSorted && (
                            <span className="text-[#06B6D4]" aria-hidden="true">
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
                      className="px-3 py-8 text-center text-xs text-slate-400"
                    >
                      Query succeeded with 0 matching rows.
                    </td>
                  </tr>
                ) : (
                  pageRows.map((row, rIdx) => (
                    <tr
                      key={rIdx}
                      className="transition hover:bg-slate-800/40"
                    >
                      {result.columns.map((col) => {
                        const val = row[col];
                        const isNum = numericColumns.has(col);
                        return (
                          <td
                            key={col}
                            className={`px-3 py-1.5 font-mono text-[11px] whitespace-nowrap text-slate-200 ${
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

          {totalPages > 1 && (
            <div className="flex items-center justify-between border-t border-slate-800 bg-slate-950/40 px-3.5 py-2 text-[11px] text-slate-400">
              <span>
                Showing {safePage * PAGE_SIZE + 1}–
                {Math.min((safePage + 1) * PAGE_SIZE, sortedRows.length)} of{" "}
                {sortedRows.length.toLocaleString()}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={safePage === 0}
                  onClick={() => setPage((p) => Math.max(0, p - 1))}
                  className="rounded border border-slate-700 px-2 py-0.5 text-slate-300 transition hover:border-slate-500 disabled:opacity-40"
                >
                  Prev
                </button>
                <span className="font-mono">
                  {safePage + 1} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={safePage + 1 >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                  className="rounded border border-slate-700 px-2 py-0.5 text-slate-300 transition hover:border-slate-500 disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* CHART TAB */}
      {activeTab === "chart" && (
        <div className="p-4">
          {canRenderChart && effectiveChartSpec.xKey ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-200">
                  {effectiveChartSpec.title ?? "Query Visualization"}
                </span>
                <select
                  aria-label="Chart type"
                  value={
                    chartOverride ??
                    (effectiveChartSpec.type === "table"
                      ? "bar"
                      : effectiveChartSpec.type)
                  }
                  onChange={(e) =>
                    setChartOverride(
                      e.target.value as Exclude<ChartSpec["type"], "table">
                    )
                  }
                  className="rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-slate-200"
                >
                  <option value="bar">Bar Chart</option>
                  <option value="line">Line Chart</option>
                  <option value="area">Area Chart</option>
                </select>
              </div>

              <div className="h-72 w-full rounded-md border border-slate-800 bg-slate-950/60 p-3">
                <ResponsiveContainer width="100%" height="100%">
                  {effectiveChartSpec.type === "line" ? (
                    <LineChart data={result.rows}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                      <XAxis
                        dataKey={effectiveChartSpec.xKey}
                        stroke="#94a3b8"
                        fontSize={11}
                      />
                      <YAxis stroke="#94a3b8" fontSize={11} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: "#0f172a",
                          borderColor: "#334155",
                          borderRadius: "6px",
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
                      <XAxis
                        dataKey={effectiveChartSpec.xKey}
                        stroke="#94a3b8"
                        fontSize={11}
                      />
                      <YAxis stroke="#94a3b8" fontSize={11} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: "#0f172a",
                          borderColor: "#334155",
                          borderRadius: "6px",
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
                          fillOpacity={0.2}
                        />
                      ))}
                    </AreaChart>
                  ) : (
                    <BarChart data={result.rows}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                      <XAxis
                        dataKey={effectiveChartSpec.xKey}
                        stroke="#94a3b8"
                        fontSize={11}
                      />
                      <YAxis stroke="#94a3b8" fontSize={11} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: "#0f172a",
                          borderColor: "#334155",
                          borderRadius: "6px",
                          fontSize: "12px",
                        }}
                      />
                      <Legend />
                      {effectiveChartSpec.yKeys.map((key, idx) => (
                        <Bar
                          key={key}
                          dataKey={key}
                          fill={CHART_COLORS[idx % CHART_COLORS.length]}
                          radius={[3, 3, 0, 0]}
                        />
                      ))}
                    </BarChart>
                  )}
                </ResponsiveContainer>
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center gap-2 py-12 text-center">
              <p className="text-xs text-slate-400">
                No chartable numeric series in this result set. Try an aggregated query (e.g., Monthly trend or Denials by dept).
              </p>
              <button
                type="button"
                onClick={() => onTabChange("table")}
                className="rounded-md border border-slate-700 bg-slate-800 px-3 py-1 text-xs text-slate-200 transition hover:bg-slate-700"
              >
                Back to Table
              </button>
            </div>
          )}
        </div>
      )}

      {/* SQL & AST TAB */}
      {activeTab === "sql" && (
        <div className="space-y-4 p-4">
          {/* AST Verdict Summary */}
          <div className="rounded-md border border-slate-800 bg-slate-950/70 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {activeVerdict.allowed ? (
                  <span className="inline-flex items-center gap-1.5 rounded border border-slate-700 bg-slate-900 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-200">
                    <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                    READ_ONLY_VERIFIED
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 rounded border border-rose-500/40 bg-rose-950/40 px-2 py-0.5 font-mono text-[11px] font-semibold text-rose-200">
                    <ShieldAlert className="h-3.5 w-3.5 text-rose-400" aria-hidden="true" />
                    BLOCKED · {activeVerdict.blockReason ?? "POLICY_VIOLATION"}
                  </span>
                )}
                {activeVerdict.limitApplied && (
                  <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-[10px] text-slate-400">
                    LIMIT 1000 enforced
                  </span>
                )}
              </div>

              {activeVerdict.sanitizedSql && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleCopySql(activeVerdict.sanitizedSql ?? "")}
                    className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] text-slate-300 transition hover:border-slate-600 hover:text-white"
                  >
                    {copiedSql ? (
                      <>
                        <Check className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" aria-hidden="true" />
                        Copy SQL
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (activeVerdict.sanitizedSql) {
                        onEditSql(activeVerdict.sanitizedSql);
                      }
                    }}
                    className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] text-slate-300 transition hover:border-slate-600 hover:text-white"
                  >
                    <Code2 className="h-3 w-3" aria-hidden="true" />
                    Edit in SQL
                  </button>
                </div>
              )}
            </div>

            {explanation && (
              <p className="mt-2 text-xs text-slate-300">{explanation}</p>
            )}

            {activeVerdict.detail && (
              <p className="mt-1.5 font-mono text-[11px] text-slate-400">
                AST Gate: {activeVerdict.detail}
              </p>
            )}

            {activeVerdict.sanitizedSql && (
              <pre
                tabIndex={0}
                aria-label="Verified read-only SQL query"
                className="mt-2.5 overflow-x-auto rounded border border-slate-800 bg-slate-900 p-2.5 font-mono text-xs leading-relaxed text-slate-200"
              >
                {activeVerdict.sanitizedSql}
              </pre>
            )}
          </div>

          {/* Bounded Self-Healing Trace */}
          {trace.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <h3 className="font-medium text-slate-300">
                  Self-Healing Execution Trace ({trace.length}{" "}
                  {trace.length === 1 ? "attempt" : "attempts"})
                </h3>
                <span className="font-mono text-[11px] text-slate-500">
                  {trace[trace.length - 1]?.providerUsed} ·{" "}
                  {trace
                    .reduce((acc, s) => acc + s.durationMs, 0)
                    .toFixed(0)}{" "}
                  ms total
                </span>
              </div>
              <div className="space-y-2">
                {trace.map((step) => (
                  <div
                    key={step.attempt}
                    className={`rounded-md border p-2.5 text-xs ${
                      step.duckdbError || !step.astVerdict.allowed
                        ? "border-amber-500/35 bg-amber-950/15"
                        : "border-slate-800 bg-slate-950/70"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 font-medium text-slate-200">
                        {step.astVerdict.allowed && !step.duckdbError ? (
                          <CheckCircle2
                            className="h-3.5 w-3.5 text-emerald-400"
                            aria-hidden="true"
                          />
                        ) : (
                          <AlertTriangle
                            className="h-3.5 w-3.5 text-amber-400"
                            aria-hidden="true"
                          />
                        )}
                        Attempt #{step.attempt}
                      </span>
                      <span className="font-mono text-[11px] text-slate-500">
                        {step.providerUsed} · {step.durationMs.toFixed(1)} ms
                      </span>
                    </div>
                    <pre className="mt-1.5 overflow-x-auto rounded bg-slate-900 p-2 font-mono text-[11px] text-slate-300">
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
        </div>
      )}
    </section>
  );
}
