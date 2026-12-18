# ADR 0001: Microservices on a shared Supabase Postgres

- Status: accepted (Rishi, 2026-12-18; chose microservices over a modular monolith)
- Context: one operator, free tiers now (Supabase free, GitHub Actions), own servers (MilesWeb) for production later.

## Decision
Monorepo (pnpm + Turborepo), one deployable per bounded context:

| Unit | Path | Owns (Postgres schema) | Phase |
|---|---|---|---|
| web (UI + BFF/gateway) | `apps/web` | nothing; calls Supabase as the user (RLS) | 1 |
| identity | Supabase Auth + `supabase/migrations/*phase1*` | `public.profiles`, `user_roles`, `audit_log` | 1 |
| notifications | `services/notifications` | `notify.*` (outbox) | 1 |
| lms | `services/lms` | `lms.*` | 2 |
| billing (Razorpay, GST invoices) | `services/billing` | `billing.*` | 3 |
| exams (+ AI grading worker) | `services/exams` | `exams.*` | 4 |
| certificates | `services/certificates` | `certs.*` | 5 |
| referrals / payouts | `services/referrals` | `referrals.*` | 6 |
| shared contracts | `packages/shared` | Zod event + API schemas, RBAC, HMAC signing | – |

**Data ownership:** schema-per-service in one Postgres. Each service connects as its own role
(`<svc>_service`, NOLOGIN; a LOGIN user is granted it out of band) with grants on its schema only. No service reads
another's tables; it calls the owner's API or consumes its events. User-facing reads still go through PostgREST + RLS
from `apps/web` where that's simpler (identity, catalogue).

**Communication:**
- Async (default): transactional outbox. A producer writes its state change and `notify.enqueue(...)` (or, later, a
  generic `events.outbox`) in one transaction; consumers poll with `FOR UPDATE SKIP LOCKED`. Exactly-once *effect* via
  idempotency keys end to end (outbox key = provider idempotency key).
- Sync (internal): HTTP + JSON, HMAC-SHA256 signed (`packages/shared/service-auth`), 5-min replay window, Zod on both sides.
  Services never get published ports; only `web` is public.
- User identity across services: forward the Supabase JWT; services verify via JWKS when they need the end user.

## Consequences
- + Independent deploys, failure isolation for async work (email outages don't block signup), clean path to
  separate databases later (schemas are already the seams).
- − Not physical isolation: one DB is a shared failure domain and a shared resource limit on the free tier.
- − More moving parts for one operator: mitigated by one repo, one CI, shared contracts, Docker Compose.
- Revisit when any service needs its own scaling or a separate DB (e.g. exams under load during a live test).
