# Environments

One live environment since 2026-12-20 ([ADR 0009](../adr/0009-single-environment.md)); local is for development.

| | Local | Production (the only deployed environment) |
|---|---|---|
| Purpose | dev, RLS experiments, e2e | real learners |
| Web | `pnpm dev` (:3000) | now: Vercel, built and deployed by the Deploy workflow (`WEB_HOST=vercel`); before taking money: own server (MilesWeb / VPS) via Compose + Caddy |
| Services | `docker compose up` (optional) | containers on a server once one exists (`DEPLOY_SERVER=true`); until then billing/exams/certificates run embedded in web, outbox rows stay `pending` |
| Supabase | `supabase start` (Docker) | `svspqgjnfktwywpcgcta` `ai-academy-prod` (free, ap-south-1 Mumbai) |
| Migrations | applied by `supabase start` / `db reset` | Deploy workflow, `supabase db push --include-all` over the session pooler, on every merge |
| Seed data | `supabase/seed.sql` always | never (workflow refuses `SEED_SAMPLE_DATA` on production) |
| Payments | none | Razorpay test keys until go-live; live keys only with `APP_ENV=production` + `ALLOW_LIVE_PAYMENTS=true` on self-hosted web |
| Indexing | n/a | `robots.txt` allows crawlers only when `APP_ENV=production` |
| Rollback | n/a | automatic on a failed health gate; Actions → Rollback for any earlier commit |
| GitHub environment | n/a | `production` (no required reviewers, `main` only) |

History: test projects `dcqwtkahhvyiguhbsack` (replaced in #10) and `eavcyvnrwrgkcunjqaxx` (eu-west-1, retired by the
single-environment switch) are no longer deployed to. Docs or PRs that name them are out of date.

## Configuration sources
- **Build-time public config** (`NEXT_PUBLIC_*`): GitHub environment *variables* → Docker build args → inlined.
  Changing them needs a rebuild, not just a restart.
- **Runtime secrets**: GitHub environment *secrets* → rendered to `/opt/ai-academy/<env>/.env` on each deploy (server), or Vercel → Environment Variables (web on Vercel).
- **Supabase dashboard settings** that migrations can't hold: Auth providers (Email OTP, Google), URL configuration
  (site URL + `/auth/callback`, `/auth/confirm`), Magic Link / Confirm signup templates with the 6-digit token,
  optional Custom Access Token hook, custom SMTP before real users.

Full variable and secret tables: [Deploy pipeline](../deploy.md). Templates: `docs/secrets/*.env`.

## Free-tier limits that bite
| Limit | Effect | Mitigation |
|---|---|---|
| Supabase free pauses after ~7 days idle | site down | restore from the dashboard (see [Runbook](runbook.md#supabase-project-paused-free-tier)) |
| Supabase built-in auth email: a few per hour | OTP sign-in fails under load | custom SMTP (Resend) before inviting users |
| Supabase free connection limits | pg-boss + services compete | small pools (`max: 5`), transaction pooler for serverless |
| Vercel Hobby: non-commercial | cannot take real payments there | production on own servers |
| Resend free ~100 emails/day | digest/news emails capped | listmonk / own SMTP later |
| GitHub-hosted runners are IPv4-only | direct `db.<ref>` host (IPv6) unreachable | session pooler URL for migrations |
| Oracle A1 free: 2 OCPU / 12 GB, idle reclamation | slow CPU inference; VM can be reclaimed if idle 7 days | memory budget + resident model, uptime workflow ([Servers](servers.md#risks-and-limits)) |
| Oracle VCN has no IPv6 by default | services can't reach `db.<ref>` | session pooler URLs (`<user>.<ref>@…pooler.supabase.com`) |
