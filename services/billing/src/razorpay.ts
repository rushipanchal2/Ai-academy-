import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Minimal Razorpay REST client (no SDK: two endpoints, fewer deps, easy to fake in tests).
 * Docs: https://razorpay.com/docs/api/orders/ , https://razorpay.com/docs/webhooks/validate-test/
 */
export type RzpOrder = { id: string; amount: number; currency: string; receipt: string | null; status: string };
export type RzpPayment = {
  id: string; order_id: string | null; amount: number; currency: string; status: string; method: string | null;
  error_code?: string | null; error_reason?: string | null; error_description?: string | null; [k: string]: unknown;
};

export interface Razorpay {
  keyId: string;
  createOrder(args: { amount: number; receipt: string; notes: Record<string, string> }): Promise<RzpOrder>;
  fetchPayment(id: string): Promise<RzpPayment>;
}

export class RazorpayError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export class RazorpayClient implements Razorpay {
  private auth: string;
  constructor(public keyId: string, keySecret: string, private base = "https://api.razorpay.com", private timeoutMs = 10_000) {
    this.auth = "Basic " + Buffer.from(`${keyId}:${keySecret}`).toString("base64");
  }

  private async call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${this.base}/v1${path}`, {
      method,
      headers: { authorization: this.auth, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    const json = (await res.json().catch(() => ({}))) as { error?: { description?: string } };
    if (!res.ok) throw new RazorpayError(res.status, json.error?.description ?? `razorpay ${res.status}`);
    return json as T;
  }

  createOrder(a: { amount: number; receipt: string; notes: Record<string, string> }) {
    return this.call<RzpOrder>("POST", "/orders", { amount: a.amount, currency: "INR", receipt: a.receipt.slice(0, 40), notes: a.notes });
  }
  fetchPayment(id: string) {
    return this.call<RzpPayment>("GET", `/payments/${encodeURIComponent(id)}`);
  }
}

const safeEqualHex = (a: string, b: string) => {
  if (!/^[0-9a-f]+$/i.test(b) || a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b.toLowerCase(), "hex"));
};
const hmac = (secret: string, msg: string) => createHmac("sha256", secret).update(msg).digest("hex");

/** Checkout handler signature: hmac_sha256(order_id + "|" + payment_id, key_secret). Use OUR stored order id. */
export const verifyCheckoutSignature = (keySecret: string, storedOrderId: string, paymentId: string, signature: string) =>
  safeEqualHex(hmac(keySecret, `${storedOrderId}|${paymentId}`), signature);

/** Webhook: X-Razorpay-Signature = hmac_sha256(raw body, webhook secret). Must be the raw, unparsed body. */
export const verifyWebhookSignature = (webhookSecret: string, rawBody: string, signature: string | null | undefined) =>
  !!signature && safeEqualHex(hmac(webhookSecret, rawBody), signature);
