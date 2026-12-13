export interface ProxyEnv {
  // Secrets (wrangler secret put) — leave blank in local/CI to use deterministic offline mock
  LLM_API_KEY?: string;
  NEON_DATABASE_URL?: string;

  // Vars (wrangler.toml [vars])
  ENVIRONMENT: "development" | "production";
  ALLOWED_ORIGINS: string;
  LLM_BASE_URL: string;
  LLM_MODEL: string;
}
