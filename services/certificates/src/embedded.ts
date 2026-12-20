import { buildCertificates } from "./build.js";

/**
 * In-process certificates for hosts without a separate container (the free Vercel test deploy). Same app and
 * HMAC contract; apps/web calls app.fetch() instead of fetch(CERTIFICATES_URL). The caller passes the env so the
 * HMAC secret can be a per-process value when the deploy has none (both ends live in one process).
 */
let instance: ReturnType<typeof buildCertificates> | undefined;
export function embeddedCertificates(env: NodeJS.ProcessEnv): { fetch: (req: Request) => Response | Promise<Response> } {
  instance ??= buildCertificates(env);
  return instance.app;
}
