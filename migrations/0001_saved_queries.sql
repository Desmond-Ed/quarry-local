CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS saved_queries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  question TEXT NOT NULL,
  sql_text TEXT NOT NULL,
  chart_spec JSONB NOT NULL DEFAULT '{"type":"table","yKeys":[]}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS eval_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  suite_version TEXT NOT NULL,
  first_pass_accuracy DOUBLE PRECISION NOT NULL,
  self_heal_recovery_rate DOUBLE PRECISION NOT NULL,
  ast_block_precision DOUBLE PRECISION NOT NULL,
  avg_latency_ms DOUBLE PRECISION NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
