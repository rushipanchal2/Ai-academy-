# Environments

| | Local | Test | Production |
|---|---|---|---|
| Purpose | dev, RLS experiments | click-through of every merged phase, Razorpay **test mode** | real learners and money |
| Web | `pnpm dev` (:3000) | Vercel Hobby: `ai-academy-sepia.vercel.app` (web only, billing embedded). Server path ready, off until `DEPLOY_SERVER=true` | own servers (MilesWeb / VPS) via Compose + Caddy |
| Services | `docker compose up` (optional) | Oracle Always Free A1 VM (arm64): `notifications`, `llm-hub`, Ollama, monitoring ([Servers](servers.md)); until it exists, outbox rows stay `pending` | containers on the server, internal network only |
| Supabase | `supabase start` (Docker) | `eavcyvnrwrgkcunjqaxx` (free, eu-west-1) | `svspqgjnfktwywpcgcta` `ai-academy-prod` (free for now) |
| Migrations | applied by `supabase start` / `db reset` | Deploy workflow, `supabase db push` over the session pooler | same, after manual approval |
| Seed data | `supabase/seed.sql` always | only when `SEED_SAMPLE_DATA=true` | refused by the workflow |
| Payments | none | Razorpay test keys | live keys only with `APP_ENV=production` + `ALLOW_LIVE_PAYMENTS=true` |
| GitHub environment | n/a | `test` (no reviewers) | `production` (required reviewer: Rishi, `main` only) |

History: the first test project `dcqwtkahhvyiguhbsack` (`ai-academy-test`, ap-south-1) was replaced by
`eavcyvnrwrgkcunjqaxx` in PR #10. Docs or PRs that still name `dcqwtk…` are out of date.

## Configuration sources
- **Build-time public config** (`NEXT_PUBLIC_*`): GitHub environment *variables* → Docker build args → inlined.
  Changing them needs a rebuild, not just a restart.
- **Runtime secrets**: GitHub environment *secrets* → rendered to `/opt/ai-academy/<env>/.env` on each deploy.
- **Supabase dashboard settings** that migrations can't hold: Auth providers (Email OTP, Google), URL configuration
  (site URL + `/auth/callback`, `/auth/confirm`), Magic Link / Confirm signup templates with the 6-digit token,
  optional Custom Access Token hook, custom SMTP before real users.

Full variable and secret tables: [Deploy pipeline](../deploy.md). Templates: `docs/secrets/*.env`.

## Free-tier limits that bite
| Limit | Effect | Mitigation |
|---|---|---|
| Supabase free pauses after ~7 days idle | test DB unreachable | restore from the dashboard (see [Runbook](runbook.md#supabase-project-paused-free-tier)) |
| Supabase built-in auth email: a few per hour | OTP sign-in fails under load | custom SMTP (Resend) before inviting users |
| Supabase free connection limits | pg-boss + services compete | small pools (`max: 5`), transaction pooler for serverless |
| Vercel Hobby: non-commercial | cannot take real payments there | production on own servers |
| Resend free ~100 emails/day | digest/news emails capped | listmonk / own SMTP later |
| GitHub-hosted runners are IPv4-only | direct `db.<ref>` host (IPv6) unreachable | session pooler URL for migrations |
| Oracle A1 free: 2 OCPU / 12 GB, idle reclamation | slow CPU inference; VM can be reclaimed if idle 7 days | memory budget + resident model, uptime workflow ([Servers](servers.md#risks-and-limits)) |
| Oracle VCN has no IPv6 by default | services can't reach `db.<ref>` | session pooler URLs (`<user>.<ref>@…pooler.supabase.com`) |
