import {
  Check,
  ChevronDown,
  ChevronRight,
  Database,
  FileSpreadsheet,
  Lock,
  ShieldCheck,
  Upload,
} from "lucide-react";
import { useRef, useState, type DragEvent } from "react";
import type {
  EngineInitProgress,
  LoadedDatasetInfo,
} from "../engine/duckdb.js";

interface DatasetSidebarProps {
  datasets: LoadedDatasetInfo[];
  activeTable: string | null;
  loading: boolean;
  engineProgress: EngineInitProgress;
  onSelectTable: (tableName: string) => void;
  onLoadBundled: (datasetId: "clinic_claims" | "retail_orders") => void;
  onUploadFile: (file: File) => void;
  onInsertColumn?: (colName: string) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function DatasetSidebar({
  datasets,
  activeTable,
  loading,
  engineProgress,
  onSelectTable,
  onLoadBundled,
  onUploadFile,
  onInsertColumn,
}: DatasetSidebarProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [expandedTable, setExpandedTable] = useState<string | null>(activeTable);
  const [mobileSchemaOpen, setMobileSchemaOpen] = useState(false);

  const totalLocalBytes = datasets.reduce((acc, d) => acc + d.byteSize, 0);
  const activeDataset = datasets.find((d) => d.tableName === activeTable);
  const isBooting =
    loading ||
    (engineProgress.phase !== "ready" &&
      engineProgress.phase !== "error" &&
      datasets.length === 0);

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files[0];
    if (file) {
      onUploadFile(file);
    }
  };

  return (
    <aside
      aria-label="Datasets and schema inspector"
      className="flex w-full flex-col gap-3.5 border-b border-slate-800 bg-slate-900/75 p-4 lg:w-80 lg:shrink-0 lg:border-r lg:border-b-0"
    >
      {/* Zero-Upload Privacy Pill */}
      <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/30 p-3">
        <div className="flex items-center gap-2 text-emerald-300">
          <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="text-xs font-semibold tracking-wide uppercase">
            0 Bytes Uploaded · Local WASM
          </span>
        </div>
        <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
          In-browser dataset memory:{" "}
          <span className="font-mono font-semibold text-emerald-300">
            {formatBytes(totalLocalBytes)}
          </span>
          . Only column names, types, and numeric bounds reach the proxy.
        </p>
      </div>

      {/* Bundled Demo Datasets */}
      <div>
        <h2 className="mb-2 text-xs font-semibold tracking-wider text-slate-400 uppercase">
          One-Click Sample Datasets
        </h2>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-1">
          {(
            [
              {
                id: "clinic_claims",
                label: "Clinic Billing Claims",
                rows: "250 rows",
                accent: "text-cyan-400",
              },
              {
                id: "retail_orders",
                label: "E-Commerce Retail Orders",
                rows: "300 rows",
                accent: "text-indigo-400",
              },
            ] as const
          ).map((item) => {
            const isActive = activeTable === item.id;
            const isLoaded = datasets.some((d) => d.tableName === item.id);
            return (
              <button
                key={item.id}
                type="button"
                disabled={loading}
                aria-pressed={isActive}
                onClick={() => onLoadBundled(item.id)}
                className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-xs transition disabled:cursor-not-allowed disabled:opacity-50 ${
                  isActive
                    ? "border-cyan-500/70 bg-cyan-950/35 text-slate-100"
                    : "border-slate-700/80 bg-slate-800/70 text-slate-200 hover:border-cyan-500/50 hover:bg-slate-800"
                }`}
              >
                <span className="flex min-w-0 items-center gap-2 font-medium">
                  <FileSpreadsheet
                    className={`h-4 w-4 shrink-0 ${item.accent}`}
                    aria-hidden="true"
                  />
                  <span className="truncate">{item.label}</span>
                </span>
                <span className="flex shrink-0 items-center gap-1.5 font-mono text-[11px] text-slate-400">
                  {isActive ? (
                    <span className="inline-flex items-center gap-0.5 rounded bg-cyan-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-cyan-300">
                      <Check className="h-3 w-3" aria-hidden="true" />
                      Active
                    </span>
                  ) : isLoaded ? (
                    <span className="text-emerald-400">Loaded</span>
                  ) : (
                    <span>{item.rows}</span>
                  )}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Local Dropzone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        onClick={() => inputRef.current?.click()}
        role="button"
        tabIndex={0}
        aria-label="Mount local CSV, JSON, or Parquet file into browser memory"
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            inputRef.current?.click();
          }
        }}
        className={`cursor-pointer rounded-xl border-2 border-dashed px-3 py-3 text-center transition ${
          dragging
            ? "border-cyan-400 bg-cyan-950/30"
            : "border-slate-700 bg-slate-900/40 hover:border-slate-500 hover:bg-slate-900/70"
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          accept=".csv,.json,.ndjson,.jsonl,.parquet"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onUploadFile(file);
            e.target.value = "";
          }}
        />
        <Upload
          className="mx-auto h-4 w-4 text-slate-400"
          aria-hidden="true"
        />
        <p className="mt-1 text-xs font-medium text-slate-200">
          Mount CSV, JSON, or Parquet
        </p>
        <p className="mt-0.5 text-[11px] text-slate-400">
          Analyzed locally in DuckDB-WASM · Never uploaded
        </p>
      </div>

      {/* Schema Inspector */}
      <div className="flex-1 overflow-y-auto">
        <div className="mb-2 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setMobileSchemaOpen((prev) => !prev)}
            aria-expanded={mobileSchemaOpen}
            className="flex items-center gap-1.5 text-left lg:pointer-events-none"
          >
            <h2 className="text-xs font-semibold tracking-wider text-slate-400 uppercase">
              Schema Inspector
            </h2>
            {activeDataset && (
              <span className="font-mono text-[10px] text-cyan-300 lg:hidden">
                ({activeDataset.tableName} · {activeDataset.profile.columns.length} cols)
              </span>
            )}
            <span className="text-slate-400 lg:hidden" aria-hidden="true">
              {mobileSchemaOpen ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" />
              )}
            </span>
          </button>
          <span className="flex items-center gap-1 text-[10px] text-slate-400">
            <Lock className="h-3 w-3 text-emerald-400" aria-hidden="true" />
            No string samples
          </span>
        </div>

        <div className={`${mobileSchemaOpen ? "block" : "hidden"} lg:block`}>
          {isBooting && datasets.length === 0 ? (
            <div
              className="space-y-2 rounded-lg border border-slate-800 bg-slate-950/60 p-3"
              aria-live="polite"
            >
              <div className="flex items-center justify-between text-[11px] text-cyan-300">
                <span>Initializing DuckDB-WASM…</span>
                <span className="font-mono">{engineProgress.percent}%</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                <div
                  className="h-full rounded-full bg-cyan-400 transition-all duration-300"
                  style={{ width: `${Math.max(10, engineProgress.percent)}%` }}
                />
              </div>
              <div className="space-y-1.5 pt-1">
                {[1, 2, 3, 4].map((i) => (
                  <div
                    key={i}
                    className="h-7 animate-pulse rounded bg-slate-900/90"
                  />
                ))}
              </div>
            </div>
          ) : datasets.length === 0 ? (
            <p className="rounded-lg border border-slate-800 bg-slate-950/50 p-3 text-xs text-slate-400">
              No local tables loaded yet. Pick a sample dataset or mount a local file.
            </p>
          ) : (
            <div className="flex flex-col gap-2">
              {datasets.map((ds) => {
                const isOpen = (expandedTable ?? activeTable) === ds.tableName;
                const isActive = activeTable === ds.tableName;
                return (
                  <div
                    key={ds.tableName}
                    className={`rounded-lg border ${
                      isActive
                        ? "border-cyan-500/50 bg-slate-900"
                        : "border-slate-800 bg-slate-950/50"
                    }`}
                  >
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() => {
                        onSelectTable(ds.tableName);
                        setExpandedTable(isOpen ? null : ds.tableName);
                      }}
                      className="flex w-full items-center justify-between px-3 py-2 text-left"
                    >
                      <span className="flex items-center gap-2 text-xs font-semibold text-slate-100">
                        <Database
                          className="h-3.5 w-3.5 text-cyan-400"
                          aria-hidden="true"
                        />
                        <span className="font-mono">{ds.tableName}</span>
                      </span>
                      <span className="flex items-center gap-1.5 text-[11px] text-slate-400">
                        <span>{ds.profile.rowCount.toLocaleString()} rows</span>
                        {isOpen ? (
                          <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                      </span>
                    </button>

                    {isOpen && (
                      <div className="border-t border-slate-800 px-3 py-2">
                        <ul className="flex flex-col gap-1.5">
                          {ds.profile.columns.map((col) => (
                            <li
                              key={col.name}
                              className="rounded bg-slate-950/75 px-2 py-1.5 text-[11px]"
                            >
                              <div className="flex items-center justify-between gap-2">
                                {onInsertColumn ? (
                                  <button
                                    type="button"
                                    onClick={() => onInsertColumn(col.name)}
                                    title={`Insert ${col.name} into SQL Sandbox`}
                                    className="truncate font-mono font-medium text-slate-200 transition hover:text-cyan-300"
                                  >
                                    {col.name}
                                  </button>
                                ) : (
                                  <span className="truncate font-mono font-medium text-slate-200">
                                    {col.name}
                                  </span>
                                )}
                                <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-cyan-300">
                                  {col.duckdbType}
                                </span>
                              </div>
                              <div className="mt-0.5 flex flex-wrap gap-2 text-[10px] text-slate-400">
                                {col.distinctCount !== undefined && (
                                  <span>distinct: {col.distinctCount}</span>
                                )}
                                {col.nullPercentage !== undefined && (
                                  <span>null: {col.nullPercentage.toFixed(1)}%</span>
                                )}
                                {col.minNumericOrDate !== undefined && (
                                  <span className="text-emerald-400/90">
                                    [{String(col.minNumericOrDate)} ..{" "}
                                    {String(col.maxNumericOrDate)}]
                                  </span>
                                )}
                              </div>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}
