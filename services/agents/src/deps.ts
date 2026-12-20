import pg from "pg";
import { ntfyAlerter } from "./alerts.js";
import type { Config } from "./config.js";
import { HttpHub } from "./hub.js";
import type { Deps } from "./runner.js";
import { PgStore } from "./store.js";

export function buildDeps(cfg: Config) {
  const pool = new pg.Pool({ connectionString: cfg.DATABASE_URL, max: cfg.DB_POOL_MAX, application_name: "academy-agents-store" });
  const store = new PgStore(pool);
  const deps: Deps = {
    store,
    hub: new HttpHub({ url: cfg.LLM_HUB_URL, apiKey: cfg.LLM_HUB_API_KEY, agentSecret: cfg.LLM_HUB_AGENT_SECRET }),
    alert: ntfyAlerter(cfg.NTFY_TOPIC_URL),
    fetchImpl: fetch,
    cfg: { userAgent: cfg.FETCH_USER_AGENT, tz: cfg.TZ_SCHEDULE, siteUrl: cfg.SITE_URL },
  };
  return { pool, store, deps };
}
