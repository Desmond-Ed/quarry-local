import NodeSqlParser from "node-sql-parser/build/postgresql";
import {
  DEFAULT_PREVIEW_LIMIT,
  type SqlAstVerdict,
  type SqlBlockReason,
} from "./types.js";

const { Parser } = NodeSqlParser;

const FORBIDDEN_KEYWORDS = new Set([
  "PRAGMA",
  "COPY",
  "ATTACH",
  "DETACH",
  "INSTALL",
  "LOAD",
  "CALL",
  "EXPORT",
  "IMPORT",
  "CREATE",
  "DROP",
  "ALTER",
  "INSERT",
  "UPDATE",
  "DELETE",
  "TRUNCATE",
  "MERGE",
  "GRANT",
  "REVOKE",
  "VACUUM",
  "CHECKPOINT",
  "EXECUTE",
  "PREPARE",
  "DEALLOCATE",
  "SET",
  "RESET",
  "BEGIN",
  "COMMIT",
  "ROLLBACK",
  "SAVEPOINT",
  "EXPLAIN",
  "DESCRIBE",
  "SHOW",
  "SUMMARIZE",
  "PIVOT",
  "UNPIVOT",
]);

const FORBIDDEN_IO_FUNCTIONS = new Set([
  "read_csv",
  "read_csv_auto",
  "read_parquet",
  "read_json",
  "read_json_auto",
  "read_ndjson",
  "read_ndjson_auto",
  "read_ndjson_objects",
  "read_text",
  "read_blob",
  "sniff_csv",
  "glob",
  "http_get",
  "http_post",
  "http_put",
  "http_delete",
  "sqlite_scan",
  "sqlite_attach",
  "postgres_scan",
  "postgres_attach",
  "mysql_scan",
  "iceberg_scan",
  "delta_scan",
  "duckdb_secrets",
  "duckdb_settings",
  "duckdb_extensions",
  "duckdb_databases",
  "duckdb_logs",
  "duckdb_tables",
  "duckdb_columns",
  "current_setting",
  "set_config",
  "getenv",
  "pg_read_file",
  "pg_ls_dir",
  "parquet_metadata",
  "parquet_schema",
  "parquet_file_metadata",
  "parquet_kv_metadata",
  "query",
  "query_table",
]);

const FORBIDDEN_IO_PREFIX_RE =
  /^(read_|http_|https_|s3_|gcs_|azure_|sqlite_|postgres_|mysql_|duckdb_|iceberg_|delta_)/i;

const EXTERNAL_PATH_RE =
  /(https?:\/\/|s3:\/\/|gs:\/\/|gcs:\/\/|az:\/\/|abfs:\/\/|abfss:\/\/|file:\/\/|ftp:\/\/|\.(parquet|csv|tsv|json|ndjson|jsonl|db|duckdb|sqlite)(\?.*)?$|^[a-zA-Z]:\\|^\/(etc|tmp|var|usr|home|root|proc)\/)/i;

const MUTATING_AST_TYPES = new Set([
  "insert",
  "update",
  "delete",
  "create",
  "drop",
  "alter",
  "replace",
  "truncate",
  "call",
  "set",
  "use",
  "show",
  "pragma",
]);

type TokenKind = "word" | "quoted_ident" | "string" | "number" | "symbol";

interface SqlToken {
  kind: TokenKind;
  value: string;
}

interface ScanResult {
  ok: true;
  tokens: SqlToken[];
  strippedSql: string;
}

interface ScanError {
  ok: false;
  reason: SqlBlockReason;
  detail: string;
}

function block(reason: SqlBlockReason, detail: string): SqlAstVerdict {
  return {
    allowed: false,
    blockReason: reason,
    detail,
    limitApplied: false,
  };
}

function isWordStart(ch: string): boolean {
  return (ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") || ch === "_";
}

function isWordChar(ch: string): boolean {
  return isWordStart(ch) || (ch >= "0" && ch <= "9");
}

function isDigit(ch: string): boolean {
  return ch >= "0" && ch <= "9";
}

/**
 * Character-level SQL lexer that strips line/nested-block comments, checks for
 * unclosed quotes/comments, rejects dollar-quoted strings, and produces tokens.
 */
function scanSql(input: string): ScanResult | ScanError {
  const tokens: SqlToken[] = [];
  const out: string[] = [];
  let i = 0;
  const len = input.length;

  while (i < len) {
    const ch = input.charAt(i);
    const next = i + 1 < len ? input.charAt(i + 1) : "";

    // Whitespace
    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
      out.push(ch);
      i += 1;
      continue;
    }

    // Line comment --
    if (ch === "-" && next === "-") {
      i += 2;
      while (i < len && input.charAt(i) !== "\n") {
        i += 1;
      }
      out.push(" ");
      continue;
    }

    // Block comment /* ... */ (supports nesting)
    if (ch === "/" && next === "*") {
      let depth = 1;
      i += 2;
      while (i < len && depth > 0) {
        const cur = input.charAt(i);
        const nxt = i + 1 < len ? input.charAt(i + 1) : "";
        if (cur === "/" && nxt === "*") {
          depth += 1;
          i += 2;
        } else if (cur === "*" && nxt === "/") {
          depth -= 1;
          i += 2;
        } else {
          i += 1;
        }
      }
      if (depth > 0) {
        return {
          ok: false,
          reason: "PARSE_ERROR",
          detail: "Unclosed block comment detected in SQL input.",
        };
      }
      out.push(" ");
      continue;
    }

    // Single-quoted string '...'
    if (ch === "'") {
      const start = i;
      i += 1;
      let val = "";
      let closed = false;
      while (i < len) {
        const cur = input.charAt(i);
        if (cur === "'") {
          if (i + 1 < len && input.charAt(i + 1) === "'") {
            val += "'";
            i += 2;
          } else {
            i += 1;
            closed = true;
            break;
          }
        } else {
          val += cur;
          i += 1;
        }
      }
      if (!closed) {
        return {
          ok: false,
          reason: "PARSE_ERROR",
          detail: "Unclosed single-quoted string literal in SQL.",
        };
      }
      out.push(input.slice(start, i));
      tokens.push({ kind: "string", value: val });
      continue;
    }

    // Double-quoted identifier "..."
    if (ch === '"') {
      const start = i;
      i += 1;
      let val = "";
      let closed = false;
      while (i < len) {
        const cur = input.charAt(i);
        if (cur === '"') {
          if (i + 1 < len && input.charAt(i + 1) === '"') {
            val += '"';
            i += 2;
          } else {
            i += 1;
            closed = true;
            break;
          }
        } else {
          val += cur;
          i += 1;
        }
      }
      if (!closed) {
        return {
          ok: false,
          reason: "PARSE_ERROR",
          detail: "Unclosed double-quoted identifier in SQL.",
        };
      }
      out.push(input.slice(start, i));
      tokens.push({ kind: "quoted_ident", value: val });
      continue;
    }

    // Dollar-quoted string check ($tag$...) — disallow to prevent quote evasion
    if (ch === "$") {
      return {
        ok: false,
        reason: "PARSE_ERROR",
        detail: "Dollar-quoted SQL strings are not permitted.",
      };
    }

    // Word / identifier
    if (isWordStart(ch)) {
      const start = i;
      i += 1;
      while (i < len && isWordChar(input.charAt(i))) {
        i += 1;
      }
      const word = input.slice(start, i);
      out.push(word);
      tokens.push({ kind: "word", value: word });
      continue;
    }

    // Number
    if (isDigit(ch)) {
      const start = i;
      i += 1;
      while (i < len && (isDigit(input.charAt(i)) || input.charAt(i) === ".")) {
        i += 1;
      }
      const num = input.slice(start, i);
      out.push(num);
      tokens.push({ kind: "number", value: num });
      continue;
    }

    // Single character symbol
    out.push(ch);
    tokens.push({ kind: "symbol", value: ch });
    i += 1;
  }

  return {
    ok: true,
    tokens,
    strippedSql: out.join("").trim(),
  };
}

function isForbiddenFunctionName(rawName: string): boolean {
  const lower = rawName.trim().toLowerCase();
  return FORBIDDEN_IO_FUNCTIONS.has(lower) || FORBIDDEN_IO_PREFIX_RE.test(lower);
}

function checkTokenLayer(tokens: SqlToken[]): SqlAstVerdict | null {
  if (tokens.length === 0) {
    return block("PARSE_ERROR", "SQL query is empty.");
  }

  // 1. Multi-statement check: semicolon followed by any non-semicolon token
  let seenSemicolon = false;
  for (const tok of tokens) {
    if (tok.kind === "symbol" && tok.value === ";") {
      seenSemicolon = true;
    } else if (seenSemicolon) {
      return block(
        "MULTI_STATEMENT",
        "Multiple SQL statements separated by ';' are blocked."
      );
    }
  }

  // 2. Forbidden keywords, external I/O functions, and string/file FROM targets
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (!tok) continue;

    if (tok.kind === "word") {
      const upper = tok.value.toUpperCase();
      if (FORBIDDEN_KEYWORDS.has(upper)) {
        return block(
          "FORBIDDEN_KEYWORD_OR_PRAGMA",
          `Blocked forbidden SQL keyword '${upper}'.`
        );
      }

      // Check FROM/JOIN followed by a string literal or external path
      if (upper === "FROM" || upper === "JOIN") {
        const nextTok = tokens[i + 1];
        if (nextTok && nextTok.kind === "string") {
          return block(
            "UNQUOTED_FILE_PATH_SOURCE",
            `Blocked file/URL source '${nextTok.value}' in ${upper} clause.`
          );
        }
      }
    }

    // Comma-separated FROM source with string literal (e.g. FROM tbl, 'https://...')
    if (tok.kind === "symbol" && tok.value === ",") {
      const nextTok = tokens[i + 1];
      if (
        nextTok &&
        nextTok.kind === "string" &&
        EXTERNAL_PATH_RE.test(nextTok.value)
      ) {
        return block(
          "UNQUOTED_FILE_PATH_SOURCE",
          `Blocked external file/URL literal '${nextTok.value}'.`
        );
      }
    }

    // Function call detection: (word | quoted_ident) followed by '('
    if (tok.kind === "word" || tok.kind === "quoted_ident") {
      const nextTok = tokens[i + 1];
      if (nextTok && nextTok.kind === "symbol" && nextTok.value === "(") {
        if (isForbiddenFunctionName(tok.value)) {
          return block(
            "FORBIDDEN_EXTERNAL_IO_FUNCTION",
            `Blocked external I/O or system function '${tok.value}()'.`
          );
        }
      }
    }
  }

  return null;
}

function stripTrailingSemicolons(sql: string): string {
  return sql.replace(/[\s;]+$/, "").trim();
}

function extractFunctionName(nameNode: unknown): string | null {
  if (typeof nameNode === "string") {
    return nameNode;
  }
  if (nameNode && typeof nameNode === "object") {
    const rec = nameNode as Record<string, unknown>;
    if (Array.isArray(rec["name"])) {
      const parts = rec["name"]
        .map((part) => {
          if (part && typeof part === "object") {
            const val = (part as Record<string, unknown>)["value"];
            return typeof val === "string" ? val : "";
          }
          return "";
        })
        .filter(Boolean);
      const last = parts[parts.length - 1];
      return last ?? null;
    }
    if (typeof rec["value"] === "string") {
      return rec["value"];
    }
  }
  return null;
}

function inspectAstNode(node: unknown): SqlAstVerdict | null {
  if (!node || typeof node !== "object") {
    return null;
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      const verdict = inspectAstNode(item);
      if (verdict) return verdict;
    }
    return null;
  }

  const obj = node as Record<string, unknown>;
  const nodeType = typeof obj["type"] === "string" ? obj["type"].toLowerCase() : null;

  if (nodeType && MUTATING_AST_TYPES.has(nodeType)) {
    return block(
      "NON_SELECT_STATEMENT",
      `Blocked non-SELECT AST statement node of type '${nodeType}'.`
    );
  }

  if (nodeType === "select" && obj["into"] != null) {
    const intoObj = obj["into"] as Record<string, unknown>;
    if (intoObj["position"] != null || intoObj["expr"] != null) {
      return block(
        "NON_SELECT_STATEMENT",
        "SELECT ... INTO statements are not permitted."
      );
    }
  }

  if (nodeType === "function" || nodeType === "aggr_func") {
    const fnName = extractFunctionName(obj["name"]);
    if (fnName && isForbiddenFunctionName(fnName)) {
      return block(
        "FORBIDDEN_EXTERNAL_IO_FUNCTION",
        `Blocked external I/O or system function '${fnName}()' in AST.`
      );
    }
  }

  // Check FROM table references for sneaky file paths / URLs
  if (typeof obj["table"] === "string" && EXTERNAL_PATH_RE.test(obj["table"])) {
    return block(
      "UNQUOTED_FILE_PATH_SOURCE",
      `Blocked file/URL table reference '${obj["table"]}'.`
    );
  }

  for (const val of Object.values(obj)) {
    if (val && typeof val === "object") {
      const verdict = inspectAstNode(val);
      if (verdict) return verdict;
    }
  }

  return null;
}

function extractNumericLimit(limitNode: unknown): number | null | "non-numeric" {
  if (!limitNode || typeof limitNode !== "object") {
    return null;
  }
  const rec = limitNode as Record<string, unknown>;
  const values = rec["value"];
  if (!Array.isArray(values) || values.length === 0) {
    return null;
  }
  const first = values[0] as Record<string, unknown> | undefined;
  if (!first) return null;
  if (first["type"] === "number" && typeof first["value"] === "number") {
    return first["value"];
  }
  return "non-numeric";
}

/**
 * Dual-layer read-only SQL AST guardrail:
 *  Layer 1: Deterministic lexer/comment-stripper + keyword/function/source blocklist
 *  Layer 2: node-sql-parser (PostgreSQL dialect) AST verification + safe LIMIT enforcement
 */
export function validateReadOnlySql(
  rawSql: string,
  options?: { maxLimit?: number }
): SqlAstVerdict {
  const maxLimit = options?.maxLimit ?? DEFAULT_PREVIEW_LIMIT;

  if (typeof rawSql !== "string" || rawSql.trim().length === 0) {
    return block("PARSE_ERROR", "SQL query cannot be empty.");
  }

  const scan = scanSql(rawSql);
  if (!scan.ok) {
    return block(scan.reason, scan.detail);
  }

  const tokenVerdict = checkTokenLayer(scan.tokens);
  if (tokenVerdict) {
    return tokenVerdict;
  }

  const cleanSql = stripTrailingSemicolons(scan.strippedSql);
  if (cleanSql.length === 0) {
    return block("PARSE_ERROR", "SQL query contains no executable tokens.");
  }

  const parser = new Parser();
  let ast: unknown;
  try {
    ast = parser.astify(cleanSql, { database: "PostgreSQL" });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to parse SQL";
    return block("PARSE_ERROR", `SQL AST parse error: ${message}`);
  }

  const stmts = Array.isArray(ast) ? ast : [ast];
  if (stmts.length !== 1) {
    return block(
      "MULTI_STATEMENT",
      `Expected exactly 1 SQL statement, found ${stmts.length}.`
    );
  }

  const root = stmts[0] as Record<string, unknown> | undefined;
  if (!root || root["type"] !== "select") {
    const foundType = root && typeof root["type"] === "string" ? root["type"] : "unknown";
    return block(
      "NON_SELECT_STATEMENT",
      `Only single-statement read-only SELECT queries are allowed (got '${foundType}').`
    );
  }

  const astVerdict = inspectAstNode(root);
  if (astVerdict) {
    return astVerdict;
  }

  // Enforce safe preview LIMIT
  const hasCompoundSetOp = root["_next"] != null;
  if (hasCompoundSetOp) {
    return {
      allowed: true,
      sanitizedSql: `SELECT * FROM (\n${cleanSql}\n) AS _quarry_preview\nLIMIT ${maxLimit}`,
      detail: `Verified read-only compound SELECT; bounded to LIMIT ${maxLimit}.`,
      limitApplied: true,
    };
  }

  const parsedLimit = extractNumericLimit(root["limit"]);
  if (parsedLimit === null) {
    return {
      allowed: true,
      sanitizedSql: `${cleanSql}\nLIMIT ${maxLimit}`,
      detail: `Verified read-only SELECT; appended preview LIMIT ${maxLimit}.`,
      limitApplied: true,
    };
  }

  if (parsedLimit === "non-numeric" || parsedLimit > maxLimit) {
    return {
      allowed: true,
      sanitizedSql: `SELECT * FROM (\n${cleanSql}\n) AS _quarry_bounded\nLIMIT ${maxLimit}`,
      detail: `Verified read-only SELECT; capped excessive LIMIT to ${maxLimit}.`,
      limitApplied: true,
    };
  }

  return {
    allowed: true,
    sanitizedSql: cleanSql,
    detail: `Verified read-only SELECT with LIMIT ${parsedLimit}.`,
    limitApplied: false,
  };
}
