import type {
  ColumnProfile,
  DatasetSchemaProfile,
  TableProfile,
} from "./types.js";

const NUMERIC_BASE_TYPES = new Set([
  "TINYINT",
  "SMALLINT",
  "INT",
  "INTEGER",
  "BIGINT",
  "HUGEINT",
  "UTINYINT",
  "USMALLINT",
  "UINTEGER",
  "UBIGINT",
  "FLOAT",
  "FLOAT4",
  "FLOAT8",
  "DOUBLE",
  "REAL",
  "DECIMAL",
  "NUMERIC",
  "INT1",
  "INT2",
  "INT4",
  "INT8",
]);

const DATE_BASE_TYPES = new Set([
  "DATE",
  "TIMESTAMP",
  "TIMESTAMPTZ",
  "TIMESTAMP_S",
  "TIMESTAMP_MS",
  "TIMESTAMP_NS",
  "TIMESTAMP WITH TIME ZONE",
  "TIME",
]);

const NUMERIC_STRING_RE = /^-?\d+(\.\d+)?$/;
const ISO_DATE_STRING_RE =
  /^\d{4}-\d{2}-\d{2}([ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/;

/**
 * Returns true only for numeric or date/timestamp DuckDB column types.
 * Used to guarantee string/VARCHAR cell values are never treated as min/max bounds.
 */
export function isNumericOrDateDuckDbType(duckdbType: string): boolean {
  const normalized = duckdbType
    .trim()
    .toUpperCase()
    .replace(/\([^)]*\)/g, "")
    .replace(/\s+/g, " ");
  return NUMERIC_BASE_TYPES.has(normalized) || DATE_BASE_TYPES.has(normalized);
}

function sanitizeBound(
  value: number | string | undefined,
  duckdbType: string
): number | string | undefined {
  if (value === undefined || !isNumericOrDateDuckDbType(duckdbType)) {
    return undefined;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : undefined;
  }
  const trimmed = value.trim();
  if (NUMERIC_STRING_RE.test(trimmed) || ISO_DATE_STRING_RE.test(trimmed)) {
    return trimmed;
  }
  return undefined;
}

/**
 * Strips any accidental raw string cell bounds from a DatasetSchemaProfile so
 * zero raw row values can ever leave the browser.
 */
export function sanitizeSchemaProfile(
  schema: DatasetSchemaProfile
): DatasetSchemaProfile {
  const tables: TableProfile[] = schema.tables.map((table) => {
    const columns: ColumnProfile[] = table.columns.map((col) => {
      const minBound = sanitizeBound(col.minNumericOrDate, col.duckdbType);
      const maxBound = sanitizeBound(col.maxNumericOrDate, col.duckdbType);

      const sanitizedCol: ColumnProfile = {
        name: col.name,
        duckdbType: col.duckdbType,
        nullable: col.nullable,
      };
      if (col.distinctCount !== undefined) {
        sanitizedCol.distinctCount = col.distinctCount;
      }
      if (col.nullPercentage !== undefined) {
        sanitizedCol.nullPercentage = Math.min(
          100,
          Math.max(0, Number(col.nullPercentage.toFixed(2)))
        );
      }
      if (minBound !== undefined) {
        sanitizedCol.minNumericOrDate = minBound;
      }
      if (maxBound !== undefined) {
        sanitizedCol.maxNumericOrDate = maxBound;
      }
      return sanitizedCol;
    });

    return {
      tableName: table.tableName,
      rowCount: table.rowCount,
      columns,
    };
  });

  return { tables };
}

/**
 * Formats a sanitized DatasetSchemaProfile into a compact, deterministic DDL-like
 * text block suitable for LLM prompts with zero raw row leakage.
 */
export function serializeSchemaForPrompt(schema: DatasetSchemaProfile): string {
  const safeSchema = sanitizeSchemaProfile(schema);
  return safeSchema.tables
    .map((table) => {
      const cols = table.columns
        .map((col) => {
          const meta: string[] = [`nullable=${col.nullable ? "true" : "false"}`];
          if (col.distinctCount !== undefined) {
            meta.push(`distinct=${col.distinctCount}`);
          }
          if (col.nullPercentage !== undefined) {
            meta.push(`null=${col.nullPercentage.toFixed(1)}%`);
          }
          if (col.minNumericOrDate !== undefined) {
            meta.push(`min=${String(col.minNumericOrDate)}`);
          }
          if (col.maxNumericOrDate !== undefined) {
            meta.push(`max=${String(col.maxNumericOrDate)}`);
          }
          return `  - ${col.name} ${col.duckdbType} (${meta.join(", ")})`;
        })
        .join("\n");
      return `TABLE ${table.tableName} (row_count=${table.rowCount}):\n${cols}`;
    })
    .join("\n\n");
}
