import { serve } from "@hono/node-server";
import { buildBilling } from "./build.js";

const { app, pool, cfg } = buildBilling();
const server = serve({ fetch: app.fetch, port: cfg.PORT });
console.log(JSON.stringify({ level: "info", msg: "billing listening", port: cfg.PORT, razorpayMode: cfg.RAZORPAY_KEY_ID.startsWith("rzp_live_") ? "live" : "test" }));

async function shutdown() {
  server.close();
  await pool.end();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
