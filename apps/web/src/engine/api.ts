import {
  SynthesizeResponseSchema,
  isNumericOrDateDuckDbType,
  sanitizeSchemaProfile,
  type SynthesizeRequest,
  type SynthesizeResponse,
} from "@quarrylocal/sql-guard";

export interface OutboundAuditRecord {
  endpoint: string;
  payloadJson: string;
  payloadBytes: number;
  usedFallback: boolean;
  providerUsed: string;
  timestamp: string;
}

export interface SynthesizeWithAuditResult {
  response: SynthesizeResponse;
  audit: OutboundAuditRecord;
}

function localBrowserFallbackSynthesize(req: SynthesizeRequest): SynthesizeResponse {
  const table = req.schema.tables[0];
  if (!table) {
    return {
      sql: "SELECT 1 AS status",
      explanation: "No tables loaded.",
      chartSpec: { type: "table", yKeys: [] },
      providerUsed: "local-browser-fallback",
    };
  }

  const q = req.question.toLowerCase();
  const tbl = table.tableName;

  // Repair misspelled column names from DuckDB binder error
  if (req.previousAttempt) {
    const match = req.previousAttempt.duckdbError.match(
      /Referenced column "([^"]+)" not found/i
    );
    const candidateMatch = req.previousAttempt.duckdbError.match(
      /Candidate bindings:\s*"?([a-zA-Z_][a-zA-Z0-9_]*)"?/i
    );
    const badCol = match?.[1];
    const normalizedBad = (badCol ?? "").toLowerCase().replace(/_typo$/, "");
    const goodCol =
      candidateMatch?.[1] ??
      table.columns.find((c) => c.name.toLowerCase() === normalizedBad)?.name ??
      table.columns.find((c) =>
        c.name.toLowerCase().startsWith(normalizedBad)
      )?.name ??
      table.columns.find((c) =>
        c.name.toLowerCase().includes(normalizedBad)
      )?.name ??
      table.columns[1]?.name ??
      table.columns[0]?.name;
    if (badCol && goodCol) {
      const escaped = badCol.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      return {
        sql: req.previousAttempt.failedSql.replace(new RegExp(`\\b${escaped}\\b`, "g"), goodCol),
        explanation: `Local fallback repaired column "${badCol}" -> "${goodCol}".`,
        chartSpec: { type: "bar", xKey: goodCol, yKeys: ["row_count"], title: `Row Count by ${goodCol}` },
        providerUsed: "local-browser-fallback",
      };
    }
  }

  if (tbl === "clinic_claims") {
    if (q.includes("month") || q.includes("trend")) {
      return {
        sql: `SELECT DATE_TRUNC('month', CAST(service_date AS DATE)) AS service_month, COUNT(*) AS claim_count, ROUND(SUM(billed_amount), 2) AS total_billed, ROUND(SUM(paid_amount), 2) AS total_paid FROM clinic_claims GROUP BY 1 ORDER BY 1`,
        explanation: "Monthly claim volume and billed vs paid totals.",
        chartSpec: {
          type: "line",
          xKey: "service_month",
          yKeys: ["total_billed", "total_paid"],
          title: "Monthly Billed vs Paid",
        },
        providerUsed: "local-browser-fallback",
      };
    }
    if (q.includes("denied")) {
      return {
        sql: `SELECT department, COUNT(*) AS denied_claims, ROUND(SUM(billed_amount), 2) AS denied_billed FROM clinic_claims WHERE claim_status = 'Denied' GROUP BY department ORDER BY denied_claims DESC`,
        explanation: "Denied claims grouped by department.",
        chartSpec: {
          type: "bar",
          xKey: "department",
          yKeys: ["denied_claims"],
          title: "Denied Claims by Department",
        },
        providerUsed: "local-browser-fallback",
      };
    }
    if (q.includes("payer")) {
      return {
        sql: `SELECT payer_type, COUNT(*) AS claim_count, ROUND(SUM(billed_amount), 2) AS total_billed, ROUND(SUM(paid_amount), 2) AS total_paid FROM clinic_claims GROUP BY payer_type ORDER BY total_billed DESC`,
        explanation: "Billed vs paid totals by payer type.",
        chartSpec: {
          type: "bar",
          xKey: "payer_type",
          yKeys: ["total_billed", "total_paid"],
          title: "Billed vs Paid by Payer",
        },
        providerUsed: "local-browser-fallback",
      };
    }
    return {
      sql: `SELECT department, COUNT(*) AS claim_count, ROUND(SUM(billed_amount), 2) AS total_billed, ROUND(SUM(paid_amount), 2) AS total_paid FROM clinic_claims GROUP BY department ORDER BY total_billed DESC`,
      explanation: "Total billed and paid amounts by department.",
      chartSpec: {
        type: "bar",
        xKey: "department",
        yKeys: ["total_billed", "total_paid"],
        title: "Billed vs Paid by Department",
      },
      providerUsed: "local-browser-fallback",
    };
  }

  if (tbl === "retail_orders") {
    if (q.includes("month") || q.includes("trend")) {
      return {
        sql: `SELECT DATE_TRUNC('month', CAST(order_date AS DATE)) AS order_month, COUNT(*) AS orders, ROUND(SUM(units * unit_price * (1.0 - discount_pct / 100.0)), 2) AS net_revenue FROM retail_orders GROUP BY 1 ORDER BY 1`,
        explanation: "Monthly net revenue trend after discounts.",
        chartSpec: {
          type: "area",
          xKey: "order_month",
          yKeys: ["net_revenue"],
          title: "Monthly Net Revenue",
        },
        providerUsed: "local-browser-fallback",
      };
    }
    if (q.includes("region")) {
      return {
        sql: `SELECT region, COUNT(*) AS order_count, SUM(units) AS total_units, ROUND(SUM(units * unit_price * (1.0 - discount_pct / 100.0)), 2) AS net_revenue FROM retail_orders GROUP BY region ORDER BY net_revenue DESC`,
        explanation: "Net revenue and units sold by region.",
        chartSpec: {
          type: "bar",
          xKey: "region",
          yKeys: ["net_revenue"],
          title: "Net Revenue by Region",
        },
        providerUsed: "local-browser-fallback",
      };
    }
    return {
      sql: `SELECT category, COUNT(*) AS order_count, SUM(units) AS total_units, ROUND(SUM(units * unit_price * (1.0 - discount_pct / 100.0)), 2) AS net_revenue FROM retail_orders GROUP BY category ORDER BY net_revenue DESC`,
      explanation: "Net revenue and units sold by category.",
      chartSpec: {
        type: "bar",
        xKey: "category",
        yKeys: ["net_revenue"],
        title: "Net Revenue by Category",
      },
      providerUsed: "local-browser-fallback",
    };
  }

  const metric = table.columns.find(
    (c) => isNumericOrDateDuckDbType(c.duckdbType) && !/date|time/i.test(c.duckdbType)
  );
  const dim = table.columns.find(
    (c) => !isNumericOrDateDuckDbType(c.duckdbType) && !/_id$|^id$/i.test(c.name)
  );

  if (metric && dim) {
    return {
      sql: `SELECT ${dim.name}, COUNT(*) AS row_count, ROUND(SUM(${metric.name}), 2) AS total_${metric.name} FROM ${tbl} GROUP BY ${dim.name} ORDER BY total_${metric.name} DESC LIMIT 20`,
      explanation: `Summarizes ${metric.name} by ${dim.name}.`,
      chartSpec: {
        type: "bar",
        xKey: dim.name,
        yKeys: [`total_${metric.name}`],
        title: `${metric.name} by ${dim.name}`,
      },
      providerUsed: "local-browser-fallback",
    };
  }

  return {
    sql: `SELECT * FROM ${tbl} LIMIT 100`,
    explanation: `Preview of ${tbl}.`,
    chartSpec: { type: "table", yKeys: [], title: `${tbl} Preview` },
    providerUsed: "local-browser-fallback",
  };
}

export async function synthesizeWithAudit(
  req: SynthesizeRequest
): Promise<SynthesizeWithAuditResult> {
  // Enforce zero-row schema sanitization before building outbound JSON
  const safeReq: SynthesizeRequest = {
    ...req,
    schema: sanitizeSchemaProfile(req.schema),
  };

  const baseUrl = (import.meta.env.VITE_PROXY_URL ?? "").replace(/\/+$/, "");
  const path = safeReq.previousAttempt ? "/api/v1/repair" : "/api/v1/synthesize";
  const endpoint = `${baseUrl}${path}`;
  const payloadJson = JSON.stringify(safeReq, null, 2);
  const payloadBytes = new TextEncoder().encode(payloadJson).byteLength;

  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: payloadJson,
    });

    if (!res.ok) {
      throw new Error(`Proxy responded with HTTP ${res.status}`);
    }

    const parsed = SynthesizeResponseSchema.parse(await res.json());
    return {
      response: parsed,
      audit: {
        endpoint,
        payloadJson,
        payloadBytes,
        usedFallback: false,
        providerUsed: parsed.providerUsed,
        timestamp: new Date().toISOString(),
      },
    };
  } catch {
    const fallback = localBrowserFallbackSynthesize(safeReq);
    return {
      response: fallback,
      audit: {
        endpoint: `${endpoint} (offline fallback)`,
        payloadJson,
        payloadBytes,
        usedFallback: true,
        providerUsed: fallback.providerUsed,
        timestamp: new Date().toISOString(),
      },
    };
  }
}
