import { buildBilling } from "./build.js";

/**
 * In-process billing for hosts without a separate billing container (the free Vercel test deploy).
 * Same app, same HMAC-signed contract: apps/web just calls app.fetch() instead of fetch(BILLING_URL).
 * One pooled connection per serverless instance (use the Supavisor transaction pooler, port 6543).
 */
let instance: ReturnType<typeof buildBilling> | undefined;
export function embeddedBilling(): { fetch: (req: Request) => Response | Promise<Response> } {
  instance ??= buildBilling(process.env, 1);
  return instance.app;
}
