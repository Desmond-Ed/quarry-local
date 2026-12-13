import * as duckdb from "@duckdb/duckdb-wasm";
import { Type, type Table as ArrowTable } from "apache-arrow";
import {
  isNumericOrDateDuckDbType,
  sanitizeSchemaProfile,
  validateReadOnlySql,
  type ColumnProfile,
  type DatasetSchemaProfile,
  type SqlAstVerdict,
  type TableProfile,
} from "@quarrylocal/sql-guard";

export type CellValue = string | number | boolean | null;
export type ResultRow = Record<string, CellValue>;

export interface QueryExecutionResult {
  columns: string[];
  rows: ResultRow[];
  previewRowCount: number;
  totalRowCount: number;
  executionMs: number;
  verdict: SqlAstVerdict;
}

export interface LoadedDatasetInfo {
  tableName: string;
  fileName: string;
  byteSize: number;
  profile: TableProfile;
}

export function sanitizeTableName(rawName: string): string {
  const stem = rawName.replace(/\.[^.]+$/, "");
  let cleaned = stem
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!cleaned || /^[0-9]/.test(cleaned)) {
    cleaned = `tbl_${cleaned || "dataset"}`;
  }
  return cleaned.slice(0, 64);
}

function decodeArrowDecimal(words: Uint32Array, scale: number): number {
  let acc = 0n;
  for (let i = words.length - 1; i >= 0; i -= 1) {
    acc = (acc << 32n) + BigInt(words[i] ?? 0);
  }
  const bitWidth = BigInt(words.length * 32);
  const signBit = 1n << (bitWidth - 1n);
  if (bitWidth > 0n && (acc & signBit) !== 0n) {
    acc -= 1n << bitWidth;
  }
  if (scale <= 0) {
    return Number(acc);
  }
  return Number(acc) / 10 ** scale;
}

export function normalizeCellValue(
  val: unknown,
  typeId?: number,
  decimalScale?: number
): CellValue {
  if (val === null || val === undefined) {
    return null;
  }
  if (
    (typeId === Type.Date || typeId === Type.Timestamp) &&
    (typeof val === "number" || typeof val === "bigint")
  ) {
    const ms = Number(val);
    if (Number.isFinite(ms)) {
      return new Date(ms).toISOString().slice(0, 10);
    }
    return null;
  }
  if (val instanceof Uint32Array) {
    return decodeArrowDecimal(val, decimalScale ?? 0);
  }
  if (typeof val === "bigint") {
    if (val >= Number.MIN_SAFE_INTEGER && val <= Number.MAX_SAFE_INTEGER) {
      return Number(val);
    }
    return val.toString();
  }
  if (val instanceof Date) {
    return val.toISOString().slice(0, 10);
  }
  if (typeof val === "number") {
    return Number.isFinite(val) ? val : null;
  }
  if (typeof val === "boolean" || typeof val === "string") {
    return val;
  }
  if (typeof val === "object" && "toString" in val) {
    return String(val);
  }
  return String(val);
}

export function arrowTableToRows(table: ArrowTable): {
  columns: string[];
  rows: ResultRow[];
} {
  const fields = table.schema.fields;
  const columns = fields.map((f) => f.name);
  const rawArray = table.toArray() as Array<Record<string, unknown>>;
  const rows: ResultRow[] = rawArray.map((raw) => {
    const out: ResultRow = {};
    for (const field of fields) {
      const scale =
        "scale" in field.type && typeof field.type.scale === "number"
          ? field.type.scale
          : undefined;
      out[field.name] = normalizeCellValue(
        raw[field.name],
        field.typeId,
        scale
      );
    }
    return out;
  });
  return { columns, rows };
}

export type EngineInitPhase =
  | "idle"
  | "selecting_bundle"
  | "booting_worker"
  | "connecting"
  | "ingesting_dataset"
  | "ready"
  | "error";

export interface EngineInitProgress {
  phase: EngineInitPhase;
  percent: number;
  label: string;
}

type ProgressListener = (progress: EngineInitProgress) => void;

class DuckDBEngine {
  private db: duckdb.AsyncDuckDB | null = null;
  private conn: duckdb.AsyncDuckDBConnection | null = null;
  private worker: Worker | null = null;
  private initPromise: Promise<void> | null = null;
  private loadedTables = new Map<string, LoadedDatasetInfo>();
  private listeners = new Set<ProgressListener>();
  private progress: EngineInitProgress = {
    phase: "idle",
    percent: 0,
    label: "Preparing local DuckDB-WASM engine...",
  };

  onInitProgress(listener: ProgressListener): () => void {
    this.listeners.add(listener);
    listener(this.progress);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emitProgress(phase: EngineInitPhase, percent: number, label: string): void {
    this.progress = { phase, percent, label };
    for (const listener of this.listeners) {
      listener(this.progress);
    }
  }

  async init(): Promise<void> {
    if (this.db && this.conn) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      try {
        this.emitProgress(
          "selecting_bundle",
          15,
          "Selecting optimal DuckDB-WASM bundle for your browser..."
        );
        const bundles = duckdb.getJsDelivrBundles();
        const bundle = await duckdb.selectBundle(bundles);
        if (!bundle.mainWorker) {
          throw new Error("DuckDB-WASM worker bundle URL was not resolved.");
        }

        this.emitProgress(
          "booting_worker",
          45,
          "Downloading & instantiating WebAssembly engine in Web Worker..."
        );
        const workerBlobUrl = URL.createObjectURL(
          new Blob([`importScripts("${bundle.mainWorker}");`], {
            type: "text/javascript",
          })
        );
        const worker = new Worker(workerBlobUrl);
        const logger = new duckdb.ConsoleLogger(duckdb.LogLevel.WARNING);
        const db = new duckdb.AsyncDuckDB(logger, worker);
        try {
          await db.instantiate(bundle.mainModule, bundle.pthreadWorker);
        } finally {
          URL.revokeObjectURL(workerBlobUrl);
        }

        this.emitProgress(
          "connecting",
          75,
          "Opening isolated in-memory DuckDB connection..."
        );
        const conn = await db.connect();

        this.worker = worker;
        this.db = db;
        this.conn = conn;
      } catch (err) {
        this.initPromise = null;
        this.emitProgress(
          "error",
          0,
          err instanceof Error ? err.message : "DuckDB-WASM initialization failed."
        );
        throw err;
      }
    })();

    return this.initPromise;
  }

  private async ensureReady(): Promise<{
    db: duckdb.AsyncDuckDB;
    conn: duckdb.AsyncDuckDBConnection;
  }> {
    await this.init();
    if (!this.db || !this.conn) {
      throw new Error("DuckDB-WASM failed to initialize.");
    }
    return { db: this.db, conn: this.conn };
  }

  async loadFile(file: File, requestedName?: string): Promise<LoadedDatasetInfo> {
    const { db, conn } = await this.ensureReady();
    const tableName = sanitizeTableName(requestedName ?? file.name);
    this.emitProgress(
      "ingesting_dataset",
      90,
      `Loading ${file.name} locally into DuckDB memory...`
    );
    const ext = file.name.split(".").pop()?.toLowerCase() ?? "";

    const buffer = new Uint8Array(await file.arrayBuffer());
    const virtualName = `${tableName}_${Date.now()}.${ext || "csv"}`;
    await db.registerFileBuffer(virtualName, buffer);

    try {
      let readerExpr: string;
      if (ext === "parquet") {
        readerExpr = `read_parquet('${virtualName}')`;
      } else if (ext === "json" || ext === "ndjson" || ext === "jsonl") {
        readerExpr = `read_json_auto('${virtualName}')`;
      } else {
        readerExpr = `read_csv_auto('${virtualName}', header=true)`;
      }

      await conn.query(
        `CREATE OR REPLACE TABLE "${tableName}" AS SELECT * FROM ${readerExpr}`
      );
    } finally {
      await db.dropFile(virtualName).catch(() => undefined);
    }

    const profile = await this.extractTableProfile(tableName);
    const info: LoadedDatasetInfo = {
      tableName,
      fileName: file.name,
      byteSize: file.size,
      profile,
    };
    this.loadedTables.set(tableName, info);
    this.emitProgress("ready", 100, `DuckDB-WASM ready · ${tableName} loaded`);
    return info;
  }

  async loadBundledDataset(
    datasetId: "clinic_claims" | "retail_orders"
  ): Promise<LoadedDatasetInfo> {
    const response = await fetch(`/datasets/${datasetId}.csv`);
    if (!response.ok) {
      throw new Error(
        `Failed to load bundled dataset '${datasetId}.csv' (${response.status}).`
      );
    }
    const blob = await response.blob();
    const file = new File([blob], `${datasetId}.csv`, { type: "text/csv" });
    return this.loadFile(file, datasetId);
  }

  async extractTableProfile(tableName: string): Promise<TableProfile> {
    const { conn } = await this.ensureReady();
    const safeIdent = sanitizeTableName(tableName);

    const countArrow = await conn.query(
      `SELECT COUNT(*)::BIGINT AS total_rows FROM "${safeIdent}"`
    );
    const countRows = arrowTableToRows(countArrow).rows;
    const rawCount = countRows[0]?.["total_rows"];
    const rowCount = typeof rawCount === "number" ? rawCount : Number(rawCount ?? 0);

    const descArrow = await conn.query(`DESCRIBE "${safeIdent}"`);
    const descRows = arrowTableToRows(descArrow).rows;

    const summaryMap = new Map<string, ResultRow>();
    try {
      const sumArrow = await conn.query(`SUMMARIZE "${safeIdent}"`);
      for (const row of arrowTableToRows(sumArrow).rows) {
        const colName = row["column_name"];
        if (typeof colName === "string") {
          summaryMap.set(colName, row);
        }
      }
    } catch {
      // Fallback to DESCRIBE metadata if SUMMARIZE is unsupported on edge types
    }

    const columns: ColumnProfile[] = descRows.map((row) => {
      const name = String(row["column_name"] ?? "col");
      const duckdbType = String(row["column_type"] ?? "VARCHAR");
      const nullable = String(row["null"] ?? "YES").toUpperCase() !== "NO";
      const summary = summaryMap.get(name);

      const profile: ColumnProfile = {
        name,
        duckdbType,
        nullable,
      };

      if (summary) {
        const approxUnique = summary["approx_unique"];
        if (typeof approxUnique === "number" && Number.isFinite(approxUnique)) {
          profile.distinctCount = Math.max(0, Math.round(approxUnique));
        }

        const nullPctRaw = summary["null_percentage"];
        if (typeof nullPctRaw === "number" && Number.isFinite(nullPctRaw)) {
          profile.nullPercentage = Math.min(100, Math.max(0, nullPctRaw));
        } else if (typeof nullPctRaw === "string") {
          const parsedPct = Number.parseFloat(nullPctRaw.replace("%", ""));
          if (Number.isFinite(parsedPct)) {
            profile.nullPercentage = Math.min(100, Math.max(0, parsedPct));
          }
        }

        // Strict Privacy Invariant: NEVER extract min/max for VARCHAR/text columns
        if (isNumericOrDateDuckDbType(duckdbType)) {
          const rawMin = summary["min"];
          const rawMax = summary["max"];
          if (typeof rawMin === "number" || typeof rawMin === "string") {
            profile.minNumericOrDate = rawMin;
          }
          if (typeof rawMax === "number" || typeof rawMax === "string") {
            profile.maxNumericOrDate = rawMax;
          }
        }
      }

      return profile;
    });

    const sanitized = sanitizeSchemaProfile({
      tables: [{ tableName: safeIdent, rowCount, columns }],
    });
    const firstTable = sanitized.tables[0];
    if (!firstTable) {
      throw new Error(`Unable to build profile for table '${safeIdent}'.`);
    }
    return firstTable;
  }

  getLoadedDatasets(): LoadedDatasetInfo[] {
    return Array.from(this.loadedTables.values());
  }

  async getDatasetSchemaProfile(
    primaryTable?: string
  ): Promise<DatasetSchemaProfile> {
    const all = Array.from(this.loadedTables.values()).map((d) => d.profile);
    const ordered = primaryTable
      ? [
          ...all.filter((t) => t.tableName === primaryTable),
          ...all.filter((t) => t.tableName !== primaryTable),
        ]
      : all;
    return sanitizeSchemaProfile({ tables: ordered });
  }

  async executeVerifiedSql(rawSql: string): Promise<QueryExecutionResult> {
    const verdict = validateReadOnlySql(rawSql);
    if (!verdict.allowed || !verdict.sanitizedSql) {
      throw new Error(
        `SQL AST Guardrail blocked execution [${verdict.blockReason ?? "BLOCKED"}]: ${verdict.detail}`
      );
    }

    const { conn } = await this.ensureReady();
    const start = performance.now();
    const arrowResult = await conn.query(verdict.sanitizedSql);
    const executionMs = Math.round((performance.now() - start) * 100) / 100;

    const { columns, rows } = arrowTableToRows(arrowResult);
    let totalRowCount = rows.length;

    if (verdict.limitApplied && rows.length >= 1000) {
      try {
        const cleanBase = rawSql.replace(/[\s;]+$/, "");
        const countArrow = await conn.query(
          `SELECT COUNT(*)::BIGINT AS _cnt FROM (${cleanBase}) AS _quarry_cnt`
        );
        const cntVal = arrowTableToRows(countArrow).rows[0]?.["_cnt"];
        if (typeof cntVal === "number") {
          totalRowCount = cntVal;
        }
      } catch {
        totalRowCount = rows.length;
      }
    }

    return {
      columns,
      rows,
      previewRowCount: rows.length,
      totalRowCount,
      executionMs,
      verdict,
    };
  }

  async dispose(): Promise<void> {
    if (this.conn) {
      await this.conn.close().catch(() => undefined);
      this.conn = null;
    }
    if (this.db) {
      await this.db.terminate().catch(() => undefined);
      this.db = null;
    }
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.initPromise = null;
    this.loadedTables.clear();
  }
}

export const duckDbEngine = new DuckDBEngine();
