import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { loadConfig } from "./config.js";
import { buildDeps } from "./deps.js";
import { startWorker } from "./worker.js";

const cfg = loadConfig();
const { pool, store, deps } = buildDeps(cfg);

console.log(JSON.stringify({ level: "info", msg: "recovered", ...(await store.housekeeping(true)) }));
const boss = await startWorker(cfg, deps);

// Health only. No public API: the admin UI reads/writes the database under RLS, never this process.
const app = new Hono();
app.get("/health", (c) => c.json({ ok: true }));
app.get("/ready", async (c) => ((await store.ping()) ? c.json({ ok: true }) : c.json({ ok: false }, 503)));
const server = serve({ fetch: app.fetch, port: cfg.PORT, hostname: cfg.HOST });

let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  server.close();
  await boss.stop({ graceful: true, timeout: 60_000 }).catch(() => undefined);
  await pool.end();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
