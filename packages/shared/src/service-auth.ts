import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Service-to-service request signing (internal network calls).
 * Header: x-academy-signature: t=<unix seconds>,v1=<hex hmac_sha256(secret, `${t}.${method}.${path}.${body}`)>
 * Replay window bounds reuse; idempotency keys on the receiving side make retries safe.
 */
export const SIGNATURE_HEADER = "x-academy-signature";
const MAX_SKEW_SECONDS = 300;

const mac = (secret: string, t: number, method: string, path: string, body: string) =>
  createHmac("sha256", secret).update(`${t}.${method.toUpperCase()}.${path}.${body}`).digest("hex");

export function signRequest(secret: string, method: string, path: string, body: string, now = Date.now()): string {
  const t = Math.floor(now / 1000);
  return `t=${t},v1=${mac(secret, t, method, path, body)}`;
}

export function verifyRequest(
  secret: string,
  header: string | null | undefined,
  method: string,
  path: string,
  body: string,
  now = Date.now(),
): boolean {
  if (!header || secret.length < 32) return false;
  const parts = Object.fromEntries(header.split(",").map((kv) => kv.split("=", 2) as [string, string]));
  const t = Number(parts.t);
  const sig = parts.v1;
  if (!Number.isInteger(t) || !sig || !/^[0-9a-f]{64}$/.test(sig)) return false;
  if (Math.abs(Math.floor(now / 1000) - t) > MAX_SKEW_SECONDS) return false;
  const expected = Buffer.from(mac(secret, t, method, path, body), "hex");
  return timingSafeEqual(expected, Buffer.from(sig, "hex"));
}
