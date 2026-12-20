# Deployment

## Flow
One environment (Rishi, 2026-12-20; [ADR 0009](adr/0009-single-environment.md)), currently **`test`** (repository
variable `DEPLOY_ENVIRONMENT`, default `test`). Every merge to `main` ships;
safety comes from CI, a health gate on the exact release, automatic web rollback and a one-click Rollback workflow.
```mermaid
flowchart LR
  pr[feature/* PR] -->|CI green, squash| main
  main --> imgs[service images<br/>ghcr …:sha, amd64+arm64]
  imgs --> mig[supabase db push<br/>forward-only]
  mig --> content[publish course content<br/>supabase/seeds/*.sql]
  content --> web{WEB_HOST}
  web -->|vercel| v[vercel build + deploy --prod]
  web -->|server| s[web image :sha-env<br/>SSH compose up --wait]
  v --> gate[/api/health.release == sha?/]
  s --> gate
  gate -->|yes| done[live, releases.log]
  gate -->|no, 150 s| rb[auto-rollback:<br/>vercel rollback prev / .env.prev] --> fail[run fails, ntfy]
```
- **Health gate.** `/api/health` returns `release` = commit SHA inlined at build (`next.config` `env.APP_RELEASE`),
  so the gate proves the *new* build is serving, not just that something answers.
- **Automatic rollback.** Vercel: the deployment that was live before the run (Vercel API) is restored with
  `vercel rollback`. Server: the previous `.env` + `compose.yml` (image tags) are restored and `compose up --wait`.
- **Manual rollback.** Actions → **Rollback** → enter a commit SHA on `main`. Vercel: promotes that commit's earlier
  production deployment (found by `meta.gitSha`). Server: repoints every `*_IMAGE` tag to that SHA, pulls first (aborts
  before touching anything if an image is missing), then `compose up --wait`. Config and secrets stay current.
- **Schema never rolls back.** Migrations are forward-only and must be *expand/contract*: a release may only add
  (tables, nullable columns, functions); removing or renaming waits until no live or rollback-target release uses it.
  To undo a schema change, ship a new migration.
- **Course content ships with code.** After migrations, every `supabase/seeds/*.sql` (compiled from
  `content/courses/*` by `pnpm content:seed`) is applied with `psql -v ON_ERROR_STOP=1`, one transaction per course:
  deterministic-id upserts of courses, lessons, decks, quizzes, exams and questions, plus insert-if-absent launch
  coupons. Learner rows are never written. A seed that would delete an exam question learners already answered aborts
  the deploy on purpose (retire the exam instead). Sample data (`supabase/seed.sql`) is never applied by Deploy.
- Queue: job-level `deploy-<env>` concurrency, shared by Deploy and Rollback, so they never overlap.
- Builds from before this pipeline report `release: null`; Rollback accepts any healthy answer for those.

Servers are built once with `infra/bootstrap.sh`; see [Servers & monitoring](operations/servers.md).
Backups: [Backups & restore](operations/backups.md). Go-live: [Launch checklist](operations/launch.md).

## One-time setup

### Supabase
| Environment | Project | Ref | URL |
|---|---|---|---|
| `test` (deployed today) | ai-academy-test, eu-west-1 | `eavcyvnrwrgkcunjqaxx` | https://eavcyvnrwrgkcunjqaxx.supabase.co |
| `production` (later) | ai-academy-prod, ap-south-1 (Mumbai) | `svspqgjnfktwywpcgcta` | https://svspqgjnfktwywpcgcta.supabase.co |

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
Point DNS (or an sslip.io name) at the server; the edge Caddy gets TLS certificates automatically. Set `MANAGE_HOST=true`
on the environment that owns the server.

### Agents worker (compose profile `agents`)
Secrets (`agents_app` DB URL, hub key `LLM_HUB_API_KEY`, `LLM_HUB_AGENT_SECRET`, `NTFY_TOPIC_URL`) live only in a
server-side `agents.env`, never in GitHub. Server wiring: [Servers](operations/servers.md) (parked 2026-12-20); worker setup:
[Agents worker on the server](operations/agents-vm.md).

### GitHub → Settings → Environments
One deployed environment: `test` today (repository variable `DEPLOY_ENVIRONMENT`, default `test`). Deployment
branches = `main` only, **no required reviewers** (a reviewer would park every deploy and the nightly Backup).
Leave `production` alone until Rishi moves there.

**Variables** (environment, not secret). The middle column is kept for reference only; set the right-hand values:
| Name | test (today) | production (later) |
|---|---|---|
| `WEB_HOST` | | `vercel` = Deploy builds and ships web to Vercel (needs the three `VERCEL_*` below); unset = web only via the server (`DEPLOY_SERVER` + profile `web`) |
| `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID` | | from `vercel link` (`.vercel/project.json`) or Vercel → Project → Settings |
| `TRUSTED_PROXY_HOPS` | | proxies that append `X-Forwarded-For` in front of web; edge Caddy only = `1` (default), Cloudflare → Caddy = `2` |
| `BACKUP_AGE_RECIPIENT` | | age public key (`age1…`) for nightly backups ([Backups](operations/backups.md)) |
| `BACKUP_REMOTE` | | optional rclone target, e.g. `r2:academy-backups` |
| `DOMAIN` | e.g. `test.yourdomain.in` | e.g. `app.yourdomain.in` |
| `SUPABASE_PROJECT_REF` | `eavcyvnrwrgkcunjqaxx` | `svspqgjnfktwywpcgcta` |
| `NEXT_PUBLIC_SUPABASE_URL` | `https://eavcyvnrwrgkcunjqaxx.supabase.co` | `https://svspqgjnfktwywpcgcta.supabase.co` |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Project Settings → API Keys → Publishable key | `sb_publishable_3VxzOcYWJ6A5niegfK_gRg_1hK1BGjv` |
| `EMAIL_FROM` | `AI Academy Test <noreply@yourdomain.in>` | `AI Academy <noreply@yourdomain.in>` |
| `SSH_PORT` (optional) | 22 | 22 |
| `DEPLOY_SERVER` | `true` once the server is bootstrapped; unset = migrations only | same |
| `SERVER_PROFILES` | what runs on the server: `web`, `llm` (llm-hub), `agents` (worker), comma-separated; default `web`. Oracle test: `llm,agents` | e.g. `web,llm,agents` |
| `HUB_DOMAIN` | public hostname for llm-hub (Vercel web calls it), e.g. `hub.<a-b-c-d>.sslip.io`; unset = internal only | same |
| `SITE_URL` | | public origin; the health gate polls `SITE_URL/api/health`. With `WEB_HOST=vercel`: the Vercel production URL or your domain on it |
| `SEED_SAMPLE_DATA` | `true` (sample courses + free card course) | never set (workflow refuses on `production`) |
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
| `VERCEL_TOKEN` | Vercel → Account Settings → Tokens (scope: the project's team). Only with `WEB_HOST=vercel` |
| `ERROR_DSN` | optional Sentry-protocol DSN (self-hosted GlitchTip/Bugsink, or Sentry) for web errors; on Vercel set it in the Vercel project env instead |
| `RCLONE_CONFIG` | optional, contents of an `rclone.conf` with the `BACKUP_REMOTE` remote ([Backups](operations/backups.md)) |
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

`llm-hub` and `agents` secrets are not in GitHub: they live in the host's env (TEST hub: Render service env, see `render.yaml`) or `/opt/ai-academy/<env>/llm-hub.env` and `agents.env`
on the server (mode 600); contracts in `services/<name>/.env.example`. Server-side database URLs must use the Supabase **session pooler**
(the Oracle VM has no IPv6), with users like `llm_hub_app.<ref>` / `notifications_app.<ref>`.
`llm-hub.env` template: [`docs/secrets/llm-hub.env`](secrets/llm-hub.env); it includes `KEY_STORE_KEY` (32 random bytes, base64,
per environment) that seals provider keys added in `/admin/llm-hub`. Losing it makes stored keys unreadable (re-add them);
rotate via `KEY_STORE_PREVIOUS_KEYS`. Login user: `supabase/bootstrap_llm_hub.sql`.

### Set them all at once (gh CLI)
Templates in [`docs/secrets/`](secrets/) (one file per environment and kind, because `gh ... -f` sets every key in a
file the same way). Copy to `.secrets/` (gitignored), fill, delete empty optional lines, then:
```bash
mkdir -p .secrets && cp docs/secrets/*.env .secrets/   # then edit .secrets/*.secrets.env and .secrets/test.vars.env
gh variable set -f .secrets/test.vars.env --env test
gh secret set -f .secrets/test.secrets.env --env test
# later, production: same with production.*.env and --env production, then DEPLOY_ENVIRONMENT=production
gh variable set -f docs/secrets/repo.vars.env                           # UPTIME_URLS, SERVER_ARCH
gh secret set -f .secrets/repo.secrets.env                              # NTFY_TOPIC_URL etc. (Actions)
gh secret set -f .secrets/repo.secrets.env --app dependabot             # same, for Dependabot runs
rm -rf .secrets
```

Publishable keys are safe in variables (RLS is the boundary). Never put the service-role key anywhere in this pipeline.

### Web on Vercel: what lives where
With `WEB_HOST=vercel`, `vercel pull` fetches the project's **Production** env from Vercel, so runtime config for web
(`NEXT_PUBLIC_*`, `APP_ENV=production`, `INTERNAL_HMAC_SECRET`, `BILLING_DATABASE_URL`, Razorpay, `EXAMS_*`,
`CERT_SIGNING_KEY`, `LLM_HUB_*`, optional `ERROR_DSN`, `TRUSTED_PROXY_HOPS`) is set in Vercel → Project → Settings →
Environment Variables, not in GitHub. Turn off Vercel's own Git deployments (Project → Settings → Git → disconnect,
or Ignored Build Step `exit 0`) so only the gated pipeline ships. Vercel Hobby is non-commercial: take live payments
only from the self-hosted web.
