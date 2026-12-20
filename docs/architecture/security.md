# Security model

## Trust boundaries
```mermaid
flowchart LR
  subgraph untrusted[Untrusted]
    b[Browser: publishable key, user JWT]
    rz[Razorpay webhooks]
  end
  subgraph public_edge[Public edge]
    web["web: proxy.ts, DAL, action()"]
    rest[Supabase PostgREST + Auth]
  end
  subgraph private[Private network, no published ports]
    svc[notifications · billing · llm-hub]
  end
  db[(Postgres: RLS + grants)]
  b --> web
  b --> rest
  rz -->|HMAC over raw body| web
  web -->|HMAC-signed| svc
  web -->|user JWT| rest --> db
  svc -->|service role, own schema| db
```

## Defence in depth for user requests
1. **`proxy.ts`** (Next 16's middleware): refreshes the session cookie, bounces anonymous users from protected
   prefixes. UX only; never trusted for authorization.
2. **DAL + `action()`**: every page, route handler and server action resolves identity with `getClaims()` (verified
   JWT), loads roles from the DB, rejects suspended users, and Zod-parses input. Route handlers under `app/api/` call
   the DAL directly and return 401/403 JSON.
3. **Postgres**: RLS on every table, column grants, `SECURITY DEFINER` RPCs that re-check the caller, serialise with
   advisory locks where invariants span rows (e.g. never zero admins), and audit in the same transaction.

A bug in layer 1 or 2 must not leak data: layer 3 is the boundary. The publishable key is public by design.

## Roles and capabilities
| Role | Can | Notes |
|---|---|---|
| `student` | own profile, enrol in free courses, learn, submit quizzes/assignments | default on sign-up |
| `instructor` | edit own courses (draft), see rosters of own courses, grade | `can_edit_course()` |
| `admin` | everything incl. roles, suspension, publishing, audit log | cannot self-demote / self-suspend; zero-admin blocked |
| `affiliate` | affiliate rate, vanity referral code | every signed-in user has `/referrals`; payouts need an admin who is not the payee |

Multi-role per user. Source of truth: `public.user_roles`; constants in `packages/shared/src/roles.ts`.

## Rate limiting (Phase 7, [ADR 0008](../adr/0008-postgres-rate-limiting.md))
One GCRA limiter in Postgres (`ratelimit.take`; policies in `ratelimit.policies`, tunable with an `UPDATE`).
- **Data API:** PostgREST `db_pre_request` = `ratelimit.pre_request()`: every signed-in write, keyed by JWT `sub`,
  bucket `rest:<path>` (exams, quiz, claims, withdrawals, referral binding…) or `rest:*` (600/min). 429 + `Retry-After`,
  code `RL429` (web maps it to a friendly message). Applies to direct PostgREST callers too.
- **web:** `rateLimit()` / `limitRoute()` / `action({ limit })` via `public.rate_limit`: OTP request (10/10 min per IP,
  5 per address), OTP verify (30 per IP, 10 per address), Google start, checkout (30/10 min per user), Razorpay webhook
  (600/min per IP; Razorpay retries 429), `/r/<code>`, `/api/*`, certificate renders, error/CSP reports.
  Keys are `HMAC(INTERNAL_HMAC_SECRET, bucket, identity)`: no IPs/emails stored, and the anon RPC accepts only 64-hex
  keys on `app:` buckets.
- Client IP = right-most trusted `X-Forwarded-For` hop (`TRUSTED_PROXY_HOPS`), IPv6 per /64; the left-most entry is
  attacker-controlled and never used (the referral click hash used it before Phase 7).
- Fails open on limiter errors (logged). Failed writes don't count at the hook (same transaction).

## HTTP security headers
Set by `next.config.ts` on every response (and HSTS/nosniff again by the edge Caddy):
`Content-Security-Policy` (below), HSTS 1 y, `X-Frame-Options: DENY` + `frame-ancestors 'none'`, `nosniff`,
`Referrer-Policy: strict-origin-when-cross-origin`, `COOP: same-origin-allow-popups` (Razorpay popups),
`Permissions-Policy` (no camera/mic/geo/topics; payment only for self + Razorpay), no `X-Powered-By`,
`X-Robots-Tag: noindex` on private areas.

**CSP trade-off.** Nonce-based CSP forces every page to render per request, which discards the static/PPR shells of
the catalog, course and news pages. We ship a static policy instead: `script-src 'self' 'unsafe-inline'
checkout.razorpay.com`, with `object-src 'none'`, `base-uri 'self'`, `form-action` self + Supabase + Google,
`frame-src` Razorpay + YouTube-nocookie, `connect-src` self + Supabase (https/wss) + Razorpay. Inline-script XSS is
therefore mitigated by React escaping and Markdown without raw HTML, not by CSP; exfiltration and framing are still
constrained. Violations post to `/api/csp-report` (logged). Revisit with Next's SRI/hash support once it covers
inline RSC payloads.

## Error tracking
`instrumentation.ts` `onRequestError` + client error boundaries → one JSON log line each, and, if `ERROR_DSN` is set,
a Sentry envelope to a self-hosted GlitchTip/Bugsink (no SDK, no build plugin). Path without query string, user id
only, no headers/cookies/bodies. Browser reports go through `/api/client-errors` (rate limited, Zod, size-capped).

## Service-to-service
- Services never publish ports; only the host's edge Caddy listens on 80/443. Public routes: `web`, and `llm-hub` at
  `HUB_DOMAIN` (bearer virtual keys / `AGENT_SECRET`). Monitoring UIs are published only with `MONITOR_PASSWORD` set.
- Servers: key-only SSH, no root login, CI uses a dedicated `deploy` key per environment with a pinned host key;
  service secrets that never need GitHub (`llm-hub.env`) live only on the server, mode 600.
- HMAC-SHA256 request signing with a per-environment `INTERNAL_HMAC_SECRET` (≥ 32 chars), 300 s replay window,
  constant-time compare; idempotency keys on the receiver make retries safe.
- Each service connects as its own LOGIN user inside a NOLOGIN role with grants on its schema only.
- When a service needs the end user, `web` forwards the Supabase JWT and the service verifies it via JWKS.

## External webhooks (Razorpay)
Verify HMAC over the **raw** body before parsing; dedupe on `x-razorpay-event-id`; never trust the client callback
alone (fetch the payment and compare order and amount); fulfil in one transaction with a row lock; ack permanent
mismatches with 200 + `rejected` so the provider stops retrying. Live keys are refused unless
`APP_ENV=production` and `ALLOW_LIVE_PAYMENTS=true`.

## LLM safety
"LLM advises, code decides": access, grading outcomes, certificates and money never depend on model output alone.
The hub drops providers that train on prompts for `tier-private` / sensitive requests (CI test), gates paid routes on
budget, and logs requests to `llm_hub.request_logs`. Generated content is validated against Zod contracts and passes a
human gate before publishing.

Agents ([ADR 0003](../adr/0003-agents-worker.md)): feed text is untrusted and wrapped in `<source>` tags,
but the real control is the database: `agents_service` cannot change a review status or write `ai_shorts`,
`lesson_content` or `quiz_questions`. Only `review_decide()` (admin, audited) and `agents_auto_publish()` (news only,
admin-enabled, checks passed) reach `agents_publish()`. Numbers in a news short must appear in its source. Drafts for
newsletters/social/blog are never sent by code.

## Secrets
| Where | What |
|---|---|
| GitHub environment secrets (the deployed environment: `test` today) | DB URLs, HMAC secret, SSH key + pinned known_hosts, Resend, Razorpay |
| Server `/opt/ai-academy/<env>/.env` | rendered from the above on each deploy, never committed |
| Repo / Dependabot secrets | `NTFY_TOPIC_URL` (+ token) |
| llm-hub host env | `AGENT_SECRET`, `KEY_STORE_KEY` (+ provider keys if not in the key store) |
| `llm_hub.provider_credentials` (pending PR) | provider API keys as AES-256-GCM ciphertext sealed by the hub; DB, web and logs never see plaintext; write-only API |
| Never anywhere | Supabase service-role key (no code path needs it), real user data in fixtures |

Templates: `docs/secrets/*.env` (keys only). The repo is **public**: treat every committed byte as published.

## Supply chain
Actions pinned to full SHAs, least-privilege `permissions`, no PR code on `pull_request_target`/`workflow_run`,
CodeQL (`security-extended`, incl. workflows), OpenSSF Scorecard, Dependabot + dependency review (fails on high),
zizmor/actionlint. Container images pinned to exact versions. Tools with recent compromises are avoided
(LiteLLM, see [ADR 0002](../adr/0002-llm-hub.md)).

## Money paths (Phase 6)
Commission accrues only from `billing.mark_order_paid` (after HMAC + captured-amount checks) via a trigger, once per
order. Withdrawals debit the ledger under the account row lock; payout details are locked while a request is open;
admins cannot decide their own; bank account numbers and PAN are returned only to admins (masked for the owner). Click
tracking stores `sha256(ip|ua|day)`, never the IP. See [referrals](../services/referrals.md).

## Known gaps
- `referral_track_click` is anon-callable from any IP via PostgREST (the web route is limited, a direct caller is not),
  so click counts can be inflated (no money effect).
- Anonymous Data API traffic is not rate limited by Postgres; volumetric abuse needs the edge (Caddy/Cloudflare).
- CSP allows inline scripts (see trade-off above).
- Referral farming with multiple accounts of one person is not detected; the hold period + manual payout review are the control.
- Coupon global cap can overrun by the number of concurrent checkouts (accepted for launch codes).

## Schema invariants checked in CI
`supabase/tests/95_hardening_test.sql` fails the build if any table in an app schema has RLS off, a `SECURITY DEFINER`
function lacks a pinned `search_path` (advisor 0011), a trigger function is executable by `anon`/`authenticated`
(advisor 0029), a `public` view is not `security_invoker`, or the set of anon-callable definer RPCs changes
(`certificate_verify`, `is_staff`, `rate_limit`, `referral_track_click`).
