# AI Academy

Microservices monorepo (pnpm + Turborepo). See [ADR 0001](docs/adr/0001-microservices.md).

| Path | What |
|---|---|
| `apps/web` | Next.js 16 UI + BFF (App Router, Cache Components, Tailwind v4) |
| `services/notifications` | Hono service: outbox worker (Resend email, WhatsApp stub) + signed internal `/v1/send` |
| `packages/shared` | Zod event/API contracts, RBAC, service-to-service HMAC |
| `supabase/migrations` | identity (`public`) + `notify` schemas, RLS; `supabase/tests` RLS suite |
| `docker-compose.yml` | local container stack (web + notifications); DB/Auth on Supabase |
| `deploy/`, `.github/workflows/deploy.yml` | test + production deploys (GHCR, Supabase CLI migrations, SSH + Compose + Caddy): see [docs/deploy.md](docs/deploy.md) |

Plan, phase status and open follow-ups: [docs/ROADMAP.md](docs/ROADMAP.md). Free test deploy (Vercel Hobby):
[docs/deploy-vercel-test.md](docs/deploy-vercel-test.md).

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
| `DATABASE_URL=… pnpm test:db` | applies a Supabase platform stub + migrations **twice** (idempotency) to vanilla Postgres, then runs RLS assertions. Never point it at a real Supabase project. |

## Phase 1 verification checklist
- [ ] `pnpm lint && pnpm typecheck && pnpm test && pnpm build` green; CI green on PR.
- [ ] `pnpm test:db` prints `ALL RLS TESTS PASSED`.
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
