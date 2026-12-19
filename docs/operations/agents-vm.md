# Always-on AI stack on the Oracle free VM

LLM hub + agents worker on one Oracle Cloud "Always Free" Ampere A1 VM. No inbound ports: everything is outbound
(Supabase, LLM providers, feeds, ntfy). Compose file: `deploy/agents-vm/compose.yml`.

| | |
|---|---|
| VM | Ubuntu 24.04 aarch64, 2 OCPU / 12 GB is plenty (hub ~150 MB, worker ~120 MB); leaves room for Ollama later |
| Cost | ₹0 (Always Free). Pick a home region with A1 capacity; retry creation if "out of capacity" |
| Exposure | none; SSH only. The hub binds 127.0.0.1:4000 for operator scripts |
| Updates | `git pull` a release tag + `docker compose up -d --build` (images build natively on arm64) |

## One-time setup (Rishi)
1. **Create the VM** in the Oracle console (Shape: VM.Standard.A1.Flex, Ubuntu 24.04, your SSH key). Leave the
   default security list (SSH only).
2. **Install Docker**: `curl -fsSL https://get.docker.com | sh && sudo usermod -aG docker ubuntu` (log out and in).
3. **Code**: `sudo mkdir -p /opt/ai-academy && sudo chown ubuntu /opt/ai-academy && git clone https://github.com/rushipanchal2/ai-academy- /opt/ai-academy`
4. **Database users** (Supabase SQL editor, once per project; pick strong passwords, store them only in the VM `.env`):
   ```sql
   create user llm_hub_app login password '<p1>'; grant llm_hub_service to llm_hub_app;
   create user agents_app  login password '<p2>'; grant agents_service  to agents_app;
   ```
   Oracle VMs reach Supabase over IPv4, so use the **session pooler** URL (`…pooler.supabase.com:5432`, user
   `agents_app.<project-ref>`), not `db.<ref>.supabase.co` (IPv6 only).
5. **Hub env**: `cp services/llm-hub/.env.example services/llm-hub/.env`, add the provider keys you have and
   `AGENT_SECRET=$(openssl rand -hex 32)`, `NTFY_TOPIC_URL`.
6. **Start the hub**, then mint the worker's key:
   ```bash
   docker compose -f deploy/agents-vm/compose.yml up -d --build llm-hub
   ADMIN_DATABASE_URL='<postgres admin URL>' pnpm --filter @academy/llm-hub keys create agents tier-content,tier-free,tier-fast --content
   ```
   (Run `keys` from any machine with the repo + Node 22; the plaintext key prints once.)
7. **Worker env**: `cp services/agents/.env.example services/agents/.env`; set `DATABASE_URL`, `LLM_HUB_API_KEY`,
   `LLM_HUB_AGENT_SECRET` (= hub `AGENT_SECRET`), `NTFY_TOPIC_URL`, `SITE_URL`.
8. **Start everything**: `docker compose -f deploy/agents-vm/compose.yml up -d --build`.
9. **Smoke test**: `docker compose -f deploy/agents-vm/compose.yml logs -f agents` shows `worker started` with five
   schedules; `/admin/agents` → Runs fills within 15 minutes (`ops`), sources show `200` after the first `news-fetch`.

## Operating
| Task | How |
|---|---|
| Pause all drafting | `/admin/agents` → Gates → "Pause all pipelines" (worker keeps running, runs log `skipped`) |
| Run a pipeline now | `docker compose -f deploy/agents-vm/compose.yml exec agents node dist/cli.js news-fetch` |
| Change a schedule | `CRON_*` in `services/agents/.env`, then `up -d agents` |
| Upgrade | `git fetch --tags && git checkout <tag> && docker compose -f deploy/agents-vm/compose.yml up -d --build` |
| Local SLM later | run Ollama/llama.cpp on the same VM (pin an exact image tag), set the hub's `OLLAMA_BASE_URL` |

Alerts arrive on the same ntfy topic as CI: hub not ready, no free route for `tier-content`, a pipeline failing 3
times in a row, a content plan failing for good, review backlog ≥ 40.
