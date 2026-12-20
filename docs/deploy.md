# Deployment

## Flow
```
feature/<name> ──push──▶ CI (lint, typecheck, tests, RLS suite, image builds)
      │ PR
      ▼
     main ──▶ Deploy workflow
                ├─ service images: every services/*/Dockerfile → ghcr.io/<owner>/ai-academy-<svc>:<sha>
                │                  (amd64 + arm64 on native runners, one multi-arch manifest, built once)
                ├─ test        : supabase db push → [web image if profile web] → SSH: compose up --wait,
                │                write sites/test.caddy, reload edge → health checks
                └─ production  : ⏸ waits for your approval → same steps with prod config
     main ──▶ Infra workflow (only when infra/** changes): host stack (edge Caddy, monitoring, Ollama)
```
Servers are built once with `infra/bootstrap.sh`; see [Servers & monitoring](operations/servers.md).
- Branches: `feature/*` for every change, PR into `main`, squash-merge. Protect `main` (require PR + CI green).
- Queues: one per environment (`deploy-test`, `deploy-production` job concurrency). A run waiting for production
  approval never blocks the next test deploy; a newer run waiting for production replaces an older waiting one,
  so you always approve the latest commit.
- Rollback: re-run the Deploy workflow for an older commit (`workflow_dispatch` on that SHA), or on the server set
  `WEB_IMAGE`/`NOTIFICATIONS_IMAGE`/`LLM_HUB_IMAGE` in `/opt/ai-academy/<env>/.env` to the previous tag and `docker compose up -d`.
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
`NOTIFICATIONS_DB_URL` = `postgresql://notifications_app:<password>@db.<ref>.supabase.co:5432/postgres` on an
IPv6-capable server. On IPv4-only servers (Oracle default) use the session pooler:
`postgresql://notifications_app.<ref>:<password>@aws-<n>-<region>.pooler.supabase.com:5432/postgres`.

### Servers (Oracle free Arm VM, MilesWeb or any Ubuntu VPS)
Built once by [`infra/bootstrap.sh`](../infra/bootstrap.sh) (Oracle: paste `infra/oracle/cloud-init.yaml` when
creating the instance). It installs Docker, a key-only `deploy` user, swap, firewall rules for 80/443, the host
stack (edge Caddy on 80/443 + monitoring) and a watchdog timer. Step by step: [Servers & monitoring](operations/servers.md).
Point DNS (or an sslip.io name) at the server; the edge Caddy gets TLS certificates automatically. Test and production
can share one server: each environment adds its own `sites/<env>.caddy`. Set `MANAGE_HOST=true` on only one of them.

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
| `DEPLOY_SERVER` | `true` once the server is bootstrapped; unset = migrations only | same |
| `SERVER_PROFILES` | what runs on the server: `web`, `llm` (llm-hub), `agents` (worker), comma-separated; default `web`. Oracle test: `llm,agents` | e.g. `web,llm,agents` |
| `HUB_DOMAIN` | public hostname for llm-hub (Vercel web calls it), e.g. `hub.<a-b-c-d>.sslip.io`; unset = internal only | same |
| `SITE_URL` | optional, links in emails; default `https://DOMAIN`. Test: the Vercel URL | |
| `SEED_SAMPLE_DATA` | `true` = also load `supabase/seed.sql` + `supabase/seeds/*.sql` (sample courses + the free card course) | never set (workflow refuses) |
| `SELLER_LEGAL_NAME`, `SELLER_STATE_CODE`, `SELLER_ADDRESS` | seller details on GST invoices | same |
| `ALLOW_LIVE_PAYMENTS` | unset (live keys refused) | `true` only at go-live ([billing.md](billing.md)) |
| `EXAMS_LLM_HUB_URL` | optional; default `http://llm-hub:4000` (same compose project). Set to `https://HUB_DOMAIN` when the hub runs elsewhere | same |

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
| `BILLING_DB_URL` | `postgresql://billing_app:<password>@db.<ref>.supabase.co:5432/postgres` (role from [billing.md](billing.md) step 5); session pooler form on IPv4-only servers. Used only with profile `web` |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | Razorpay test keys on `test`, live keys on `production` only after the go-live list in [billing.md](billing.md) |
| `SELLER_GSTIN` | optional on test, required on production (billing refuses to start without it) |
| `EXAMS_DB_URL` | `postgresql://exams_app:<password>@…` (role from [services/exams](services/exams.md#config)); session pooler form on IPv4-only servers. Profile `web` only |
| `EXAMS_LLM_HUB_API_KEY` | hub virtual key with `tier-smart,tier-code`; empty = no AI grading (staff grade written/code answers) |
| `CERT_SIGNING_KEY` | base64 PKCS#8 RSA key for Open Badges VC-JWTs ([certificates](services/certificates.md#config)); optional on test, **required on production** (the service refuses to start without it). Profile `web` only |

**Repository secrets** (not per environment): `NTFY_TOPIC_URL` (+ optional `NTFY_TOKEN`) for phone alerts, see [github.md](github.md).

### Server and monitoring variables
Used by the Infra workflow (host stack) and the Uptime workflow. Per environment unless noted.
| Name | Kind | What |
|---|---|---|
| `MANAGE_HOST` | var | `true` = the Infra workflow manages this environment's server (one environment per physical server) |
| `STATUS_DOMAIN`, `METRICS_DOMAIN` | var | hostnames for Uptime Kuma and Beszel |
| `MONITOR_EMAIL` | var | Beszel admin, created on first start |
| `MONITOR_USER` | var | basic-auth user for Kuma; default `admin` |
| `MONITOR_PASSWORD` | secret | shared monitoring password (no single quotes). Unset = UIs not published |
| `HOST_PROFILES` | var | `slm` = run Ollama |
| `OLLAMA_MODELS`, `OLLAMA_MEM_LIMIT` | var | default `qwen3:4b nomic-embed-text`, `6g` |
| `WATCH_DISK_PCT`, `WATCH_MEM_PCT`, `WATCH_LOAD_PER_CPU` | var | watchdog thresholds, default 85 / 90 / 2 |
| `SERVER_ARCH` | **repo** var | `arm64` builds `web` on an arm runner (needed only when an arm server runs profile `web`) |
| `UPTIME_URLS` | **repo** var | space-separated URLs probed every 15 min from GitHub; ntfy when down |

`llm-hub` and `agents` secrets are not in GitHub: they live in `/opt/ai-academy/<env>/llm-hub.env` and `agents.env`
on the server (mode 600); contracts in `services/<name>/.env.example`. Server-side database URLs must use the Supabase **session pooler**
(the Oracle VM has no IPv6), with users like `llm_hub_app.<ref>` / `notifications_app.<ref>`.
`llm-hub.env` template: [`docs/secrets/llm-hub.env`](secrets/llm-hub.env); it includes `KEY_STORE_KEY` (32 random bytes, base64,
per environment) that seals provider keys added in `/admin/llm-hub`. Losing it makes stored keys unreadable (re-add them);
rotate via `KEY_STORE_PREVIOUS_KEYS`. Login user: `supabase/bootstrap_llm_hub.sql`.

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
gh variable set -f docs/secrets/repo.vars.env                           # UPTIME_URLS, SERVER_ARCH
gh secret set -f .secrets/repo.secrets.env                              # NTFY_TOPIC_URL etc. (Actions)
gh secret set -f .secrets/repo.secrets.env --app dependabot             # same, for Dependabot runs
rm -rf .secrets
```

Publishable keys are safe in variables (RLS is the boundary). Never put the service-role key anywhere in this pipeline.
