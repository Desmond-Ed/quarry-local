import { describe, expect, it } from "vitest";
import {
  DatasetSchemaProfileSchema,
  SynthesizeRequestSchema,
  isNumericOrDateDuckDbType,
  sanitizeSchemaProfile,
  serializeSchemaForPrompt,
} from "../src/index.js";

describe("schema-serializer & Zod privacy contracts", () => {
  it("recognizes only numeric and date/time DuckDB types as bound-eligible", () => {
    expect(isNumericOrDateDuckDbType("DOUBLE")).toBe(true);
    expect(isNumericOrDateDuckDbType("BIGINT")).toBe(true);
    expect(isNumericOrDateDuckDbType("DECIMAL(10,2)")).toBe(true);
    expect(isNumericOrDateDuckDbType("DATE")).toBe(true);
    expect(isNumericOrDateDuckDbType("TIMESTAMP WITH TIME ZONE")).toBe(true);
    expect(isNumericOrDateDuckDbType("VARCHAR")).toBe(false);
    expect(isNumericOrDateDuckDbType("TEXT")).toBe(false);
    expect(isNumericOrDateDuckDbType("BOOLEAN")).toBe(false);
  });

  it("strips accidental string cell values from min/max bounds", () => {
    const dirtySchema = {
      tables: [
        {
          tableName: "clinic_claims",
          rowCount: 250,
          columns: [
            {
              name: "claim_id",
              duckdbType: "VARCHAR",
              nullable: false,
              distinctCount: 250,
              nullPercentage: 0,
              minNumericOrDate: "SENSITIVE_PATIENT_STR",
              maxNumericOrDate: "ANOTHER_RAW_CELL",
            },
            {
              name: "billed_amount",
              duckdbType: "DOUBLE",
              nullable: false,
              distinctCount: 190,
              nullPercentage: 0,
              minNumericOrDate: 45.5,
              maxNumericOrDate: 4200.0,
            },
            {
              name: "service_date",
              duckdbType: "DATE",
              nullable: false,
              distinctCount: 180,
              nullPercentage: 0,
              minNumericOrDate: "2025-01-02",
              maxNumericOrDate: "not-a-date-leak",
            },
          ],
        },
      ],
    };

    const sanitized = sanitizeSchemaProfile(dirtySchema);
    const serialized = serializeSchemaForPrompt(dirtySchema);

    expect(sanitized.tables[0]?.columns[0]?.minNumericOrDate).toBeUndefined();
    expect(sanitized.tables[0]?.columns[0]?.maxNumericOrDate).toBeUndefined();
    expect(sanitized.tables[0]?.columns[1]?.minNumericOrDate).toBe(45.5);
    expect(sanitized.tables[0]?.columns[2]?.minNumericOrDate).toBe("2025-01-02");
    expect(sanitized.tables[0]?.columns[2]?.maxNumericOrDate).toBeUndefined();

    expect(serialized).not.toContain("SENSITIVE_PATIENT_STR");
    expect(serialized).not.toContain("ANOTHER_RAW_CELL");
    expect(serialized).not.toContain("not-a-date-leak");
    expect(serialized).toContain("TABLE clinic_claims (row_count=250):");
    expect(serialized).toContain("billed_amount DOUBLE");
  });

  it("rejects unexpected raw row fields via strict Zod schemas", () => {
    const invalid = SynthesizeRequestSchema.safeParse({
      question: "Total billed amount?",
      schema: {
        tables: [
          {
            tableName: "clinic_claims",
            rowCount: 10,
            columns: [{ name: "billed_amount", duckdbType: "DOUBLE", nullable: false }],
          },
        ],
      },
      rows: [{ billed_amount: 100 }],
    });
    expect(invalid.success).toBe(false);

    const invalidCol = DatasetSchemaProfileSchema.safeParse({
      tables: [
        {
          tableName: "clinic_claims",
          rowCount: 10,
          columns: [
            {
              name: "billed_amount",
              duckdbType: "DOUBLE",
              nullable: false,
              sampleValues: [100, 200],
            },
          ],
        },
      ],
    });
    expect(invalidCol.success).toBe(false);
  });
});
