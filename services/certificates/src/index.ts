import { serve } from "@hono/node-server";
import { buildCertificates } from "./build.js";

const { app, cfg, key } = buildCertificates();
const server = serve({ fetch: app.fetch, port: cfg.PORT });
console.log(JSON.stringify({ level: "info", msg: "certificates listening", port: cfg.PORT, signing: key ? key.kid : "off" }));

function shutdown() {
  server.close();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
