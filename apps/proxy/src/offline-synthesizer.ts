import {
  isNumericOrDateDuckDbType,
  type ChartSpec,
  type ColumnProfile,
  type SynthesizeRequest,
  type SynthesizeResponse,
  type TableProfile,
} from "@quarrylocal/sql-guard/schema";

const PROVIDER_ID = "offline-deterministic";

function editDistance(a: string, b: string): number {
  const la = a.length;
  const lb = b.length;
  const dp: number[][] = Array.from({ length: la + 1 }, () =>
    Array.from({ length: lb + 1 }, () => 0)
  );
  for (let i = 0; i <= la; i += 1) {
    const row = dp[i];
    if (row) row[0] = i;
  }
  for (let j = 0; j <= lb; j += 1) {
    const firstRow = dp[0];
    if (firstRow) firstRow[j] = j;
  }
  for (let i = 1; i <= la; i += 1) {
    for (let j = 1; j <= lb; j += 1) {
      const cost = a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1;
      const curRow = dp[i];
      const prevRow = dp[i - 1];
      if (!curRow || !prevRow) continue;
      const del = (prevRow[j] ?? 0) + 1;
      const ins = (curRow[j - 1] ?? 0) + 1;
      const sub = (prevRow[j - 1] ?? 0) + cost;
      curRow[j] = Math.min(del, ins, sub);
    }
  }
  return dp[la]?.[lb] ?? Math.max(la, lb);
}

function findClosestIdentifier(target: string, candidates: string[]): string | null {
  const lowerTarget = target.toLowerCase();
  let best: string | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (const cand of candidates) {
    const lowerCand = cand.toLowerCase();
    if (lowerCand === lowerTarget) return cand;
    if (lowerCand.startsWith(lowerTarget) || lowerCand.includes(lowerTarget)) {
      const prefixScore = Math.abs(lowerCand.length - lowerTarget.length) * 0.25;
      if (prefixScore < bestScore) {
        bestScore = prefixScore;
        best = cand;
      }
      continue;
    }
    const dist = editDistance(lowerTarget, lowerCand);
    if (dist < bestScore) {
      bestScore = dist;
      best = cand;
    }
  }
  return best;
}

function repairFromBinderError(req: SynthesizeRequest): SynthesizeResponse | null {
  const prev = req.previousAttempt;
  if (!prev) return null;

  const table = req.schema.tables[0];
  if (!table) return null;

  const allCols = req.schema.tables.flatMap((t) => t.columns.map((c) => c.name));
  const allTables = req.schema.tables.map((t) => t.tableName);
  let repairedSql = prev.failedSql;
  const fixes: string[] = [];

  // 1. Referenced column "X" not found
  const colErrMatch = prev.duckdbError.match(
    /Referenced column "([^"]+)" not found/i
  );
  if (colErrMatch?.[1]) {
    const badCol = colErrMatch[1];
    const candidateMatch = prev.duckdbError.match(
      /Candidate bindings:\s*"?([a-zA-Z_][a-zA-Z0-9_]*)"?/i
    );
    const replacement =
      candidateMatch?.[1] && allCols.includes(candidateMatch[1])
        ? candidateMatch[1]
        : findClosestIdentifier(badCol, allCols);

    if (replacement && replacement !== badCol) {
      const escaped = badCol.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      repairedSql = repairedSql.replace(
        new RegExp(`\\b${escaped}\\b`, "g"),
        replacement
      );
      fixes.push(`column "${badCol}" -> "${replacement}"`);
    }
  }

  // 2. Table with name X does not exist
  const tblErrMatch = prev.duckdbError.match(
    /Table with name ([a-zA-Z0-9_"]+) does not exist/i
  );
  if (tblErrMatch?.[1]) {
    const badTbl = tblErrMatch[1].replace(/"/g, "");
    const replacement = findClosestIdentifier(badTbl, allTables);
    if (replacement && replacement !== badTbl) {
      const escaped = badTbl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      repairedSql = repairedSql.replace(
        new RegExp(`\\b${escaped}\\b`, "g"),
        replacement
      );
      fixes.push(`table "${badTbl}" -> "${replacement}"`);
    }
  }

  // 3. Date cast / DATE_TRUNC mismatch on VARCHAR date column
  if (
    /No function matches the given name and argument types 'date_trunc/i.test(
      prev.duckdbError
    )
  ) {
    const dateCol = table.columns.find((c) =>
      /(date|time|month|day)/i.test(c.name)
    );
    if (dateCol) {
      const escaped = dateCol.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      repairedSql = repairedSql.replace(
        new RegExp(`DATE_TRUNC\\(([^,]+),\\s*${escaped}\\)`, "gi"),
        `DATE_TRUNC($1, CAST(${dateCol.name} AS DATE))`
      );
      fixes.push(`cast "${dateCol.name}" to DATE inside DATE_TRUNC`);
    }
  }

  if (fixes.length > 0 && repairedSql !== prev.failedSql) {
    return {
      sql: repairedSql,
      explanation: `Self-healed attempt ${prev.attemptNumber + 1}: replaced ${fixes.join(", ")}.`,
      chartSpec: { type: "table", yKeys: [] },
      providerUsed: PROVIDER_ID,
    };
  }

  return null;
}

function synthesizeClinicClaims(
  question: string,
  table: TableProfile
): SynthesizeResponse {
  const q = question.toLowerCase();
  const tbl = table.tableName;

  if (q.includes("month") || q.includes("trend") || q.includes("over time")) {
    return {
      sql: `SELECT DATE_TRUNC('month', CAST(service_date AS DATE)) AS service_month, COUNT(*) AS claim_count, ROUND(SUM(billed_amount), 2) AS total_billed, ROUND(SUM(paid_amount), 2) AS total_paid\nFROM ${tbl}\nGROUP BY 1\nORDER BY 1 ASC\nLIMIT 24`,
      explanation:
        "Aggregates monthly claim volume, total billed amount, and total paid amount.",
      chartSpec: {
        type: "line",
        xKey: "service_month",
        yKeys: ["total_billed", "total_paid"],
        title: "Monthly Billed vs Paid Claims",
      },
      providerUsed: PROVIDER_ID,
    };
  }

  if (q.includes("denied") || q.includes("denial")) {
    if (q.includes("payer")) {
      return {
        sql: `SELECT payer_type, COUNT(*) AS total_claims, SUM(CASE WHEN claim_status = 'Denied' THEN 1 ELSE 0 END) AS denied_claims, ROUND(100.0 * SUM(CASE WHEN claim_status = 'Denied' THEN 1 ELSE 0 END) / COUNT(*), 2) AS denial_rate_pct\nFROM ${tbl}\nGROUP BY payer_type\nORDER BY denial_rate_pct DESC`,
        explanation:
          "Computes total claims, denied count, and denial rate percentage by payer type.",
        chartSpec: {
          type: "bar",
          xKey: "payer_type",
          yKeys: ["denial_rate_pct"],
          title: "Denial Rate (%) by Payer Type",
        },
        providerUsed: PROVIDER_ID,
      };
    }
    return {
      sql: `SELECT department, COUNT(*) AS denied_claims, ROUND(SUM(billed_amount), 2) AS denied_billed_amount\nFROM ${tbl}\nWHERE claim_status = 'Denied'\nGROUP BY department\nORDER BY denied_claims DESC`,
      explanation:
        "Ranks departments by number of denied claims and associated billed amount.",
      chartSpec: {
        type: "bar",
        xKey: "department",
        yKeys: ["denied_claims"],
        title: "Denied Claims by Department",
      },
      providerUsed: PROVIDER_ID,
    };
  }

  if (q.includes("payer")) {
    return {
      sql: `SELECT payer_type, COUNT(*) AS claim_count, ROUND(SUM(billed_amount), 2) AS total_billed, ROUND(SUM(paid_amount), 2) AS total_paid\nFROM ${tbl}\nGROUP BY payer_type\nORDER BY total_billed DESC`,
      explanation:
        "Summarizes claim counts, total billed, and total paid amounts by payer type.",
      chartSpec: {
        type: "bar",
        xKey: "payer_type",
        yKeys: ["total_billed", "total_paid"],
        title: "Billed vs Paid by Payer Type",
      },
      providerUsed: PROVIDER_ID,
    };
  }

  if (q.includes("procedure") || q.includes("cpt")) {
    return {
      sql: `SELECT procedure_code, COUNT(*) AS claim_count, ROUND(AVG(billed_amount), 2) AS avg_billed, ROUND(SUM(paid_amount), 2) AS total_paid\nFROM ${tbl}\nGROUP BY procedure_code\nORDER BY total_paid DESC\nLIMIT 10`,
      explanation:
        "Top 10 procedure codes ranked by total paid amount with average billed value.",
      chartSpec: {
        type: "bar",
        xKey: "procedure_code",
        yKeys: ["total_paid"],
        title: "Top 10 Procedures by Paid Amount",
      },
      providerUsed: PROVIDER_ID,
    };
  }

  if (q.includes("status")) {
    return {
      sql: `SELECT claim_status, COUNT(*) AS claim_count, ROUND(SUM(billed_amount), 2) AS total_billed, ROUND(SUM(paid_amount), 2) AS total_paid\nFROM ${tbl}\nGROUP BY claim_status\nORDER BY claim_count DESC`,
      explanation: "Breaks down claim volume and financial totals by claim status.",
      chartSpec: {
        type: "bar",
        xKey: "claim_status",
        yKeys: ["claim_count"],
        title: "Claims by Status",
      },
      providerUsed: PROVIDER_ID,
    };
  }

  if (q.includes("top") && (q.includes("claim") || q.includes("highest") || q.includes("largest"))) {
    return {
      sql: `SELECT claim_id, department, procedure_code, payer_type, billed_amount, paid_amount, claim_status, service_date\nFROM ${tbl}\nORDER BY billed_amount DESC\nLIMIT 15`,
      explanation: "Lists the top 15 individual claims by billed amount.",
      chartSpec: {
        type: "table",
        yKeys: [],
        title: "Top 15 Claims by Billed Amount",
      },
      providerUsed: PROVIDER_ID,
    };
  }

  if (q.includes("average") || q.includes("avg")) {
    return {
      sql: `SELECT department, COUNT(*) AS claim_count, ROUND(AVG(billed_amount), 2) AS avg_billed, ROUND(AVG(paid_amount), 2) AS avg_paid\nFROM ${tbl}\nGROUP BY department\nORDER BY avg_billed DESC`,
      explanation:
        "Compares average billed and paid amounts per claim across departments.",
      chartSpec: {
        type: "bar",
        xKey: "department",
        yKeys: ["avg_billed", "avg_paid"],
        title: "Average Billed vs Paid by Department",
      },
      providerUsed: PROVIDER_ID,
    };
  }

  if (q.includes("collection") || q.includes("ratio") || q.includes("rate")) {
    return {
      sql: `SELECT department, ROUND(SUM(billed_amount), 2) AS total_billed, ROUND(SUM(paid_amount), 2) AS total_paid, ROUND(100.0 * SUM(paid_amount) / NULLIF(SUM(billed_amount), 0), 2) AS collection_rate_pct\nFROM ${tbl}\nGROUP BY department\nORDER BY collection_rate_pct DESC`,
      explanation: "Calculates paid-to-billed collection percentage by department.",
      chartSpec: {
        type: "bar",
        xKey: "department",
        yKeys: ["collection_rate_pct"],
        title: "Collection Rate (%) by Department",
      },
      providerUsed: PROVIDER_ID,
    };
  }

  return {
    sql: `SELECT department, COUNT(*) AS claim_count, ROUND(SUM(billed_amount), 2) AS total_billed, ROUND(SUM(paid_amount), 2) AS total_paid\nFROM ${tbl}\nGROUP BY department\nORDER BY total_billed DESC`,
    explanation:
      "Summarizes claim counts, total billed, and total paid amounts by department.",
    chartSpec: {
      type: "bar",
      xKey: "department",
      yKeys: ["total_billed", "total_paid"],
      title: "Billed vs Paid by Department",
    },
    providerUsed: PROVIDER_ID,
  };
}

function synthesizeRetailOrders(
  question: string,
  table: TableProfile
): SynthesizeResponse {
  const q = question.toLowerCase();
  const tbl = table.tableName;
  const netRevExpr = "SUM(units * unit_price * (1.0 - discount_pct / 100.0))";

  if (q.includes("month") || q.includes("trend") || q.includes("over time")) {
    return {
      sql: `SELECT DATE_TRUNC('month', CAST(order_date AS DATE)) AS order_month, COUNT(*) AS order_count, SUM(units) AS total_units, ROUND(${netRevExpr}, 2) AS net_revenue\nFROM ${tbl}\nGROUP BY 1\nORDER BY 1 ASC\nLIMIT 24`,
      explanation:
        "Computes monthly order count, units sold, and net revenue after discounts.",
      chartSpec: {
        type: "area",
        xKey: "order_month",
        yKeys: ["net_revenue"],
        title: "Monthly Net Revenue Trend",
      },
      providerUsed: PROVIDER_ID,
    };
  }

  if (q.includes("channel")) {
    return {
      sql: `SELECT channel, COUNT(*) AS order_count, SUM(units) AS total_units, ROUND(${netRevExpr}, 2) AS net_revenue\nFROM ${tbl}\nGROUP BY channel\nORDER BY net_revenue DESC`,
      explanation: "Compares order volume, units, and net revenue by sales channel.",
      chartSpec: {
        type: "bar",
        xKey: "channel",
        yKeys: ["net_revenue"],
        title: "Net Revenue by Sales Channel",
      },
      providerUsed: PROVIDER_ID,
    };
  }

  if (q.includes("region")) {
    return {
      sql: `SELECT region, COUNT(*) AS order_count, SUM(units) AS total_units, ROUND(${netRevExpr}, 2) AS net_revenue\nFROM ${tbl}\nGROUP BY region\nORDER BY net_revenue DESC`,
      explanation: "Breaks down orders, units, and net revenue by geographic region.",
      chartSpec: {
        type: "bar",
        xKey: "region",
        yKeys: ["net_revenue"],
        title: "Net Revenue by Region",
      },
      providerUsed: PROVIDER_ID,
    };
  }

  if (q.includes("discount")) {
    return {
      sql: `SELECT category, ROUND(AVG(discount_pct), 2) AS avg_discount_pct, ROUND(SUM(units * unit_price * discount_pct / 100.0), 2) AS total_discount_amount\nFROM ${tbl}\nGROUP BY category\nORDER BY avg_discount_pct DESC`,
      explanation:
        "Shows average discount percentage and total discount given per category.",
      chartSpec: {
        type: "bar",
        xKey: "category",
        yKeys: ["avg_discount_pct"],
        title: "Average Discount (%) by Category",
      },
      providerUsed: PROVIDER_ID,
    };
  }

  if (q.includes("top") && (q.includes("order") || q.includes("largest") || q.includes("highest"))) {
    return {
      sql: `SELECT order_id, region, category, channel, units, unit_price, discount_pct, ROUND(units * unit_price * (1.0 - discount_pct / 100.0), 2) AS net_revenue, order_date\nFROM ${tbl}\nORDER BY net_revenue DESC\nLIMIT 15`,
      explanation: "Lists the top 15 orders by net revenue.",
      chartSpec: {
        type: "table",
        yKeys: [],
        title: "Top 15 Orders by Net Revenue",
      },
      providerUsed: PROVIDER_ID,
    };
  }

  if (q.includes("average") || q.includes("aov") || q.includes("avg")) {
    return {
      sql: `SELECT category, COUNT(*) AS order_count, ROUND(AVG(units * unit_price * (1.0 - discount_pct / 100.0)), 2) AS avg_order_value\nFROM ${tbl}\nGROUP BY category\nORDER BY avg_order_value DESC`,
      explanation: "Computes average net order value across product categories.",
      chartSpec: {
        type: "bar",
        xKey: "category",
        yKeys: ["avg_order_value"],
        title: "Average Order Value by Category",
      },
      providerUsed: PROVIDER_ID,
    };
  }

  return {
    sql: `SELECT category, COUNT(*) AS order_count, SUM(units) AS total_units, ROUND(${netRevExpr}, 2) AS net_revenue\nFROM ${tbl}\nGROUP BY category\nORDER BY net_revenue DESC`,
    explanation:
      "Aggregates order counts, units sold, and net revenue by product category.",
    chartSpec: {
      type: "bar",
      xKey: "category",
      yKeys: ["net_revenue"],
      title: "Net Revenue by Category",
    },
    providerUsed: PROVIDER_ID,
  };
}

function synthesizeGeneric(
  question: string,
  table: TableProfile
): SynthesizeResponse {
  const q = question.toLowerCase();
  const tbl = table.tableName;

  const numericCols: ColumnProfile[] = table.columns.filter((c) =>
    isNumericOrDateDuckDbType(c.duckdbType) && !/date|time/i.test(c.duckdbType)
  );
  const dateCols: ColumnProfile[] = table.columns.filter(
    (c) => /date|time/i.test(c.duckdbType) || /(date|time|month|year)/i.test(c.name)
  );
  const dimCols: ColumnProfile[] = table.columns.filter(
    (c) =>
      !isNumericOrDateDuckDbType(c.duckdbType) &&
      !/(_id$|^id$)/i.test(c.name)
  );

  const metricCol = numericCols[0];
  const dimCol = dimCols[0] ?? table.columns[0];
  const dateCol = dateCols[0];

  if (
    dateCol &&
    metricCol &&
    (q.includes("trend") || q.includes("month") || q.includes("time"))
  ) {
    return {
      sql: `SELECT DATE_TRUNC('month', CAST(${dateCol.name} AS DATE)) AS period, COUNT(*) AS row_count, ROUND(SUM(${metricCol.name}), 2) AS total_${metricCol.name}\nFROM ${tbl}\nGROUP BY 1\nORDER BY 1 ASC\nLIMIT 24`,
      explanation: `Monthly trend of row count and ${metricCol.name} over ${dateCol.name}.`,
      chartSpec: {
        type: "line",
        xKey: "period",
        yKeys: [`total_${metricCol.name}`],
        title: `Monthly ${metricCol.name} Trend`,
      },
      providerUsed: PROVIDER_ID,
    };
  }

  if (dimCol && metricCol) {
    const aggFn = q.includes("average") || q.includes("avg") ? "AVG" : "SUM";
    const alias = `${aggFn.toLowerCase()}_${metricCol.name}`;
    return {
      sql: `SELECT ${dimCol.name}, COUNT(*) AS row_count, ROUND(${aggFn}(${metricCol.name}), 2) AS ${alias}\nFROM ${tbl}\nGROUP BY ${dimCol.name}\nORDER BY ${alias} DESC\nLIMIT 20`,
      explanation: `Groups ${tbl} by ${dimCol.name} and calculates ${aggFn}(${metricCol.name}).`,
      chartSpec: {
        type: "bar",
        xKey: dimCol.name,
        yKeys: [alias],
        title: `${aggFn}(${metricCol.name}) by ${dimCol.name}`,
      },
      providerUsed: PROVIDER_ID,
    };
  }

  const chart: ChartSpec = { type: "table", yKeys: [], title: `${tbl} Preview` };
  return {
    sql: `SELECT *\nFROM ${tbl}\nLIMIT 100`,
    explanation: `Previews up to 100 rows from ${tbl}.`,
    chartSpec: chart,
    providerUsed: PROVIDER_ID,
  };
}

/**
 * Deterministic zero-dependency Text-to-SQL synthesizer & repair engine used when
 * LLM_API_KEY is unset (local development, CI, and offline evaluation).
 */
export function offlineSynthesize(req: SynthesizeRequest): SynthesizeResponse {
  if (req.previousAttempt) {
    const repaired = repairFromBinderError(req);
    if (repaired) return repaired;
  }

  const table = req.schema.tables[0];
  if (!table) {
    return {
      sql: "SELECT 1 AS empty_schema",
      explanation: "No tables available in schema profile.",
      chartSpec: { type: "table", yKeys: [] },
      providerUsed: PROVIDER_ID,
    };
  }

  const colNames = new Set(table.columns.map((c) => c.name));
  if (
    table.tableName === "clinic_claims" ||
    (colNames.has("billed_amount") && colNames.has("claim_status"))
  ) {
    return synthesizeClinicClaims(req.question, table);
  }

  if (
    table.tableName === "retail_orders" ||
    (colNames.has("unit_price") && colNames.has("discount_pct"))
  ) {
    return synthesizeRetailOrders(req.question, table);
  }

  return synthesizeGeneric(req.question, table);
}
