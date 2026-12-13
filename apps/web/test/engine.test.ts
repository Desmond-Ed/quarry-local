import { Type } from "apache-arrow";
import { describe, expect, it } from "vitest";
import { normalizeCellValue, sanitizeTableName } from "../src/engine/duckdb.js";

describe("@quarrylocal/web engine helpers", () => {
  it("sanitizes filenames into valid DuckDB SQL identifiers", () => {
    expect(sanitizeTableName("clinic_claims.csv")).toBe("clinic_claims");
    expect(sanitizeTableName("2025-Q1 Sales Report!.parquet")).toBe(
      "tbl_2025_q1_sales_report"
    );
    expect(sanitizeTableName("my.orders.json")).toBe("my_orders");
  });

  it("normalizes BigInt, Date, Timestamp, and Decimal Arrow cell values safely", () => {
    expect(normalizeCellValue(42n)).toBe(42);
    expect(normalizeCellValue(BigInt("9007199254740999"))).toBe(
      "9007199254740999"
    );
    expect(normalizeCellValue(new Date("2025-05-12T00:00:00Z"))).toBe(
      "2025-05-12"
    );
    expect(
      normalizeCellValue(Date.UTC(2025, 0, 15), Type.Date)
    ).toBe("2025-01-15");
    expect(
      normalizeCellValue(BigInt(Date.UTC(2025, 2, 1)), Type.Timestamp)
    ).toBe("2025-03-01");
    expect(
      normalizeCellValue(new Uint32Array([12345, 0, 0, 0]), Type.Decimal, 2)
    ).toBe(123.45);
    expect(normalizeCellValue(null)).toBeNull();
    expect(normalizeCellValue(Number.NaN)).toBeNull();
  });
});
