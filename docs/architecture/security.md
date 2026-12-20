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
| GitHub environment secrets (`test`, `production`) | DB URLs, HMAC secret, SSH key + pinned known_hosts, Resend, Razorpay |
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
- Trigger functions `handle_new_user`, `handle_user_email_change`, `audit_profile_update` are still executable by
  `authenticated` (Supabase advisor 0029; calling them errors, so nothing is exposed). Revoke in a follow-up migration.
- No rate limiting yet beyond Supabase Auth's own (Phase 7); `referral_track_click` is anon-callable, so click counts can be inflated (no money effect).
- Referral farming with multiple accounts of one person is not detected; the hold period + manual payout review are the control.
- Coupon global cap can overrun by the number of concurrent checkouts (accepted for launch codes).
