import { forwardWebhook } from "@/lib/billing/client";
import { limitRoute } from "@/lib/security/rate-limit";

/**
 * Razorpay webhook endpoint (public). Body is read as raw text and forwarded byte-for-byte: the billing service
 * verifies X-Razorpay-Signature over the raw body, dedupes on X-Razorpay-Event-Id and fulfils idempotently.
 * No cookies, no session: this route is excluded from the auth proxy. Rate limited per source IP with a high
 * ceiling: a 429 is safe because Razorpay retries non-2xx deliveries.
 */
export async function POST(request: Request) {
  const limited = await limitRoute(request, "webhook_ip");
  if (limited) return limited;
  const raw = await request.text();
  if (raw.length > 256 * 1024) return Response.json({ error: "payload_too_large" }, { status: 413 });
  if (!request.headers.get("x-razorpay-signature")) return Response.json({ error: "invalid_signature" }, { status: 400 });
  try {
    const res = await forwardWebhook(raw, request.headers);
    return new Response(await res.text(), { status: res.status, headers: { "content-type": "application/json" } });
  } catch (err) {
    console.error(JSON.stringify({ level: "error", msg: "webhook forward failed", err: String(err) }));
    return Response.json({ error: "unavailable" }, { status: 503 }); // Razorpay retries non-2xx
  }
}
