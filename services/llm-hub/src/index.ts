import { serve } from "@hono/node-server";
import pg from "pg";
import { AccountService } from "./accounts.js";
import { heal, probe } from "./agents.js";
import { createApp } from "./app.js";
import { loadCatalog } from "./catalog.js";
import { loadConfig } from "./config.js";
import { KeyStore } from "./keystore.js";
import { Router } from "./router.js";
import { PgHubStore } from "./store.js";

const cfg = loadConfig();
const catalog = loadCatalog();
const pool = new pg.Pool({ connectionString: cfg.DATABASE_URL, max: 5 });
const store = new PgHubStore(pool);
const router = new Router(catalog, store);
const keyStores = cfg.KEY_STORE_KEY
  ? [cfg.KEY_STORE_KEY, ...(cfg.KEY_STORE_PREVIOUS_KEYS ?? "").split(",").map((k) => k.trim()).filter(Boolean)].map((k) => new KeyStore(k))
  : [];
const accounts = new AccountService(catalog, store, keyStores);
const loadAccounts = () => accounts.reload().then((r) => {
  if (r.undecryptable.length) console.error(JSON.stringify({ level: "warn", msg: "accounts not decryptable with current key store keys", count: r.undecryptable.length }));
});

await loadAccounts().catch((e) => console.error(JSON.stringify({ level: "warn", msg: "account load failed", err: String(e) })));
await router.hydrate().catch((e) => console.error(JSON.stringify({ level: "warn", msg: "initial hydrate failed", err: String(e) })));
const refresh: NodeJS.Timeout = setInterval(() => {
  loadAccounts()
    .then(() => router.hydrate())
    .catch((e) => console.error(JSON.stringify({ level: "warn", msg: "hydrate failed", err: String(e) })));
}, cfg.STATE_REFRESH_MS);

const app = createApp({ router, store, agentSecret: cfg.AGENT_SECRET, cacheTtlSec: cfg.CACHE_TTL_SECONDS, retentionDays: cfg.TELEMETRY_RETENTION_DAYS, accounts: keyStores.length ? accounts : undefined });
const server = serve({ fetch: app.fetch, port: cfg.PORT, hostname: cfg.HOST });
// Nothing env-derived is logged (cfg also holds DATABASE_URL / AGENT_SECRET). Provider state: GET /internal/state or `pnpm providers`.
server.once("listening", () => console.log(JSON.stringify({ level: "info", msg: "llm-hub listening" })));

// SRE agents on timers. Alerts only when the set of unhealthy aliases changes (no alert storms).
let lastUnhealthy = "";
const timers: NodeJS.Timeout[] = [refresh];
const safe = (name: string, f: () => Promise<unknown>) => () => {
  f().catch((e) => console.error(JSON.stringify({ level: "error", msg: `${name} failed`, err: String(e) })));
};
if (cfg.HEAL_INTERVAL_MIN > 0) {
  timers.push(setInterval(safe("heal", async () => {
    const r = await heal(router, store, cfg.TELEMETRY_RETENTION_DAYS);
    const now = r.unhealthy.map((u) => u.alias).sort().join(",");
    if (now !== lastUnhealthy) {
      lastUnhealthy = now;
      console.log(JSON.stringify({ level: now ? "warn" : "info", msg: "alias health changed", unhealthy: now || "none" }));
      if (cfg.NTFY_TOPIC_URL) {
        await fetch(cfg.NTFY_TOPIC_URL, {
          method: "POST",
          headers: { Title: "LLM hub", Priority: now ? "high" : "default", Tags: now ? "warning" : "white_check_mark" },
          body: now ? `No healthy route for: ${now}` : "All LLM hub aliases healthy again",
        }).catch(() => undefined);
      }
    }
  }), cfg.HEAL_INTERVAL_MIN * 60_000));
}
if (cfg.PROBE_INTERVAL_MIN > 0) timers.push(setInterval(safe("probe", () => probe(router, store)), cfg.PROBE_INTERVAL_MIN * 60_000));

async function shutdown() {
  for (const t of timers) clearInterval(t);
  server.close();
  await pool.end();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
