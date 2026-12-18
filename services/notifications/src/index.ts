import { serve } from "@hono/node-server";
import pg from "pg";
import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { PgOutboxRepo, processBatch } from "./outbox.js";
import { ConsoleEmail, ResendEmail } from "./providers/email.js";
import { WhatsAppStub } from "./providers/whatsapp.js";

const cfg = loadConfig();
const pool = new pg.Pool({ connectionString: cfg.DATABASE_URL, max: 5 });
const repo = new PgOutboxRepo(pool);
const providers = {
  email: cfg.RESEND_API_KEY ? new ResendEmail(cfg.RESEND_API_KEY, cfg.EMAIL_FROM) : new ConsoleEmail(),
  whatsapp: new WhatsAppStub(),
};

const app = createApp({
  repo,
  hmacSecret: cfg.INTERNAL_HMAC_SECRET,
  ready: () => pool.query("select 1").then(() => true, () => false),
});
const server = serve({ fetch: app.fetch, port: cfg.PORT });
console.log(JSON.stringify({ level: "info", msg: "notifications listening", port: cfg.PORT }));

// Worker loop: one in-flight batch at a time per replica; SKIP LOCKED makes replicas safe.
let stopping = false;
async function loop() {
  while (!stopping) {
    try {
      const { sent, failed } = await processBatch(repo, providers, {
        batch: cfg.WORKER_BATCH, maxAttempts: cfg.MAX_ATTEMPTS, siteUrl: cfg.SITE_URL,
      });
      if (sent || failed) console.log(JSON.stringify({ level: "info", msg: "batch", sent, failed }));
      if (sent + failed > 0) continue; // drain without sleeping
    } catch (err) {
      console.error(JSON.stringify({ level: "error", msg: "worker", err: String(err) }));
    }
    await new Promise((r) => setTimeout(r, cfg.WORKER_INTERVAL_MS));
  }
}
const worker = loop();

async function shutdown() {
  stopping = true;
  server.close();
  await worker;
  await pool.end();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
