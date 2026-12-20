# Running the agents worker (free server)

> **Parked (2026-12-20):** production and the Oracle VM are on hold. The only deployed environment is **test**
> (Supabase `eavcyvnrwrgkcunjqaxx` + Vercel `ai-academy-sepia`). This page describes the server setup for when a
> server is switched on; nothing here runs today.

The worker ships as one more service in the server stack: compose profile `agents`, image built by the Deploy
workflow for amd64 + arm64, secrets in a server-only `agents.env` (mode 600). The server, edge network and
profiles are owned by the server setup ([Servers](servers.md)); this page lists only what the
worker itself needs. It runs best next to the LLM hub (profile `llm`) on the Oracle free Arm VM.

| Needs | Value |
|---|---|
| Inbound | none (port 8083 = `/health`, `/ready` only) |
| Outbound | Supabase Postgres, the hub, RSS/arXiv/HF feeds (HTTPS), ntfy |
| Volumes | none (`read_only: true` works) |
| Replicas | exactly 1 (startup recovery assumes it) |
| Memory | ~120 MB; 384 MB limit is plenty |
| DB connections | 3 (store) + 2 (pg-boss) |

## One-time setup (Rishi, per environment)
1. **DB user** (Supabase SQL editor; strong password, kept only in `agents.env`):
   ```sql
   create user agents_app login password '<p>'; grant agents_service to agents_app;
   ```
   On IPv4-only hosts use the **session pooler** URL (`…pooler.supabase.com:5432`, user `agents_app.<project-ref>`).
2. **Hub key** for the worker (free routes only, content tasks allowed):
   ```bash
   ADMIN_DATABASE_URL='<postgres admin URL>' pnpm --filter @academy/llm-hub keys create agents tier-content,tier-free,tier-fast --content
   ```
3. **`agents.env`** on the server: `DATABASE_URL`, `LLM_HUB_API_KEY`, `LLM_HUB_AGENT_SECRET` (= hub `AGENT_SECRET`),
   `NTFY_TOPIC_URL`, `SITE_URL`. `LLM_HUB_URL` is set by compose. Full list: `services/agents/.env.example`.
4. Add `agents` to the environment's `SERVER_PROFILES` and deploy.
5. **Smoke test**: logs show `worker started` with seven schedules; `/admin/agents` → Runs fills within 15 minutes
   (`ops`), sources show `200` after the first `news-fetch`.

## Operating
| Task | How |
|---|---|
| Pause all drafting | `/admin/agents` → Gates → "Pause all pipelines" (runs log `skipped`) |
| Run a pipeline now | `docker compose exec <env>-agents node dist/cli.js news-fetch` (any queue name) |
| Change a schedule | `CRON_*` in `agents.env`, redeploy |
| Brand / campaigns | `/admin/marketing` |

Local development: `docker compose up llm-hub agents` (root `docker-compose.yml`) or `pnpm --filter @academy/agents dev`.

Alerts arrive on the CI ntfy topic: hub not ready, no free route for `tier-content`, a pipeline failing 3 times in a
row, a content plan or marketing brief failing for good, review backlog ≥ 40.
