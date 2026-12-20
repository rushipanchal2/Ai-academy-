# ADR 0004: Free Oracle Arm VM as the service host, one edge proxy per host, Beszel + Uptime Kuma for monitoring
- Status: accepted (merged in #18, 2026-12-19); host **parked** 2026-12-20 (no server running; the bootstrap and edge
  design still apply to any future Ubuntu host)
- Context: services (`notifications`, `llm-hub`, the coming `agents` worker) and a small local model must run 24/7
  at ₹0 until production moves to Rishi's own servers. Vercel can't host long-running workers. One operator, phone alerts.

## Decision
- **Host:** Oracle Cloud Always Free Ampere A1 (arm64, now 2 OCPU / 12 GB), Ubuntu 24.04, built by
  `infra/oracle/cloud-init.yaml` → `infra/bootstrap.sh`. The same script builds any Ubuntu VPS, including production.
- **Edge:** one Caddy per *host* (`infra/host`) owns 80/443 and imports per-environment site files written by the
  Deploy workflow. Env stacks publish no ports and join an external `edge` network as `<env>-<service>`.
- **Images:** every `services/*/Dockerfile` is built for amd64 + arm64 on native GitHub runners and merged into one
  manifest. Third-party images are pinned `tag@digest`, and Dependabot bumps them.
- **Monitoring:** Beszel (utilization + thresholds), Uptime Kuma (HTTP checks, status page), a systemd watchdog
  (zero-config ntfy baseline) and a GitHub cron probe (outside-in, catches the VM itself being gone).

## Alternatives considered (and why not)
| Option | Why not |
|---|---|
| Per-environment Caddy (previous `deploy/compose.yml`) | two environments or the monitoring UIs on one box fight over 80/443 |
| Traefik with Docker labels | auto-discovery needs the Docker socket mounted in the public-facing proxy |
| GCP e2-micro / AWS free tier | 1 GB RAM (no SLM), or 12-month trials |
| Fly.io / Render / Railway free | sleep or tiny RAM, no persistent model, vendor-specific config |
| Prometheus + Grafana + node_exporter | ~1 GB RAM and three configs for one host |
| Netdata | heavier, cloud account nudges |
| QEMU cross-builds | 5–10× slower than native arm64 runners, which are free for public repos |

## Consequences
- + ₹0 for always-on services and a private local model. A VM is rebuilt from scratch with two workflow runs.
- + Production uses the same bootstrap, edge and pipeline, so the only difference is which machine it runs on.
- − Single VM, no HA. Oracle may reclaim idle Always Free instances; Ollama keeps RAM above the idle threshold, and
  the uptime workflow pages if the VM disappears.
- − 2 OCPU makes CPU inference slow; tier-local is for private and background work only.
- Revisit when production servers exist (move test services there?) or if Oracle changes the free tier again.
