import { createApp } from "./app.js";
import { loadConfig, loadSigningKey, type Config } from "./config.js";

/** Wires the app from env. Used by the standalone server and by apps/web in embedded mode. */
export function buildCertificates(env: NodeJS.ProcessEnv = process.env) {
  const cfg: Config = loadConfig(env);
  const key = loadSigningKey(cfg.CERT_SIGNING_KEY);
  const app = createApp({
    hmacSecret: cfg.INTERNAL_HMAC_SECRET,
    issuer: { name: cfg.ISSUER_NAME, email: cfg.ISSUER_EMAIL, siteUrl: cfg.SITE_URL },
    key,
  });
  return { app, cfg, key };
}
