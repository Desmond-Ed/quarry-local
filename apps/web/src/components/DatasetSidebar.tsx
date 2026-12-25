import { Lock, Plus, Search, X } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import type {
  EngineInitProgress,
  LoadedDatasetInfo,
} from "../engine/duckdb.js";

interface DatasetSidebarProps {
  activeDataset: LoadedDatasetInfo | null;
  loading: boolean;
  engineProgress: EngineInitProgress;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onUploadFile: (file: File) => void;
  onInsertColumn?: (colName: string) => void;
  onOpenPayloadInspector: () => void;
}

export function DatasetSidebar({
  activeDataset,
  loading,
  engineProgress,
  mobileOpen,
  onCloseMobile,
  onUploadFile,
  onInsertColumn,
  onOpenPayloadInspector,
}: DatasetSidebarProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [filterText, setFilterText] = useState("");

  const isBooting =
    loading ||
    (engineProgress.phase !== "ready" &&
      engineProgress.phase !== "error" &&
      !activeDataset);

  const filteredColumns = useMemo(() => {
    if (!activeDataset) return [];
    const q = filterText.trim().toLowerCase();
    if (!q) return activeDataset.profile.columns;
    return activeDataset.profile.columns.filter(
      (col) =>
        col.name.toLowerCase().includes(q) ||
        col.duckdbType.toLowerCase().includes(q)
    );
  }, [activeDataset, filterText]);

  const sidebarContent = (
    <div className="flex h-full flex-col bg-slate-900/80">
      {/* Top Action + Filter */}
      <div className="flex flex-col gap-2 border-b border-slate-800 p-3">
        <div className="flex items-center justify-between lg:hidden">
          <span className="text-xs font-semibold text-slate-200">
            Schema &amp; Columns
          </span>
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close schema sidebar"
            className="rounded p-1 text-slate-400 transition hover:bg-slate-800 hover:text-slate-100"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <input
          id="dataset-file-upload"
          name="datasetFile"
          ref={inputRef}
          type="file"
          accept=".csv,.json,.ndjson,.jsonl,.parquet"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) {
              onUploadFile(file);
              onCloseMobile();
            }
            e.target.value = "";
          }}
        />
        <button
          type="button"
          disabled={loading}
          onClick={() => inputRef.current?.click()}
          className="flex w-full items-center justify-center gap-1.5 rounded-md border border-slate-700 bg-slate-800/80 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-slate-600 hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Plus className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
          <span>Mount CSV / JSON / Parquet</span>
        </button>

        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-500"
            aria-hidden="true"
          />
          <input
            id="column-filter-input"
            name="columnFilter"
            type="text"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder="Filter columns..."
            aria-label="Filter columns"
            className="w-full rounded-md border border-slate-800 bg-slate-950/90 py-1.5 pr-7 pl-8 text-xs text-slate-200 placeholder-slate-500 transition focus:border-slate-600 focus:outline-none"
          />
          {filterText && (
            <button
              type="button"
              onClick={() => setFilterText("")}
              aria-label="Clear column filter"
              className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-0.5 text-slate-500 hover:text-slate-300"
            >
              <X className="h-3 w-3" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* Column List */}
      <div className="flex-1 overflow-y-auto px-3 py-2">
        {activeDataset && (
          <div className="mb-1.5 flex items-center justify-between text-[11px] text-slate-500">
            <span className="truncate font-mono text-slate-400">
              {activeDataset.tableName}
            </span>
            <span className="shrink-0 font-mono">
              {filteredColumns.length}
              {filterText ? ` / ${activeDataset.profile.columns.length}` : ""} cols
            </span>
          </div>
        )}

        {isBooting && !activeDataset ? (
          <div className="space-y-2 py-2" aria-live="polite">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>Loading local schema…</span>
              <span className="font-mono">{engineProgress.percent}%</span>
            </div>
            <div className="h-1 w-full overflow-hidden rounded-full bg-slate-800">
              <div
                className="h-full rounded-full bg-[#06B6D4] transition-all duration-300"
                style={{ width: `${Math.max(10, engineProgress.percent)}%` }}
              />
            </div>
            <div className="space-y-1.5 pt-1">
              {[1, 2, 3, 4, 5, 6].map((i) => (
                <div
                  key={i}
                  className="h-8 animate-pulse rounded bg-slate-800/60"
                />
              ))}
            </div>
          </div>
        ) : !activeDataset ? (
          <p className="py-4 text-center text-xs text-slate-500">
            No table mounted yet.
          </p>
        ) : filteredColumns.length === 0 ? (
          <p className="py-4 text-center text-xs text-slate-500">
            No columns match &ldquo;{filterText}&rdquo;.
          </p>
        ) : (
          <ul className="divide-y divide-slate-800/80">
            {filteredColumns.map((col) => {
              const hasRange =
                col.minNumericOrDate !== undefined &&
                col.maxNumericOrDate !== undefined;
              const statsParts: string[] = [];
              if (col.distinctCount !== undefined) {
                statsParts.push(`${col.distinctCount.toLocaleString()} distinct`);
              }
              if (col.nullPercentage !== undefined) {
                statsParts.push(`${col.nullPercentage.toFixed(1)}% null`);
              }

              return (
                <li key={col.name} className="py-1.5">
                  <div className="flex items-center justify-between gap-2">
                    {onInsertColumn ? (
                      <button
                        type="button"
                        onClick={() => {
                          onInsertColumn(col.name);
                          onCloseMobile();
                        }}
                        title={`Insert ${col.name} into SQL editor`}
                        className="truncate font-mono text-xs font-medium text-slate-200 transition hover:text-white"
                      >
                        {col.name}
                      </button>
                    ) : (
                      <span className="truncate font-mono text-xs font-medium text-slate-200">
                        {col.name}
                      </span>
                    )}
                    <span className="shrink-0 rounded bg-slate-800/90 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                      {col.duckdbType}
                    </span>
                  </div>
                  <div className="mt-0.5 truncate font-mono text-[11px] text-slate-500">
                    {hasRange
                      ? `[${String(col.minNumericOrDate)} .. ${String(col.maxNumericOrDate)}]`
                      : statsParts.join(" · ") || "-"}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Pinned 1-line Privacy Footer */}
      <button
        type="button"
        onClick={() => {
          onOpenPayloadInspector();
          onCloseMobile();
        }}
        className="flex w-full shrink-0 items-center gap-1.5 border-t border-slate-800 bg-slate-900 px-3 py-2 text-left text-[11px] text-slate-400 transition hover:bg-slate-800/70 hover:text-slate-200"
      >
        <Lock className="h-3 w-3 shrink-0 text-slate-400" aria-hidden="true" />
        <span className="truncate">0 rows uploaded · Schema-only proxy</span>
      </button>
    </div>
  );

  return (
    <>
      {/* Desktop Sidebar */}
      <aside
        aria-label="Dataset schema"
        className="hidden lg:block lg:w-[260px] lg:shrink-0 lg:border-r lg:border-slate-800"
      >
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 flex bg-slate-950/75 backdrop-blur-xs lg:hidden"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) onCloseMobile();
          }}
        >
          <aside
            aria-label="Dataset schema"
            className="h-full w-[260px] max-w-[85vw] border-r border-slate-800 shadow-2xl"
          >
            {sidebarContent}
          </aside>
        </div>
      )}
    </>
  );
}
