import type { ChartSpec } from "@quarrylocal/sql-guard";
import {
  BarChart3,
  Download,
  Table as TableIcon,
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
import type { QueryExecutionResult, ResultRow } from "../engine/duckdb.js";

interface ResultViewerProps {
  result: QueryExecutionResult | null;
  chartSpec: ChartSpec | null;
}

const CHART_COLORS = ["#22d3ee", "#818cf8", "#34d399", "#fbbf24"];
const PAGE_SIZE = 20;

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

export function ResultViewer({ result, chartSpec }: ResultViewerProps) {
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
            const sample = result.rows[0]?.[col];
            return typeof sample === "number";
          });

    const chosenType = chartOverride ?? base.type;
    if (chosenType === "table" || !xKey || yKeys.length === 0) {
      return { ...base, type: "table", xKey, yKeys };
    }
    return { ...base, type: chosenType, xKey, yKeys };
  }, [result, chartSpec, chartOverride]);

  const totalPages = result
    ? Math.max(1, Math.ceil(sortedRows.length / PAGE_SIZE))
    : 1;
  const safePage = Math.min(page, totalPages - 1);
  const pageRows = result
    ? sortedRows.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE)
    : [];

  if (!result) {
    return (
      <section className="flex min-h-[260px] items-center justify-center rounded-xl border border-slate-800 bg-slate-900/40 p-8 text-center text-xs text-slate-400">
        Run a natural language question or SQL query to inspect Apache Arrow results and auto-generated charts.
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
    <section className="flex flex-col gap-3 rounded-xl border border-slate-800 bg-slate-900/70 p-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-cyan-500/30 bg-cyan-950/40 px-2.5 py-0.5 font-mono text-[11px] text-cyan-300">
            <Zap className="h-3 w-3" />
            {result.executionMs.toFixed(1)} ms WASM
          </span>
          <span className="font-mono text-xs text-slate-300">
            Showing {result.previewRowCount} of {result.totalRowCount} rows
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-700 bg-slate-950 p-0.5 text-[11px]">
            {(["split", "chart", "table"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setViewMode(m)}
                className={`rounded px-2 py-1 capitalize ${
                  viewMode === m
                    ? "bg-slate-800 text-slate-100"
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
            className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-slate-200"
          >
            <option value="bar">Bar Chart</option>
            <option value="line">Line Chart</option>
            <option value="area">Area Chart</option>
            <option value="table">Table Only</option>
          </select>

          <button
            type="button"
            onClick={handleExportCsv}
            className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200 transition hover:bg-slate-700"
          >
            <Download className="h-3.5 w-3.5" />
            CSV
          </button>
        </div>
      </div>

      {/* Auto-Chart */}
      {showChart && effectiveChartSpec.xKey && (
        <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3">
          <div className="mb-2 flex items-center gap-2 text-xs font-medium text-slate-200">
            <BarChart3 className="h-4 w-4 text-cyan-400" />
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
        <div className="overflow-hidden rounded-lg border border-slate-800 bg-slate-950/70">
          <div className="flex items-center justify-between border-b border-slate-800 px-3 py-2 text-xs text-slate-300">
            <span className="flex items-center gap-1.5 font-medium">
              <TableIcon className="h-3.5 w-3.5 text-slate-400" />
              Arrow Result Grid
            </span>
            {totalPages > 1 && (
              <div className="flex items-center gap-2 text-[11px]">
                <button
                  type="button"
                  disabled={safePage === 0}
                  onClick={() => setPage((p) => Math.max(0, p - 1))}
                  className="rounded border border-slate-700 px-2 py-0.5 disabled:opacity-40"
                >
                  Prev
                </button>
                <span>
                  Page {safePage + 1} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={safePage + 1 >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                  className="rounded border border-slate-700 px-2 py-0.5 disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead className="bg-slate-900 text-[11px] font-semibold text-slate-300 uppercase">
                <tr>
                  {result.columns.map((col) => {
                    const isSorted = sortCol === col;
                    return (
                      <th
                        key={col}
                        className="border-b border-slate-800 px-3 py-2 font-mono whitespace-nowrap"
                      >
                        <button
                          type="button"
                          onClick={() => handleToggleSort(col)}
                          className="inline-flex items-center gap-1 hover:text-cyan-300"
                        >
                          <span>{col}</span>
                          {isSorted && (
                            <span className="text-cyan-400">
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
                {pageRows.map((row, rIdx) => (
                  <tr
                    key={rIdx}
                    className="transition hover:bg-slate-900/60"
                  >
                    {result.columns.map((col) => {
                      const val = row[col];
                      return (
                        <td
                          key={col}
                          className="px-3 py-2 font-mono text-[11px] whitespace-nowrap text-slate-200"
                        >
                          {val === null || val === undefined ? (
                            <span className="text-slate-500 italic">NULL</span>
                          ) : (
                            String(val)
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
