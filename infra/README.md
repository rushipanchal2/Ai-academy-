# infra

Server bootstrap and the per-host stack. Docs: [docs/operations/servers.md](../docs/operations/servers.md).

| Path | What |
|---|---|
| `bootstrap.sh` | one-time root setup for any Ubuntu 22.04/24.04 server (Docker, `deploy` user, swap, firewall, units) |
| `oracle/cloud-init.yaml` | paste into Oracle's "Create instance" to run `bootstrap.sh` on first boot |
| `host/` | host stack: edge Caddy (80/443 for every env), Uptime Kuma, Beszel, Ollama (profile `slm`) |
| `bin/host-up.sh` | idempotent apply of `host/` (bootstrap, systemd and `.github/workflows/infra.yml` call it) |
| `bin/watchdog.sh` + `systemd/` | 5-minute disk/mem/load/container check → ntfy |

Per-environment app stack stays in [`deploy/`](../deploy/compose.yml).
