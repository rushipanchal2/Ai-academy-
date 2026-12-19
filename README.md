# AI Academy

Microservices monorepo (pnpm + Turborepo). See [ADR 0001](docs/adr/0001-microservices.md).

**Engineering docs:** [`docs/`](docs/index.md) (architecture, flows, data model & RLS, security, services, environments,
runbook, ADRs, status). Run locally with `pnpm --filter @academy/docs dev`.

| Path | What |
|---|---|
| `apps/web` | Next.js 16 UI + BFF (App Router, Cache Components, Tailwind v4) |
| `services/notifications` | Hono service: outbox worker (Resend email, WhatsApp stub) + signed internal `/v1/send` |
| `services/billing` | Hono service: Razorpay orders + webhooks, coupons, GST invoices (react-pdf), `billing` schema. See [docs/billing.md](docs/billing.md) |
| `packages/shared` | Zod event/API contracts, RBAC, service-to-service HMAC, GST pricing |
| `supabase/migrations` | identity + LMS (`public`) and `notify` schemas, RLS; `supabase/tests` RLS suite; `supabase/seed.sql` sample learning path |
| `docker-compose.yml` | local container stack (web + notifications); DB/Auth on Supabase |
| `deploy/`, `.github/workflows/deploy.yml` | test + production deploys (GHCR, Supabase CLI migrations, SSH + Compose + Caddy): see [docs/deploy.md](docs/deploy.md) |
| `docs/` | engineering docs site (VitePress); `docs/reference/schema.md` is generated from the migrations |
| `.github/` | CI, CodeQL, Dependabot, ntfy phone alerts, labeler, releases: see [docs/github.md](docs/github.md) |

## Try it locally (free, ~5 minutes)
Needs Docker, Node 22, pnpm. Runs a local Supabase stack, so nothing touches a hosted project.
```bash
pnpm install
npx supabase start            # Postgres + Auth + REST + Mailpit; applies migrations + supabase/seed.sql
cp apps/web/.env.example apps/web/.env.local
#   NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321
#   NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<"Publishable" key printed by supabase start>
pnpm --filter @academy/shared build && pnpm --filter @academy/web dev   # http://localhost:3000
```
Sign in with any email; the 6-digit code arrives in Mailpit (http://127.0.0.1:54324). Then
**Learning paths → Applied LLM Engineering → Start this path free**. For the admin views, edit the email in
`supabase/bootstrap_admin.sql` and run it with `psql postgresql://postgres:postgres@127.0.0.1:54322/postgres -f …`.
`npx supabase db reset` wipes and re-seeds. Behind a proxy that blocks `public.ecr.aws`, export
`SUPABASE_INTERNAL_IMAGE_REGISTRY=docker.io` first.

**Sample content** (`supabase/seed.sql`, deterministic UUIDs + upserts, re-runnable without touching progress):
path *Applied LLM Engineering* → *Intro to LLM Engineering* (free; 4 modules, 13 lessons: video, reading, lab, 5
auto-graded quizzes) → *Shipping RAG to Production* (₹4,999 + GST; 2 free previews, rest locked until Phase 3 checkout).

## Phase 3 (billing) scope
Razorpay Checkout (UPI, cards, netbanking, wallets) for paid courses, HMAC-verified webhooks with deduped, idempotent
fulfilment in one DB transaction, coupons (percent/flat, caps, windows), GST invoices (CGST+SGST vs IGST by place of
supply, gapless per-FY numbering, PDF), learner Billing page, Admin → Billing. Setup + verification: [docs/billing.md](docs/billing.md).

## Phase 2 (LMS v1) scope
- Catalog: learning paths, courses, modules, lessons. Published metadata is public (anon) and read through a bare
  PostgREST client inside `"use cache"`; publishing calls `updateTag("catalog")`.
- Gated content: `lesson_content` and `quiz_questions` readable only when enrolled, on a preview lesson, or staff
  (`can_access_lesson()` in RLS). Quiz answer keys are never column-granted to clients; `submit_quiz()` grades
  server-side (SECURITY DEFINER), idempotent on a client-generated key, and completes the lesson on a pass.
- Learner state (`enrollments`, `lesson_progress`, `quiz_attempts`) is written only via RPCs; course completion is
  recomputed in-transaction and audited. Free self-enrollment only; paid enrollment will come from the Razorpay webhook.
- UI: landing, catalog, path and course pages; lesson player (YouTube-nocookie or file video with resume, markdown with
  code highlighting, labs, quizzes with explanations, ←/→ navigation); dashboard with progress and stats; admin course
  publishing; mobile nav; dark/light.

## Phase 1 scope
Supabase Auth (Google OAuth + email OTP), RBAC (`student`, `instructor`, `admin`, `affiliate`; multi-role),
profiles (India-ready: E.164 mobile, GST state code, GSTIN), admin shell (overview, users & roles, suspension, audit log).

## Security model (three layers)
1. **`src/proxy.ts`** (Next 16's renamed middleware): refreshes the session cookie, bounces anonymous users from protected
   prefixes. UX only.
2. **DAL** (`src/lib/auth/dal.ts`) + **`action()` wrapper** (`src/lib/action.ts`): every page/route/action resolves identity via
   `getClaims()` (verified JWT), loads roles from the DB, and Zod-parses input. Roles are never read from the JWT for authz.
3. **Postgres**: RLS on every table; column-level `UPDATE` grants (users can't touch `email`/`is_suspended`); role and
   suspension changes only via `SECURITY DEFINER` RPCs that re-check `has_role('admin')`, serialise with an advisory lock,
   block self-demotion / self-suspension / zero-admin states, and write the audit row in the same transaction.
   `audit_log` is append-only (no grants + trigger).

## Setup
```bash
pnpm install
cp apps/web/.env.example apps/web/.env.local                       # Supabase URL + publishable key
cp services/notifications/.env.example services/notifications/.env  # DB user, HMAC secret, optional Resend key
supabase link --project-ref <ref> && supabase db push   # applies supabase/migrations
pnpm dev
```
Supabase dashboard:
- **Auth > Providers**: enable Email (OTP) and Google (client id/secret from Google Cloud, redirect `https://<ref>.supabase.co/auth/v1/callback`).
- **Auth > URL configuration**: Site URL = `NEXT_PUBLIC_SITE_URL`; add `<site>/auth/callback` and `<site>/auth/confirm` to redirect URLs.
- **Auth > Email templates > Magic Link**: include `{{ .Token }}` (6-digit code) and link to
  `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email`.
- **Auth > Hooks** (optional): Custom Access Token → `public.custom_access_token_hook` (adds `app_roles` claim for edge routing later).
- Sign in once, then run `supabase/bootstrap_admin.sql` with your email.

## Scripts
| | |
|---|---|
| `pnpm lint` / `pnpm typecheck` / `pnpm test` / `pnpm build` | all workspaces via Turborepo |
| `docker compose up --build` | run web + notifications as containers |
| `DATABASE_URL=… pnpm test:db` | applies a Supabase platform stub + migrations **twice** (idempotency) to vanilla Postgres, plus the seed, then every `supabase/tests/NN_*_test.sql` (RBAC, notify, LMS access/grading). Never point it at a real Supabase project. |

## Phase 1 verification checklist
- [ ] `pnpm lint && pnpm typecheck && pnpm test && pnpm build` green; CI green on PR.
- [ ] `pnpm test:db` prints `PHASE 1 RLS TESTS PASSED` and `LMS TESTS PASSED`.
- [ ] `supabase db push` applies cleanly; re-running the migration is a no-op.
- [ ] Email OTP: code arrives, wrong code rejected, correct code lands on `/dashboard`; magic link also works.
- [ ] Google sign-in creates a profile with name/avatar and a `student` role (check `audit_log` for `user.signed_up`).
- [ ] Anonymous `/dashboard`, `/admin` → `/login?next=…`; `/login?next=//evil.com` lands on `/dashboard` after sign-in.
- [ ] Student hitting `/admin` → `/forbidden`; `GET /api/me` → 401 signed out, JSON signed in.
- [ ] Profile: invalid GSTIN / mismatched state / bad mobile rejected; valid save writes `profile.updated` diff to audit log.
- [ ] Admin: grant/revoke roles, suspend/reinstate; own admin toggle disabled; suspended user is sent to `/suspended`.
- [ ] Dark/light toggle persists across reloads.
- [ ] Notifications: create a LOGIN user `in role notifications_service`; new signup produces a `welcome` row in
      `notify.outbox` that flips to `sent`; signed `POST /v1/send` → 202, replay → 200, unsigned → 401.

## Phase 2 (LMS v1) verification checklist
- [ ] Anonymous: `/`, `/courses`, `/courses/<slug>`, `/paths/<slug>` render; `/learn/...` → `/login?next=…`.
- [ ] Signed in, not enrolled: only preview lessons open; other lessons show the locked state.
- [ ] "Start this path free" enrolls only the free course and lands in its first lesson; paid course stays locked.
- [ ] Complete & continue advances and ticks the sidebar; dashboard shows progress, time learned, quiz stats.
- [ ] Quiz: answers hidden until submit; pass marks the lesson complete; Retake creates a new attempt; double submit
      of the same attempt does not create two rows.
- [ ] `/learn/<course>` resumes at the last viewed incomplete lesson.
- [ ] Admin → Courses: unpublish hides the course from the catalog immediately; publish restores it; both audited.
