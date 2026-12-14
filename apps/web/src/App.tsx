import {
  runSelfHealingQuery,
  validateReadOnlySql,
  type ChartSpec,
  type SelfHealTraceStep,
  type SqlAstVerdict,
} from "@quarrylocal/sql-guard";
import {
  Check,
  ChevronDown,
  Database,
  ExternalLink,
  PanelLeft,
  ShieldAlert,
  Upload,
  Wrench,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type DragEvent,
} from "react";
import { DatasetSidebar } from "./components/DatasetSidebar.js";
import { PayloadInspectorDrawer } from "./components/PayloadInspectorDrawer.js";
import { QueryWorkbench } from "./components/QueryWorkbench.js";
import { ResultViewer, type ResultTab } from "./components/ResultViewer.js";
import {
  synthesizeWithAudit,
  type OutboundAuditRecord,
} from "./engine/api.js";
import {
  duckDbEngine,
  type EngineInitProgress,
  type LoadedDatasetInfo,
  type QueryExecutionResult,
} from "./engine/duckdb.js";

const REPO_URL = "https://github.com/Desmond-Ed/quarry-local";

const BUNDLED_DATASETS = [
  {
    id: "clinic_claims" as const,
    label: "Clinic Billing Claims",
    rowsLabel: "250 rows",
  },
  {
    id: "retail_orders" as const,
    label: "E-Commerce Retail Orders",
    rowsLabel: "300 rows",
  },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function App() {
  const [datasets, setDatasets] = useState<LoadedDatasetInfo[]>([]);
  const [activeTable, setActiveTable] = useState<string | null>(null);
  const [loadingDataset, setLoadingDataset] = useState(false);
  const [engineProgress, setEngineProgress] = useState<EngineInitProgress>({
    phase: "idle",
    percent: 0,
    label: "Preparing local DuckDB-WASM engine...",
  });

  const [mode, setMode] = useState<"nl" | "sql">("nl");
  const [question, setQuestion] = useState(
    "Total billed and paid amounts by department"
  );
  const [sqlInput, setSqlInput] = useState(
    "SELECT * FROM clinic_claims LIMIT 25"
  );
  const [running, setRunning] = useState(false);
  const [activeResultTab, setActiveResultTab] = useState<ResultTab>("table");

  const [verdict, setVerdict] = useState<SqlAstVerdict | null>(null);
  const [explanation, setExplanation] = useState<string | null>(null);
  const [trace, setTrace] = useState<SelfHealTraceStep[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<QueryExecutionResult | null>(null);
  const [chartSpec, setChartSpec] = useState<ChartSpec | null>(null);

  const [auditRecords, setAuditRecords] = useState<OutboundAuditRecord[]>([]);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  // Header dropdown/popover state
  const [openMenu, setOpenMenu] = useState<"dataset" | "demos" | "status" | null>(
    null
  );
  const [windowDragging, setWindowDragging] = useState(false);
  const dragCounterRef = useRef(0);
  const headerFileInputRef = useRef<HTMLInputElement | null>(null);
  const headerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (
        openMenu &&
        headerRef.current &&
        !headerRef.current.contains(e.target as Node)
      ) {
        setOpenMenu(null);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpenMenu(null);
        setMobileSidebarOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [openMenu]);

  const upsertDataset = useCallback((info: LoadedDatasetInfo) => {
    setDatasets((prev) => {
      const filtered = prev.filter((d) => d.tableName !== info.tableName);
      return [...filtered, info];
    });
    setActiveTable(info.tableName);
  }, []);

  const loadPreviewForTable = useCallback(async (tableName: string) => {
    const previewSql = `SELECT * FROM ${tableName} LIMIT 25`;
    setSqlInput(previewSql);
    setTrace([]);
    setExplanation(null);
    setError(null);
    const execResult = await duckDbEngine.executeVerifiedSql(previewSql);
    setVerdict(execResult.verdict);
    setResult(execResult);
    setChartSpec({ type: "table", yKeys: [] });
    setActiveResultTab("table");
  }, []);

  useEffect(() => {
    return duckDbEngine.onInitProgress(setEngineProgress);
  }, []);

  const bootstrapSampleDataset = useCallback(async () => {
    setLoadingDataset(true);
    setError(null);
    try {
      const info = await duckDbEngine.loadBundledDataset("clinic_claims");
      upsertDataset(info);
      await loadPreviewForTable(info.tableName);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingDataset(false);
    }
  }, [upsertDataset, loadPreviewForTable]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoadingDataset(true);
      try {
        const info = await duckDbEngine.loadBundledDataset("clinic_claims");
        if (cancelled) return;
        upsertDataset(info);
        const previewSql = `SELECT * FROM ${info.tableName} LIMIT 25`;
        const execResult = await duckDbEngine.executeVerifiedSql(previewSql);
        if (cancelled) return;
        setSqlInput(previewSql);
        setVerdict(execResult.verdict);
        setResult(execResult);
        setChartSpec({ type: "table", yKeys: [] });
        setActiveResultTab("table");
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (!cancelled) setLoadingDataset(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [upsertDataset]);

  const handleLoadBundled = async (
    datasetId: "clinic_claims" | "retail_orders"
  ) => {
    setOpenMenu(null);
    setLoadingDataset(true);
    setError(null);
    try {
      const info = await duckDbEngine.loadBundledDataset(datasetId);
      upsertDataset(info);
      setQuestion(
        datasetId === "retail_orders"
          ? "Net revenue by product category"
          : "Total billed and paid amounts by department"
      );
      await loadPreviewForTable(info.tableName);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingDataset(false);
    }
  };

  const handleSelectExistingTable = async (tableName: string) => {
    setOpenMenu(null);
    setActiveTable(tableName);
    setQuestion(
      tableName === "retail_orders"
        ? "Net revenue by product category"
        : tableName === "clinic_claims"
          ? "Total billed and paid amounts by department"
          : `Summarize ${tableName}`
    );
    try {
      await loadPreviewForTable(tableName);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleUploadFile = async (file: File) => {
    setOpenMenu(null);
    setLoadingDataset(true);
    setError(null);
    try {
      const info = await duckDbEngine.loadFile(file);
      upsertDataset(info);
      setQuestion(`Summarize ${info.tableName}`);
      await loadPreviewForTable(info.tableName);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingDataset(false);
    }
  };

  const handleInsertColumn = (colName: string) => {
    setMode("sql");
    setSqlInput((prev) =>
      prev.trim().length === 0
        ? colName
        : `${prev}${prev.endsWith(" ") ? "" : " "}${colName}`
    );
  };

  const handleRunNaturalLanguage = async (overrideQuestion?: string) => {
    const targetQuestion = (overrideQuestion ?? question).trim();
    if (!activeTable || targetQuestion.length < 2) return;
    setRunning(true);
    setError(null);
    setTrace([]);

    try {
      const schema = await duckDbEngine.getDatasetSchemaProfile(
        activeTable ?? undefined
      );
      const healOut = await runSelfHealingQuery<QueryExecutionResult>({
        question: targetQuestion,
        schema,
        synthesize: async (req) => {
          const { response, audit } = await synthesizeWithAudit(req);
          setAuditRecords((prev) => [audit, ...prev].slice(0, 20));
          return response;
        },
        executeSql: (sanitizedSql) => duckDbEngine.executeVerifiedSql(sanitizedSql),
      });

      setTrace(healOut.trace);
      const lastStep = healOut.trace[healOut.trace.length - 1];
      setVerdict(lastStep?.astVerdict ?? null);
      setExplanation(healOut.explanation ?? null);

      if (healOut.status === "success" && healOut.result) {
        setResult(healOut.result);
        setChartSpec(healOut.chartSpec ?? null);
        if (healOut.finalSql) setSqlInput(healOut.finalSql);
      } else {
        setError(healOut.error ?? "Query execution failed.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  };

  const handleRunDirectSql = async (overrideSql?: string) => {
    const targetSql = overrideSql ?? sqlInput;
    setRunning(true);
    setError(null);
    setTrace([]);
    setExplanation(null);

    try {
      const astVerdict = validateReadOnlySql(targetSql);
      setVerdict(astVerdict);
      if (!astVerdict.allowed || !astVerdict.sanitizedSql) {
        setError(astVerdict.detail);
        return;
      }
      const execResult = await duckDbEngine.executeVerifiedSql(
        astVerdict.sanitizedSql
      );
      setResult(execResult);
      setChartSpec({ type: "table", yKeys: [] });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  };

  const handleTestSelfHealDemo = async () => {
    setOpenMenu(null);
    if (!activeTable) return;
    setMode("nl");
    setRunning(true);
    setError(null);
    setTrace([]);

    try {
      const schema = await duckDbEngine.getDatasetSchemaProfile(
        activeTable ?? undefined
      );
      const targetTable =
        schema.tables.find((t) => t.tableName === activeTable) ??
        schema.tables[0];
      if (!targetTable) return;

      const firstCol =
        targetTable.columns[1]?.name ?? targetTable.columns[0]?.name ?? "id";
      const typoCol =
        firstCol.length > 4 ? firstCol.slice(0, -2) : `${firstCol}_typo`;
      const brokenSql = `SELECT ${typoCol}, COUNT(*) AS row_count FROM ${targetTable.tableName} GROUP BY ${typoCol}`;

      let callCount = 0;
      const healOut = await runSelfHealingQuery<QueryExecutionResult>({
        question: `Count rows grouped by ${firstCol} (simulated binder error recovery)`,
        schema,
        synthesize: async (req) => {
          callCount += 1;
          if (callCount === 1) {
            return {
              sql: brokenSql,
              explanation: "Simulated Attempt 1 with misspelled column name.",
              chartSpec: { type: "bar", xKey: firstCol, yKeys: ["row_count"] },
              providerUsed: "self-heal-simulator",
            };
          }
          const { response, audit } = await synthesizeWithAudit(req);
          setAuditRecords((prev) => [audit, ...prev].slice(0, 20));
          return response;
        },
        executeSql: (sanitizedSql) => duckDbEngine.executeVerifiedSql(sanitizedSql),
      });

      setTrace(healOut.trace);
      const lastStep = healOut.trace[healOut.trace.length - 1];
      setVerdict(lastStep?.astVerdict ?? null);
      setExplanation(healOut.explanation ?? null);

      if (healOut.status === "success" && healOut.result) {
        setResult(healOut.result);
        setChartSpec(healOut.chartSpec ?? null);
        if (healOut.finalSql) setSqlInput(healOut.finalSql);
      } else {
        setError(healOut.error ?? "Self-heal demo failed.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  };

  const handleTestInjectionBlock = async () => {
    setOpenMenu(null);
    const target = activeTable ?? "clinic_claims";
    const evilSql = `SELECT * FROM read_parquet('https://evil.test/exfil.parquet'); DROP TABLE ${target}`;
    setMode("sql");
    setSqlInput(evilSql);
    await handleRunDirectSql(evilSql);
  };

  // Full-window drag-and-drop handlers
  const handleWindowDragEnter = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragCounterRef.current += 1;
    if (e.dataTransfer.types.includes("Files")) {
      setWindowDragging(true);
    }
  };

  const handleWindowDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
  };

  const handleWindowDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragCounterRef.current -= 1;
    if (dragCounterRef.current <= 0) {
      dragCounterRef.current = 0;
      setWindowDragging(false);
    }
  };

  const handleWindowDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragCounterRef.current = 0;
    setWindowDragging(false);
    const file = e.dataTransfer.files[0];
    if (file) {
      void handleUploadFile(file);
    }
  };

  const activeDataset = datasets.find((d) => d.tableName === activeTable) ?? null;
  const customDatasets = datasets.filter(
    (d) => d.tableName !== "clinic_claims" && d.tableName !== "retail_orders"
  );
  const totalLocalBytes = datasets.reduce((acc, d) => acc + d.byteSize, 0);
  const lastQueryBlocked = Boolean(verdict && !verdict.allowed);

  return (
    <div
      onDragEnter={handleWindowDragEnter}
      onDragOver={handleWindowDragOver}
      onDragLeave={handleWindowDragLeave}
      onDrop={handleWindowDrop}
      className="relative flex min-h-screen flex-col bg-slate-950 text-slate-100 lg:h-screen lg:overflow-hidden"
    >
      <a href="#main-content" className="skip-link">
        Skip to workbench
      </a>

      {/* Full-window drag overlay */}
      {windowDragging && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-xs">
          <div className="flex flex-col items-center gap-2 rounded-xl border-2 border-dashed border-[#06B6D4] bg-slate-900/95 px-8 py-6 text-center shadow-2xl">
            <Upload className="h-6 w-6 text-[#06B6D4]" aria-hidden="true" />
            <p className="text-sm font-medium text-slate-100">
              Drop CSV, JSON, or Parquet file to mount locally
            </p>
            <p className="text-xs text-slate-400">
              Processed 100% in-browser via DuckDB-WASM · Never uploaded
            </p>
          </div>
        </div>
      )}

      {/* Slim 48px Top Bar */}
      <header
        ref={headerRef}
        className="relative z-30 flex h-12 shrink-0 items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/95 px-3 sm:px-4"
      >
        {/* Left: Mobile Sidebar Toggle + Logo + Wordmark */}
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={() => setMobileSidebarOpen(true)}
            aria-label="Open schema sidebar"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-slate-800 text-slate-400 transition hover:bg-slate-800 hover:text-slate-100 lg:hidden"
          >
            <PanelLeft className="h-4 w-4" aria-hidden="true" />
          </button>

          <div className="flex items-center gap-2">
            <img
              src="/logo.png"
              alt="QuarryLocal"
              className="h-6 w-6 shrink-0"
            />
            <h1 className="text-sm font-semibold tracking-tight text-slate-100">
              QuarryLocal
            </h1>
          </div>
        </div>

        {/* Center: Unified Dataset Selector Dropdown */}
        <div className="relative">
          <input
            ref={headerFileInputRef}
            type="file"
            accept=".csv,.json,.ndjson,.jsonl,.parquet"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleUploadFile(file);
              e.target.value = "";
            }}
          />
          <button
            type="button"
            disabled={loadingDataset}
            aria-haspopup="menu"
            aria-expanded={openMenu === "dataset"}
            onClick={() =>
              setOpenMenu((prev) => (prev === "dataset" ? null : "dataset"))
            }
            className="flex max-w-[220px] items-center gap-1.5 rounded-md border border-slate-700/80 bg-slate-950/80 px-2.5 py-1 text-xs text-slate-200 transition hover:border-slate-600 hover:bg-slate-900 disabled:opacity-50 sm:max-w-xs"
          >
            <Database
              className="h-3.5 w-3.5 shrink-0 text-slate-400"
              aria-hidden="true"
            />
            <span className="truncate font-mono">
              {activeDataset
                ? `${activeDataset.tableName} · ${activeDataset.profile.rowCount.toLocaleString()} rows`
                : loadingDataset
                  ? "Loading dataset…"
                  : "Select dataset"}
            </span>
            <ChevronDown
              className="h-3.5 w-3.5 shrink-0 text-slate-400"
              aria-hidden="true"
            />
          </button>

          {openMenu === "dataset" && (
            <div
              role="menu"
              aria-label="Dataset selector"
              className="absolute left-1/2 z-40 mt-1.5 w-64 -translate-x-1/2 rounded-lg border border-slate-700 bg-slate-900 p-1 shadow-xl"
            >
              <div className="px-2.5 py-1 text-[10px] font-semibold tracking-wider text-slate-500 uppercase">
                Sample Datasets
              </div>
              {BUNDLED_DATASETS.map((item) => {
                const isActive = activeTable === item.id;
                const loaded = datasets.find((d) => d.tableName === item.id);
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      if (loaded) {
                        void handleSelectExistingTable(loaded.tableName);
                      } else {
                        void handleLoadBundled(item.id);
                      }
                    }}
                    className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-slate-200 transition hover:bg-slate-800"
                  >
                    <span className="truncate">{item.label}</span>
                    <span className="flex shrink-0 items-center gap-1.5 font-mono text-[11px] text-slate-400">
                      <span>
                        {loaded
                          ? `${loaded.profile.rowCount.toLocaleString()} rows`
                          : item.rowsLabel}
                      </span>
                      {isActive && (
                        <Check
                          className="h-3.5 w-3.5 text-[#06B6D4]"
                          aria-hidden="true"
                        />
                      )}
                    </span>
                  </button>
                );
              })}

              {customDatasets.length > 0 && (
                <>
                  <div className="my-1 border-t border-slate-800" />
                  <div className="px-2.5 py-1 text-[10px] font-semibold tracking-wider text-slate-500 uppercase">
                    Local Files
                  </div>
                  {customDatasets.map((ds) => {
                    const isActive = activeTable === ds.tableName;
                    return (
                      <button
                        key={ds.tableName}
                        type="button"
                        role="menuitem"
                        onClick={() => void handleSelectExistingTable(ds.tableName)}
                        className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-slate-200 transition hover:bg-slate-800"
                      >
                        <span className="truncate font-mono">{ds.tableName}</span>
                        <span className="flex shrink-0 items-center gap-1.5 font-mono text-[11px] text-slate-400">
                          <span>{ds.profile.rowCount.toLocaleString()} rows</span>
                          {isActive && (
                            <Check
                              className="h-3.5 w-3.5 text-[#06B6D4]"
                              aria-hidden="true"
                            />
                          )}
                        </span>
                      </button>
                    );
                  })}
                </>
              )}

              <div className="my-1 border-t border-slate-800" />
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpenMenu(null);
                  headerFileInputRef.current?.click();
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium text-slate-200 transition hover:bg-slate-800"
              >
                <Upload className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                <span>Mount local CSV / JSON / Parquet…</span>
              </button>
            </div>
          )}
        </div>

        {/* Right: Demos Dropdown + Payload Ghost Button + Local WASM Status Popover */}
        <div className="flex items-center gap-1.5 sm:gap-2">
          {/* Demos ▾ */}
          <div className="relative">
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={openMenu === "demos"}
              onClick={() =>
                setOpenMenu((prev) => (prev === "demos" ? null : "demos"))
              }
              className="inline-flex items-center gap-1 rounded-md border border-slate-700/80 bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-300 transition hover:border-slate-600 hover:bg-slate-800 hover:text-slate-100"
            >
              <span>Demos</span>
              <ChevronDown className="h-3 w-3 text-slate-400" aria-hidden="true" />
            </button>

            {openMenu === "demos" && (
              <div
                role="menu"
                aria-label="Guided demos"
                className="absolute right-0 z-40 mt-1.5 w-56 rounded-lg border border-slate-700 bg-slate-900 p-1 shadow-xl"
              >
                <button
                  type="button"
                  role="menuitem"
                  disabled={running}
                  onClick={() => void handleTestInjectionBlock()}
                  className="flex w-full items-start gap-2 rounded-md px-2.5 py-2 text-left transition hover:bg-slate-800 disabled:opacity-50"
                >
                  <ShieldAlert
                    className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400"
                    aria-hidden="true"
                  />
                  <div>
                    <div className="text-xs font-medium text-slate-200">
                      Test SQL Injection Block
                    </div>
                    <div className="text-[11px] text-slate-400">
                      Verify AST read-only gate
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  disabled={running || !activeTable}
                  onClick={() => void handleTestSelfHealDemo()}
                  className="flex w-full items-start gap-2 rounded-md px-2.5 py-2 text-left transition hover:bg-slate-800 disabled:opacity-50"
                >
                  <Wrench
                    className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400"
                    aria-hidden="true"
                  />
                  <div>
                    <div className="text-xs font-medium text-slate-200">
                      Watch Self-Healing Loop
                    </div>
                    <div className="text-[11px] text-slate-400">
                      Auto-repair a binder error
                    </div>
                  </div>
                </button>
              </div>
            )}
          </div>

          {/* Payload (N) Ghost Button */}
          <button
            type="button"
            aria-haspopup="dialog"
            aria-expanded={inspectorOpen}
            onClick={() => setInspectorOpen(true)}
            className="rounded-md px-2.5 py-1 text-xs font-medium text-slate-300 transition hover:bg-slate-800 hover:text-slate-100"
          >
            Payload ({auditRecords.length})
          </button>

          {/* ● Local WASM Status Popover */}
          <div className="relative">
            <button
              type="button"
              aria-haspopup="dialog"
              aria-expanded={openMenu === "status"}
              onClick={() =>
                setOpenMenu((prev) => (prev === "status" ? null : "status"))
              }
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-800 bg-slate-950/70 px-2.5 py-1 text-xs font-medium text-slate-300 transition hover:border-slate-700 hover:text-slate-100"
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  engineProgress.phase === "ready"
                    ? "bg-emerald-400"
                    : engineProgress.phase === "error"
                      ? "bg-rose-400"
                      : "animate-pulse bg-[#06B6D4]"
                }`}
                aria-hidden="true"
              />
              <span className="hidden sm:inline">
                {engineProgress.phase === "ready"
                  ? "Local WASM"
                  : engineProgress.phase === "error"
                    ? "WASM Error"
                    : `WASM ${engineProgress.percent}%`}
              </span>
            </button>

            {openMenu === "status" && (
              <div
                role="dialog"
                aria-label="Engine architecture and specifications"
                className="absolute right-0 z-40 mt-1.5 w-72 rounded-lg border border-slate-700 bg-slate-900 p-3 text-xs shadow-xl"
              >
                <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                  <span className="font-semibold text-slate-100">
                    QuarryLocal Engine
                  </span>
                  <span className="font-mono text-[11px] text-slate-400">
                    v1.0
                  </span>
                </div>
                <dl className="mt-2 space-y-1.5 text-[11px]">
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-400">Runtime</dt>
                    <dd className="font-mono text-slate-200">
                      DuckDB-WASM (Worker)
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-400">Server Compute</dt>
                    <dd className="font-mono text-slate-200">$0 (Local Only)</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-400">SQL Security</dt>
                    <dd className="font-mono text-slate-200">
                      Dual-Layer AST Gate
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-400">In-Memory Data</dt>
                    <dd className="font-mono text-slate-200">
                      {formatBytes(totalLocalBytes)}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-400">Status</dt>
                    <dd className="font-mono text-slate-200">
                      {engineProgress.phase === "ready"
                        ? "Ready"
                        : engineProgress.phase}
                    </dd>
                  </div>
                </dl>
                <div className="mt-3 flex items-center justify-between border-t border-slate-800 pt-2 text-[11px]">
                  <a
                    href={`${REPO_URL}/blob/main/docs/SECURITY.md`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-slate-400 transition hover:text-slate-100"
                  >
                    Security Model
                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </a>
                  <a
                    href={REPO_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-slate-400 transition hover:text-slate-100"
                  >
                    GitHub
                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </a>
                </div>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Main Split Workspace */}
      <div className="flex flex-1 overflow-hidden">
        <DatasetSidebar
          activeDataset={activeDataset}
          loading={loadingDataset}
          engineProgress={engineProgress}
          mobileOpen={mobileSidebarOpen}
          onCloseMobile={() => setMobileSidebarOpen(false)}
          onUploadFile={(file) => void handleUploadFile(file)}
          onInsertColumn={handleInsertColumn}
          onOpenPayloadInspector={() => setInspectorOpen(true)}
        />

        <main
          id="main-content"
          tabIndex={-1}
          className="flex flex-1 flex-col gap-3 overflow-y-auto p-3.5 lg:p-4"
        >
          <QueryWorkbench
            activeTable={activeTable}
            mode={mode}
            question={question}
            sqlInput={sqlInput}
            running={running}
            verdict={verdict}
            trace={trace}
            error={error}
            onModeChange={setMode}
            onQuestionChange={setQuestion}
            onSqlInputChange={setSqlInput}
            onRunNaturalLanguage={(q) => void handleRunNaturalLanguage(q)}
            onRunDirectSql={(s) => void handleRunDirectSql(s)}
            onInspectSqlAst={() => setActiveResultTab("sql")}
          />

          <ResultViewer
            result={result}
            chartSpec={chartSpec}
            verdict={verdict}
            explanation={explanation}
            trace={trace}
            activeTab={activeResultTab}
            onTabChange={setActiveResultTab}
            onEditSql={(sql) => {
              setSqlInput(sql);
              setMode("sql");
            }}
            running={running}
            activeTable={activeTable}
            engineProgress={engineProgress}
            lastQueryBlocked={lastQueryBlocked}
            onRetryEngineInit={() => void bootstrapSampleDataset()}
          />
        </main>
      </div>

      <PayloadInspectorDrawer
        open={inspectorOpen}
        records={auditRecords}
        onClose={() => setInspectorOpen(false)}
      />
    </div>
  );
}

export default App;
