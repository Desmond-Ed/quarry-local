import {
  ChevronDown,
  ChevronRight,
  Database,
  FileSpreadsheet,
  Lock,
  ShieldCheck,
  Upload,
} from "lucide-react";
import { useRef, useState, type DragEvent } from "react";
import type { LoadedDatasetInfo } from "../engine/duckdb.js";

interface DatasetSidebarProps {
  datasets: LoadedDatasetInfo[];
  activeTable: string | null;
  loading: boolean;
  onSelectTable: (tableName: string) => void;
  onLoadBundled: (datasetId: "clinic_claims" | "retail_orders") => void;
  onUploadFile: (file: File) => void;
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
  onSelectTable,
  onLoadBundled,
  onUploadFile,
}: DatasetSidebarProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [expandedTable, setExpandedTable] = useState<string | null>(activeTable);

  const totalLocalBytes = datasets.reduce((acc, d) => acc + d.byteSize, 0);

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files[0];
    if (file) {
      onUploadFile(file);
    }
  };

  return (
    <aside className="flex w-full flex-col gap-4 border-b border-slate-800 bg-slate-900/70 p-4 lg:w-80 lg:shrink-0 lg:border-r lg:border-b-0">
      {/* Zero-Upload Privacy Pill */}
      <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/30 p-3">
        <div className="flex items-center gap-2 text-emerald-300">
          <ShieldCheck className="h-4 w-4 shrink-0" />
          <span className="text-xs font-semibold tracking-wide uppercase">
            0 Bytes Uploaded — 100% Local WASM
          </span>
        </div>
        <p className="mt-1.5 text-xs text-slate-300">
          Local dataset bytes in browser:{" "}
          <span className="font-mono font-semibold text-emerald-300">
            {formatBytes(totalLocalBytes)}
          </span>
          . Only anonymized schema metadata reaches the LLM proxy.
        </p>
      </div>

      {/* Bundled Demo Datasets */}
      <div>
        <h2 className="mb-2 text-xs font-semibold tracking-wider text-slate-400 uppercase">
          Bundled Zero-PII Datasets
        </h2>
        <div className="grid grid-cols-1 gap-2">
          <button
            type="button"
            disabled={loading}
            onClick={() => onLoadBundled("clinic_claims")}
            className="flex items-center justify-between rounded-lg border border-slate-700/80 bg-slate-800/70 px-3 py-2 text-left text-xs transition hover:border-cyan-500/60 hover:bg-slate-800 disabled:opacity-50"
          >
            <span className="flex items-center gap-2 font-medium text-slate-100">
              <FileSpreadsheet className="h-4 w-4 text-cyan-400" />
              Clinic Billing Claims
            </span>
            <span className="font-mono text-[11px] text-slate-400">250 rows</span>
          </button>

          <button
            type="button"
            disabled={loading}
            onClick={() => onLoadBundled("retail_orders")}
            className="flex items-center justify-between rounded-lg border border-slate-700/80 bg-slate-800/70 px-3 py-2 text-left text-xs transition hover:border-cyan-500/60 hover:bg-slate-800 disabled:opacity-50"
          >
            <span className="flex items-center gap-2 font-medium text-slate-100">
              <FileSpreadsheet className="h-4 w-4 text-indigo-400" />
              E-Commerce Retail Orders
            </span>
            <span className="font-mono text-[11px] text-slate-400">300 rows</span>
          </button>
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
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") inputRef.current?.click();
        }}
        className={`cursor-pointer rounded-xl border-2 border-dashed p-4 text-center transition ${
          dragging
            ? "border-cyan-400 bg-cyan-950/30"
            : "border-slate-700 bg-slate-900/40 hover:border-slate-500"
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
        <Upload className="mx-auto h-5 w-5 text-slate-400" />
        <p className="mt-1.5 text-xs font-medium text-slate-200">
          Drop CSV, JSON, or Parquet
        </p>
        <p className="mt-0.5 text-[11px] text-slate-400">
          Processed in-memory via DuckDB-WASM Worker
        </p>
      </div>

      {/* Schema Inspector */}
      <div className="flex-1 overflow-y-auto">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-xs font-semibold tracking-wider text-slate-400 uppercase">
            Schema Inspector
          </h2>
          <span className="flex items-center gap-1 text-[10px] text-slate-400">
            <Lock className="h-3 w-3 text-emerald-400" />
            No string samples
          </span>
        </div>

        {datasets.length === 0 ? (
          <p className="rounded-lg border border-slate-800 bg-slate-950/50 p-3 text-xs text-slate-400">
            No local tables loaded yet. Pick a demo dataset or drop a file.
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
                    onClick={() => {
                      onSelectTable(ds.tableName);
                      setExpandedTable(isOpen ? null : ds.tableName);
                    }}
                    className="flex w-full items-center justify-between px-3 py-2 text-left"
                  >
                    <span className="flex items-center gap-2 text-xs font-semibold text-slate-100">
                      <Database className="h-3.5 w-3.5 text-cyan-400" />
                      <span className="font-mono">{ds.tableName}</span>
                    </span>
                    <span className="flex items-center gap-1.5 text-[11px] text-slate-400">
                      <span>{ds.profile.rowCount} rows</span>
                      {isOpen ? (
                        <ChevronDown className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5" />
                      )}
                    </span>
                  </button>

                  {isOpen && (
                    <div className="border-t border-slate-800 px-3 py-2">
                      <ul className="flex flex-col gap-1.5">
                        {ds.profile.columns.map((col) => (
                          <li
                            key={col.name}
                            className="rounded bg-slate-950/70 px-2 py-1 text-[11px]"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono font-medium text-slate-200">
                                {col.name}
                              </span>
                              <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-cyan-300">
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
    </aside>
  );
}
