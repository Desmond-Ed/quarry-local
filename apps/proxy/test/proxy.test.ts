import { describe, expect, it } from "vitest";
import type { ProxyEnv } from "../src/env.js";
import { app } from "../src/index.js";

const MOCK_ENV: ProxyEnv = {
  ENVIRONMENT: "development",
  ALLOWED_ORIGINS:
    "https://quarry-local.sluicewall.workers.dev,https://quarry-local.pages.dev,http://localhost:5173,https://quarrylocal.pages.dev",
  LLM_BASE_URL: "https://api.groq.com/openai/v1",
  LLM_MODEL: "llama-3.1-8b-instant",
};

const VALID_SCHEMA = {
  tables: [
    {
      tableName: "clinic_claims",
      rowCount: 250,
      columns: [
        { name: "claim_id", duckdbType: "VARCHAR", nullable: false },
        { name: "department", duckdbType: "VARCHAR", nullable: false },
        {
          name: "billed_amount",
          duckdbType: "DOUBLE",
          nullable: false,
          minNumericOrDate: 85,
          maxNumericOrDate: 3880,
        },
        { name: "paid_amount", duckdbType: "DOUBLE", nullable: false },
        { name: "claim_status", duckdbType: "VARCHAR", nullable: false },
        { name: "service_date", duckdbType: "DATE", nullable: false },
      ],
    },
  ],
};

describe("@quarrylocal/proxy", () => {
  it("GET /api/v1/health returns schema-only status", async () => {
    const req = new Request("http://localhost/api/v1/health");
    const res = await app.fetch(req, MOCK_ENV);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string; mode: string };
    expect(body.status).toBe("ok");
    expect(body.mode).toBe("schema-only");
  });

  it("POST /api/v1/synthesize generates SQL from schema-only request offline", async () => {
    const req = new Request("http://localhost/api/v1/synthesize", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:5173",
      },
      body: JSON.stringify({
        question: "Show total billed and paid amounts by department",
        schema: VALID_SCHEMA,
      }),
    });

    const res = await app.fetch(req, MOCK_ENV);
    expect(res.status).toBe(200);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe(
      "http://localhost:5173"
    );
    const body = (await res.json()) as {
      sql: string;
      providerUsed: string;
      chartSpec: { type: string };
    };
    expect(body.sql).toContain("SELECT department");
    expect(body.providerUsed).toBe("offline-deterministic");
    expect(body.chartSpec.type).toBe("bar");
  });

  it("POST /api/v1/repair fixes misspelled column binder errors", async () => {
    const req = new Request("http://localhost/api/v1/repair", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        question: "Total billed by department",
        schema: VALID_SCHEMA,
        previousAttempt: {
          failedSql:
            "SELECT dept, SUM(billed_amount) AS total FROM clinic_claims GROUP BY dept",
          duckdbError:
            'Binder Error: Referenced column "dept" not found in FROM clause! Candidate bindings: "department"',
          attemptNumber: 1,
        },
      }),
    });

    const res = await app.fetch(req, MOCK_ENV);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { sql: string; explanation: string };
    expect(body.sql).toContain("department");
    expect(body.sql).not.toContain("dept");
  });

  it("rejects payloads containing raw row arrays", async () => {
    const req = new Request("http://localhost/api/v1/synthesize", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        question: "Total billed",
        schema: VALID_SCHEMA,
        rows: [{ claim_id: "CLM-10001", billed_amount: 120 }],
      }),
    });

    const res = await app.fetch(req, MOCK_ENV);
    expect(res.status).toBe(400);
  });

  it("rejects payloads exceeding 32KB with 413", async () => {
    const hugeQuestion = "x".repeat(33_000);
    const req = new Request("http://localhost/api/v1/synthesize", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        question: hugeQuestion,
        schema: VALID_SCHEMA,
      }),
    });

    const res = await app.fetch(req, MOCK_ENV);
    expect(res.status).toBe(413);
  });

  it("blocks disallowed CORS origins with 403", async () => {
    const req = new Request("http://localhost/api/v1/synthesize", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://evil-attacker.test",
      },
      body: JSON.stringify({
        question: "Total billed",
        schema: VALID_SCHEMA,
      }),
    });

    const res = await app.fetch(req, MOCK_ENV);
    expect(res.status).toBe(403);
  });

  it("allows production and preview Cloudflare origins", async () => {
    for (const origin of [
      "https://quarry-local.sluicewall.workers.dev",
      "https://quarry-local.pages.dev",
      "https://abc123.quarry-local.pages.dev",
    ]) {
      const req = new Request("http://localhost/api/v1/synthesize", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: origin,
        },
        body: JSON.stringify({
          question: "Total billed by department",
          schema: VALID_SCHEMA,
        }),
      });

      const res = await app.fetch(req, MOCK_ENV);
      expect(res.status).toBe(200);
      expect(res.headers.get("Access-Control-Allow-Origin")).toBe(origin);
    }
  });
});
