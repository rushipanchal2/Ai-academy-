import "server-only";
import { createHmac } from "node:crypto";
import { headers as nextHeaders } from "next/headers";
import { publicEnv } from "@/lib/env";
import { clientIp } from "@/lib/security/client-ip";
import { logEvent } from "@/lib/observability/report";

/**
 * App-layer rate limits, enforced by Postgres (public.rate_limit -> ratelimit.take, GCRA). Limits and windows live in
 * ratelimit.policies so they can be tuned without a deploy. Signed-in Data API writes are limited separately by the
 * PostgREST pre-request hook (see the phase 7 migration); this covers what Postgres never sees.
 *
 * The identity (IP, email, user id) never leaves this process: the key is HMAC(secret, bucket | identity), so the
 * anon-callable RPC can't be used to exhaust someone else's bucket and the table holds no PII.
 * Fails open (logs) if Postgres is slow or down: Supabase Auth and the hook still apply.
 */
export type AppBucket =
  | "otp_request_ip" | "otp_request_email" | "otp_verify_ip" | "otp_verify_email" | "oauth_ip"
  | "checkout_user" | "webhook_ip" | "referral_click_ip" | "api_ip" | "cert_ip" | "client_error_ip" | "csp_report_ip";

export type LimitResult = { ok: true } | { ok: false; retryAfter: number };

let warned = false;
function secret(): string | null {
  const base = process.env.RATE_LIMIT_SECRET || process.env.INTERNAL_HMAC_SECRET;
  if (!base || base.length < 32) {
    if (!warned) {
      warned = true;
      logEvent("warn", "rate limits disabled: set INTERNAL_HMAC_SECRET (>= 32 chars) or RATE_LIMIT_SECRET");
    }
    return null;
  }
  return base;
}

export function limiterKey(secretValue: string, bucket: AppBucket, identity: string): string {
  // Domain-separated from the service-to-service HMAC use of the same secret.
  return createHmac("sha256", secretValue).update(`ratelimit:v1\0${bucket}\0${identity.toLowerCase()}`).digest("hex");
}

export async function rateLimit(bucket: AppBucket, identity: string): Promise<LimitResult> {
  const s = secret();
  if (!s) return { ok: true };
  const key = publicEnv.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  try {
    const res = await fetch(`${publicEnv.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/rpc/rate_limit`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        apikey: key,
        ...(key.startsWith("eyJ") ? { authorization: `Bearer ${key}` } : {}),
      },
      body: JSON.stringify({ _bucket: `app:${bucket}`, _key: limiterKey(s, bucket, identity) }),
      signal: AbortSignal.timeout(1500),
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`rate_limit rpc ${res.status}`);
    const r = (await res.json()) as { allowed: boolean; retry_after_s: number };
    return r.allowed ? { ok: true } : { ok: false, retryAfter: Math.max(1, r.retry_after_s | 0) };
  } catch (err) {
    logEvent("warn", "rate limiter failed open", { bucket, err: String(err) });
    return { ok: true };
  }
}

/** Every limit must pass; the longest wait wins. All buckets are charged so a flood can't skip the second check. */
export async function rateLimitAll(checks: [AppBucket, string][]): Promise<LimitResult> {
  const results = await Promise.all(checks.map(([b, id]) => rateLimit(b, id)));
  const denied = results.filter((r): r is { ok: false; retryAfter: number } => !r.ok);
  return denied.length ? { ok: false, retryAfter: Math.max(...denied.map((d) => d.retryAfter)) } : { ok: true };
}

/** Client IP inside server actions / server components. */
export async function requestIp(): Promise<string> {
  return clientIp(await nextHeaders());
}

/** Route-handler guard: returns a 429 Response to send, or null to continue. */
export async function limitRoute(request: Request, bucket: AppBucket): Promise<Response | null> {
  const r = await rateLimit(bucket, clientIp(request.headers));
  if (r.ok) return null;
  return Response.json(
    { error: "rate_limited", retry_after_s: r.retryAfter },
    { status: 429, headers: { "retry-after": String(r.retryAfter), "cache-control": "no-store" } },
  );
}

export function tooManyMessage(retryAfter: number): string {
  return retryAfter > 90 ? `Too many attempts. Try again in ${Math.ceil(retryAfter / 60)} minutes.`
    : `Too many attempts. Try again in ${retryAfter} seconds.`;
}
