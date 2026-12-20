# Environments

One deployed environment since 2026-12-20 ([ADR 0009](../adr/0009-single-environment.md)). Rishi, 2026-12-20: build it
properly on **test** first; production waits. The pipeline is environment-agnostic: repository variable
`DEPLOY_ENVIRONMENT` (default `test`) names the GitHub environment, whose secrets pick the Supabase project.
Moving to production later = create that environment's secrets, set `DEPLOY_ENVIRONMENT=production`, run Deploy.

| | Local | Test (the only deployed environment today) |
|---|---|---|
| Purpose | dev, RLS experiments, e2e | click-through of everything on `main`, Razorpay **test mode**, sample data |
| Web | `pnpm dev` (:3000) | now: Vercel, built and deployed by the Deploy workflow (`WEB_HOST=vercel`); before taking money: own server (MilesWeb / VPS) via Compose + Caddy |
| Services | `docker compose up` (optional) | containers on a server once one exists (`DEPLOY_SERVER=true`; server parked 2026-12-20); until then billing/exams/certificates run embedded in web, outbox rows stay `pending` |
| Supabase | `supabase start` (Docker) | `eavcyvnrwrgkcunjqaxx` (free, eu-west-1). Later production: `svspqgjnfktwywpcgcta` `ai-academy-prod` (Mumbai), unused for now |
| Migrations | applied by `supabase start` / `db reset` | Deploy workflow, `supabase db push --include-all` over the session pooler, on every merge |
| Seed data | `supabase/seed.sql` always | `SEED_SAMPLE_DATA=true` (refused if the environment is named `production`) |
| Payments | none | Razorpay test keys only (live keys need `APP_ENV=production` + `ALLOW_LIVE_PAYMENTS=true`) |
| Indexing | n/a | `APP_ENV=test` → `robots.txt` disallows everything |
| Rollback | n/a | automatic on a failed health gate; Actions → Rollback for any earlier commit |
| GitHub environment | n/a | `test` (no required reviewers, `main` only) |

History: the first test project `dcqwtkahhvyiguhbsack` was replaced by `eavcyvnrwrgkcunjqaxx` in #10. PR #25 briefly
pointed the single environment at `ai-academy-prod`; Rishi moved it back to test the same day.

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
| (parked) Oracle A1 free: 2 OCPU / 12 GB, idle reclamation | slow CPU inference; VM can be reclaimed if idle 7 days | memory budget + resident model, uptime workflow ([Servers](servers.md#risks-and-limits)) |
| (parked) Oracle VCN has no IPv6 by default | services can't reach `db.<ref>` | session pooler URLs (`<user>.<ref>@…pooler.supabase.com`) |
