import pg from "pg";
import { createApp } from "./app.js";
import { loadConfig, sellerFrom, type Config } from "./config.js";
import { RazorpayClient } from "./razorpay.js";
import { PgBillingRepo } from "./repo.js";

/** Wires the app from env. Used by the standalone server and by apps/web in embedded mode. */
export function buildBilling(env: NodeJS.ProcessEnv = process.env, poolMax = 5) {
  const cfg: Config = loadConfig(env);
  const pool = new pg.Pool({ connectionString: cfg.BILLING_DATABASE_URL, max: poolMax, idleTimeoutMillis: 10_000 });
  const app = createApp({
    repo: new PgBillingRepo(pool),
    razorpay: new RazorpayClient(cfg.RAZORPAY_KEY_ID, cfg.RAZORPAY_KEY_SECRET, cfg.RAZORPAY_API_BASE),
    hmacSecret: cfg.INTERNAL_HMAC_SECRET,
    keySecret: cfg.RAZORPAY_KEY_SECRET,
    webhookSecret: cfg.RAZORPAY_WEBHOOK_SECRET,
    seller: sellerFrom(cfg),
    brand: cfg.BRAND_NAME,
    ready: () => pool.query("select 1").then(() => true, () => false),
  });
  return { app, pool, cfg };
}
