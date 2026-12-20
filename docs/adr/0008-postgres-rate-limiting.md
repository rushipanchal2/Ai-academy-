# ADR 0008: Rate limiting in Postgres (GCRA), at the Data API and in web
- Status: accepted (Phase 7, 2026-12-20)
- Context: limits are needed on sign-in, checkout, webhooks, exams and API routes. Constraints: free tiers, no Redis,
  no Vercel-only KV, one operator, and a browser that can call PostgREST RPCs directly with the publishable key, so a
  limit only in `web` is bypassable.

## Decision
One GCRA limiter in Postgres (`ratelimit.take`, unlogged `ratelimit.buckets`, tunable `ratelimit.policies`), used by:
1. **PostgREST `db_pre_request` hook** (`ratelimit.pre_request`): every signed-in write (non-GET, read-write txn),
   keyed by JWT `sub`, bucket `rest:<path>` or `rest:*`. Returns 429 + `Retry-After` via `raise sqlstate 'PGRST'`.
2. **App layer** (`public.rate_limit`, `apps/web/src/lib/security/rate-limit.ts`): OTP request/verify (per IP and per
   address), OAuth start, checkout, Razorpay webhook, `/r/<code>`, `/api/*`, error/CSP report endpoints. Key =
   HMAC(`INTERNAL_HMAC_SECRET`, bucket, identity): no PII stored, and the anon-callable RPC can't target another bucket.
Client IP = right-most trusted `X-Forwarded-For` hop (`TRUSTED_PROXY_HOPS`), IPv6 per /64. Fails open.

## Alternatives considered (and why not)
- **Redis / Upstash / Vercel KV**: another stateful service or vendor lock-in; the free tier counts every request.
- **Edge only (Caddy plugin, Cloudflare)**: not on Vercel, can't key by user, and PostgREST is reachable directly.
- **Fixed-window counters**: bursts of 2× at window edges and a row per window; GCRA is one row and one timestamp.
- **Logged table**: WAL + replica churn on every request for state that's worthless after a crash.

## Consequences
- \+ Same limits whichever path a client takes; tuning is an `UPDATE` on `ratelimit.policies`, no deploy.
- \+ ~1 ms and one row lock per limited request; GC is inline and bounded.
- − The hook runs inside the request transaction: a write that **fails** rolls its counter back, so only successful
  writes are counted at the Data API layer. Brute-force-shaped endpoints (OTP) are limited in the app layer, which
  commits independently.
- − Anonymous Data API traffic isn't limited by the hook (it all arrives from web's IP); volumetric abuse is the
  edge's job. Supabase Auth's own limits still apply to sign-in.
- Revisit if write volume makes the row lock a hotspot (then: per-instance token bucket in front, Postgres as backstop).
