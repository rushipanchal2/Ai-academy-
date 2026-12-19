import "server-only";
import { SIGNATURE_HEADER, signRequest } from "@academy/shared/service-auth";

/**
 * BFF -> billing service. Same HMAC-signed contract in both topologies:
 *  - BILLING_URL set (self-hosted compose): HTTP to the internal billing container.
 *  - BILLING_URL unset (free Vercel test deploy): the billing app runs in-process (`@academy/billing/embedded`).
 * Callers pass the DAL-verified user id; billing never trusts the browser.
 */
export class BillingError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}

type Fetcher = (req: Request) => Response | Promise<Response>;
let embedded: Fetcher | undefined;

async function transport(): Promise<{ base: string; fetch: Fetcher }> {
  const url = process.env.BILLING_URL;
  if (url) return { base: url.replace(/\/$/, ""), fetch: (r) => fetch(r) };
  if (!embedded) {
    const mod = await import("@academy/billing/embedded");
    const app = mod.embeddedBilling();
    embedded = (r) => app.fetch(r);
  }
  return { base: "http://billing.internal", fetch: embedded };
}

export function billingConfigured(): boolean {
  return Boolean(process.env.INTERNAL_HMAC_SECRET && (process.env.BILLING_URL || process.env.RAZORPAY_KEY_ID));
}

/** Raw call; returns the Response (used for PDFs and the webhook pass-through). */
export async function billingRequest(path: string, body: unknown): Promise<Response> {
  const secret = process.env.INTERNAL_HMAC_SECRET;
  if (!secret) throw new BillingError(503, "billing_unconfigured", "Payments are not configured yet");
  const raw = JSON.stringify(body);
  const t = await transport();
  return t.fetch(new Request(`${t.base}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", [SIGNATURE_HEADER]: signRequest(secret, "POST", path, raw) },
    body: raw,
    signal: AbortSignal.timeout(20_000),
  }));
}

export async function billing<T>(path: string, body: unknown): Promise<T> {
  const res = await billingRequest(path, body);
  const json = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
  if (!res.ok) {
    throw new BillingError(res.status, json.error ?? "billing_error",
      res.status >= 500 ? "Payments are temporarily unavailable. Please try again." : json.message ?? "Request failed");
  }
  return json as T;
}

/** Forward a Razorpay webhook untouched (raw body + signature headers); billing verifies the HMAC. */
export async function forwardWebhook(raw: string, headers: Headers): Promise<Response> {
  const t = await transport();
  const fwd = new Headers({ "content-type": "application/json" });
  for (const h of ["x-razorpay-signature", "x-razorpay-event-id"]) {
    const v = headers.get(h);
    if (v) fwd.set(h, v);
  }
  return t.fetch(new Request(`${t.base}/webhooks/razorpay`, { method: "POST", headers: fwd, body: raw, signal: AbortSignal.timeout(20_000) }));
}
