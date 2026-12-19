# Deployment

## Flow
```
feature/<name> ──push──▶ CI (lint, typecheck, tests, RLS suite, image builds)
      │ PR
      ▼
     main ──▶ Deploy workflow
                ├─ notifications image → ghcr.io/<owner>/ai-academy-notifications:<sha>   (built once)
                ├─ test        : build web image (test public config) → supabase db push → SSH compose up → /api/health
                └─ production  : ⏸ waits for your approval → same steps with prod config
```
- Branches: `feature/*` for every change, PR into `main`, squash-merge. Protect `main` (require PR + CI green).
- Queues: one per environment (`deploy-test`, `deploy-production` job concurrency). A run waiting for production
  approval never blocks the next test deploy; a newer run waiting for production replaces an older waiting one,
  so you always approve the latest commit.
- Rollback: re-run the Deploy workflow for an older commit (`workflow_dispatch` on that SHA), or on the server set
  `WEB_IMAGE`/`NOTIFICATIONS_IMAGE` in `/opt/ai-academy/<env>/.env` to the previous tag and `docker compose up -d`.
  Migrations are forward-only: write a new migration to undo schema changes.

## One-time setup

### Supabase (free tier; test in eu-west-1)
| Environment | Project | Ref | URL |
|---|---|---|---|
| test | ai-academy-test (Rishi's account) | `eavcyvnrwrgkcunjqaxx` | https://eavcyvnrwrgkcunjqaxx.supabase.co |
| production | ai-academy-prod | `svspqgjnfktwywpcgcta` | https://svspqgjnfktwywpcgcta.supabase.co |

Per project: Auth → providers (Email OTP, Google), URL configuration (`https://<DOMAIN>`, `/auth/callback`, `/auth/confirm`),
Magic Link template (see README). CI connects with the session pooler URI (`SUPABASE_DB_URL`), no access token needed.

Notifications DB user (run once per project in the SQL editor, after the first deploy has run migrations):
```sql
create role notifications_app login password '<generate>' in role notifications_service;
```
`NOTIFICATIONS_DB_URL` = `postgresql://notifications_app:<password>@db.<ref>.supabase.co:5432/postgres`.

### Servers (MilesWeb or any Linux VPS)
```bash
# as root, once per server
curl -fsSL https://get.docker.com | sh
adduser --disabled-password deploy && usermod -aG docker deploy
mkdir -p /opt/ai-academy && chown deploy /opt/ai-academy
# add the CI public key to /home/deploy/.ssh/authorized_keys
```
Open ports 80/443. Point `DOMAIN` DNS (A record) at the server; Caddy obtains TLS automatically.
Test and production can share one server (different `DOMAIN`, and set `HTTP_PORT`/`HTTPS_PORT` only if you put a
shared proxy in front); separate servers are simpler.

### Agents worker (compose profile `agents`)
Secrets (`agents_app` DB URL, hub key `LLM_HUB_API_KEY`, `LLM_HUB_AGENT_SECRET`, `NTFY_TOPIC_URL`) live only in a
server-side `agents.env`, never in GitHub. Server wiring comes with PR #18; worker setup:
[Agents worker on the server](operations/agents-vm.md).

### GitHub → Settings → Environments
Create `test` and `production`. On `production`: Required reviewers = you; Deployment branches = `main` only.

**Variables** (per environment, not secret):
| Name | test | production |
|---|---|---|
| `DOMAIN` | e.g. `test.yourdomain.in` | e.g. `app.yourdomain.in` |
| `SUPABASE_PROJECT_REF` | `eavcyvnrwrgkcunjqaxx` | `svspqgjnfktwywpcgcta` |
| `NEXT_PUBLIC_SUPABASE_URL` | `https://eavcyvnrwrgkcunjqaxx.supabase.co` | `https://svspqgjnfktwywpcgcta.supabase.co` |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Project Settings → API Keys → Publishable key | `sb_publishable_3VxzOcYWJ6A5niegfK_gRg_1hK1BGjv` |
| `EMAIL_FROM` | `AI Academy Test <noreply@yourdomain.in>` | `AI Academy <noreply@yourdomain.in>` |
| `SSH_PORT` (optional) | 22 | 22 |
| `DEPLOY_SERVER` | `true` once the server + DNS exist; unset = migrations only | same |
| `SEED_SAMPLE_DATA` | `true` = also load `supabase/seed.sql` + `supabase/seeds/*.sql` (sample courses + the free card course) | never set (workflow refuses) |
| `SELLER_LEGAL_NAME`, `SELLER_STATE_CODE`, `SELLER_ADDRESS` | seller details on GST invoices | same |
| `ALLOW_LIVE_PAYMENTS` | unset (live keys refused) | `true` only at go-live ([billing.md](billing.md)) |

**Secrets** (per environment):
| Name | What |
|---|---|
| `SSH_HOST`, `SSH_USER` | server address, `deploy` |
| `SSH_KEY` | private key for `deploy` (generate a dedicated ed25519 pair per environment) |
| `SSH_KNOWN_HOSTS` | output of `ssh-keyscan -t ed25519 <host>` (pins the host key) |
| `SUPABASE_DB_URL` | Session pooler URI from Supabase → Connect, password filled in (runners are IPv4-only; the direct `db.<ref>` host is IPv6) |
| `INTERNAL_HMAC_SECRET` | `openssl rand -hex 32` (different per environment) |
| `NOTIFICATIONS_DB_URL` | see above |
| `RESEND_API_KEY` | optional; empty = emails are logged, not sent |
| `BILLING_DB_URL` | `postgresql://billing_app:<password>@db.<ref>.supabase.co:5432/postgres` (role from [billing.md](billing.md) step 5) |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | Razorpay test keys on `test`, live keys on `production` only after the go-live list in [billing.md](billing.md) |
| `SELLER_GSTIN` | optional on test, required on production (billing refuses to start without it) |

**Repository secrets** (not per environment): `NTFY_TOPIC_URL` (+ optional `NTFY_TOKEN`) for phone alerts, see [github.md](github.md).

### Set them all at once (gh CLI)
Templates in [`docs/secrets/`](secrets/) (one file per environment and kind, because `gh ... -f` sets every key in a
file the same way). Copy to `.secrets/` (gitignored), fill, delete empty optional lines, then:
```bash
mkdir -p .secrets && cp docs/secrets/*.env .secrets/   # then edit .secrets/*.secrets.env
# environments `test` and `production` must exist first (Settings -> Environments)
gh variable set -f docs/secrets/test.vars.env --env test
gh variable set -f docs/secrets/production.vars.env --env production
gh secret set -f .secrets/test.secrets.env --env test
gh secret set -f .secrets/production.secrets.env --env production
gh secret set SSH_KEY --env test < ~/.ssh/academy_test_deploy           # multi-line: from the key file
gh secret set SSH_KEY --env production < ~/.ssh/academy_production_deploy
gh secret set -f .secrets/repo.secrets.env                              # NTFY_TOPIC_URL etc. (Actions)
gh secret set -f .secrets/repo.secrets.env --app dependabot             # same, for Dependabot runs
rm -rf .secrets
```

Publishable keys are safe in variables (RLS is the boundary). Never put the service-role key anywhere in this pipeline.
