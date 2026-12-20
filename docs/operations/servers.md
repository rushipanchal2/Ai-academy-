# Servers (free tier) and monitoring

> **Parked (2026-12-20):** production and the Oracle VM are on hold. The only deployed environment is **test**
> (Supabase `eavcyvnrwrgkcunjqaxx` + Vercel `ai-academy-sepia`). This page describes the server setup for when a
> server is switched on; nothing here runs today.

Where the always-on services run, how a server is built, and how you see its utilization. Decision record:
[ADR 0004](../adr/0004-free-arm-host-edge-proxy.md).

## What runs where
| Piece | Where | Why |
|---|---|---|
| Postgres, Auth, Storage | Supabase (managed, free) | unchanged; self-hostable later |
| Test web | Vercel Hobby | free, already live; no real payments there |
| Services (`notifications`, `llm-hub`, later `agents`) + Ollama SLM + monitoring | **Oracle Cloud Always Free, Ampere A1 (arm64)** | the only free VM big enough to run 24/7 with a local model |
| Production | Rishi's own servers (MilesWeb / VPS), same bootstrap and pipeline | portability rule |
| Experiments, fine-tunes | Kaggle free GPUs | not a server: notebooks only |

Oracle free Arm is now **2 OCPU / 12 GB** per tenancy (Oracle halved it from 4/24 in 2026; check the
[Always Free page](https://docs.oracle.com/en-us/iaas/Content/FreeTier/resourceref.htm) before sizing), 200 GB block storage
in the home region, and 10 TB/month egress.

```mermaid
flowchart LR
  user[Browser / Vercel web] -->|443| edge
  subgraph vm[Oracle A1 VM: 2 OCPU, 12 GB, arm64]
    edge[edge Caddy: TLS for every hostname]
    subgraph host[host stack: infra/host]
      kuma[Uptime Kuma]
      beszel[Beszel hub]
      agent[Beszel agent]
      ollama[Ollama qwen3:4b]
    end
    subgraph env[env stack: deploy/compose.yml, per environment]
      hub[llm-hub]
      agents[agents worker]
      notif[notifications]
      web[web, profile web]
    end
    wd[systemd watchdog timer]
  end
  edge --> hub & kuma & beszel & web
  hub --> ollama
  agents --> hub
  agent --> beszel
  hub & notif & agents -->|session pooler, IPv4| supa[(Supabase)]
  wd -->|ntfy| phone[Phone]
  beszel -->|ntfy| phone
  kuma -->|ntfy| phone
  gh[GitHub Actions: uptime.yml every 15 min] -->|probe| edge
  gh -->|ntfy if down| phone
```

### Layout on a server
```
/opt/ai-academy/
  host/   compose.yml Caddyfile monitor.caddy .env bin/{host-up.sh,watchdog.sh}   <- infra/ (Infra workflow)
  sites/  test.caddy production.caddy                                             <- rendered by _deploy.yml
  test/   compose.yml .env llm-hub.env                                            <- deploy/ (Deploy workflow)
```
One edge Caddy per host owns 80/443 and imports `sites/*.caddy`, so several environments (and the monitoring UIs)
share a box without port juggling. App containers never publish ports; they join the external `edge` network as
`<env>-<service>` (`test-llm-hub:4000`, `test-notifications:8081`, `test-web:3000`).

### Memory budget (12 GB)
| Container | Limit | Note |
|---|---|---|
| ollama | 6 GB (`OLLAMA_MEM_LIMIT`) | qwen3:4b q4 ≈ 3 GB resident + nomic-embed; `qwen2.5-coder:7b` (~5 GB) only if alone |
| llm-hub | 512 MB | stateless, read-only rootfs |
| agents (profile `agents`) | 384 MB | single replica, outbound only |
| notifications | 256 MB | |
| web (only with profile `web`) | 1 GB | off while test web is on Vercel |
| uptime-kuma, beszel, caddy, agent | ~1 GB together | |
| OS + Docker + 2 GB swap | rest | |

CPU-only inference on 2 Ampere cores is slow (a few tokens/s). It's for `tier-private` / `tier-local` and background
work, not interactive chat.

## Monitoring
| Layer | Tool | Catches | Alert |
|---|---|---|---|
| Utilization dashboard | **Beszel** (hub + agent) at `https://METRICS_DOMAIN` | CPU, RAM, disk, network, per-container usage, history | Beszel alert rules → ntfy |
| Service checks + status page | **Uptime Kuma** at `https://STATUS_DOMAIN` | `/health`/`/ready` of each service, TLS expiry | Kuma → ntfy |
| Zero-config baseline | `infra/bin/watchdog.sh` (systemd timer, 5 min) | disk ≥ 85%, mem ≥ 90%, load > 2×CPUs, unhealthy/restarting/exited containers | ntfy, once per condition per hour |
| Outside-in | `.github/workflows/uptime.yml` (every 15 min) | the whole VM being gone (reclaimed, stopped, network) | ntfy priority 5 |

Why these: Beszel is one ~20 MB Go binary per side with alerting built in. Prometheus + Grafana + node_exporter is
~1 GB RAM and three configs for one host. Netdata is heavier and cloud-oriented. Kuma covers HTTP checks, which
Beszel doesn't do. The GitHub cron exists because every on-box monitor dies with the box.

Access: the UIs go public only once `MONITOR_PASSWORD` is set. Kuma sits behind Caddy basic auth (user
`MONITOR_USER`) plus its own login. Beszel uses its own login only, because its UI sends its own `Authorization`
header and basic auth would reject it. The Beszel admin (`MONITOR_EMAIL` / `MONITOR_PASSWORD`) is created at first
start, so its setup page is never open. `host-up.sh` then uses that login on the local API to register the agent,
which needs no token copying. Without a password, use a tunnel: `ssh -L 8090:127.0.0.1:8090 ubuntu@<ip>`.

## Set up the Oracle VM (one time, about 30 minutes)
You sign in and click; nothing here needs a password in chat or in the repo.

1. **Account.** Sign up at `cloud.oracle.com` (card check, no charge). Pick the **home region** carefully, because
   it can't be changed and Always Free compute exists only there. A1 capacity is often exhausted in Mumbai; Hyderabad
   or another nearby region may work better.
2. **Optional but recommended: upgrade to Pay As You Go** (Billing → Upgrade). Always Free resources stay free,
   and "Out of host capacity" errors are rarer. Set Billing → Budgets → a ₹100 alert to catch accidental paid shapes.
   Oracle's page doesn't exempt PAYG from idle reclamation, so the stack is built not to look idle (see Risks).
3. **Network.** Networking → VCN wizard → "Create VCN with Internet Connectivity". Then open the public subnet's
   Default Security List and add ingress rules from `0.0.0.0/0`: TCP 80, TCP 443, UDP 443.
4. **Deploy key** (on your laptop): `ssh-keygen -t ed25519 -N '' -C ci-deploy-test -f ~/.ssh/academy_test_deploy`.
   Copy the **public** key: `cat ~/.ssh/academy_test_deploy.pub`.
5. **Instance.** Compute → Instances → Create:
   - Image: Canonical **Ubuntu 24.04**. Shape: **VM.Standard.A1.Flex**, 2 OCPU, 12 GB.
   - SSH keys: your personal public key (this logs in as `ubuntu`, for you; CI uses `deploy`).
   - Boot volume: 100 GB (the free pool is 200 GB).
   - Advanced options → Management → paste [`infra/oracle/cloud-init.yaml`](../../infra/oracle/cloud-init.yaml),
     replacing `REPLACE_WITH_CI_DEPLOY_PUBLIC_KEY` with the key from step 4.
   - "Out of capacity" → try another availability domain, or retry later.
6. **Verify** (about 5 minutes after boot): `ssh ubuntu@<ip> 'sudo tail -3 /var/log/cloud-init-output.log'` ends with
   `bootstrap done`. Note the public IP. It survives reboots, but stop/start can change it, so make it reserved if you
   plan to stop the VM.
7. **Hostnames.** No domain yet? Use sslip.io, which resolves `*.<a-b-c-d>.sslip.io` to `a.b.c.d`. Example for IP
   `140.238.1.2`: `hub.140-238-1-2.sslip.io`, `status.140-238-1-2.sslip.io`, `metrics.140-238-1-2.sslip.io`. Caddy gets
   Let's Encrypt certificates for them. Switch to your own domain later by changing the variables.
8. **GitHub → environment `test`.** Secrets: `SSH_HOST` (IP), `SSH_USER=deploy`,
   `SSH_KEY` (`gh secret set SSH_KEY --env test < ~/.ssh/academy_test_deploy`), `SSH_KNOWN_HOSTS`
   (`ssh-keyscan -t ed25519 <ip>`), `MONITOR_PASSWORD`. Variables: `DEPLOY_SERVER=true`, `MANAGE_HOST=true`,
   `SERVER_PROFILES=llm,agents`, `HUB_DOMAIN`, `STATUS_DOMAIN`, `METRICS_DOMAIN`, `MONITOR_EMAIL`, `HOST_PROFILES=slm`.
   Repository variable: `UPTIME_URLS="https://<HUB_DOMAIN>/health"` (add `https://<STATUS_DOMAIN>` if you like).
   `SERVER_ARCH=arm64` (repository variable) matters only if this server also runs `web`.
   Full tables: [Deploy pipeline](../deploy.md#server-and-monitoring-variables).
9. **Service secrets on the server** (never in GitHub): `ssh ubuntu@<ip>`, then for each of `llm-hub` and `agents`:
   `sudo -u deploy install -m 600 /dev/null /opt/ai-academy/test/<name>.env` and fill it per
   `services/<name>/.env.example` (agents also needs a hub key, see [Agents worker](agents-vm.md)). Use the Supabase **session pooler** URI for `DATABASE_URL`, with user
   `llm_hub_app.<ref>`. The VM has no IPv6 and `db.<ref>.supabase.co` is IPv6-only.
10. **Roll out.** Actions → Infra → Run (test), then Actions → Deploy → Run. Open `https://<METRICS_DOMAIN>` and sign
    in with `MONITOR_EMAIL`; the VM appears by itself. Then open `https://<STATUS_DOMAIN>` (basic auth `admin` + the
    same password) and create the Kuma admin.
11. **Alerts.**
    - Beszel → Settings → Notifications: `ntfy://ntfy.sh/<topic>`, then the bell on the system: CPU > 85% for 10 min,
      memory > 85%, disk > 80%.
    - Kuma → Settings → Notifications → ntfy (same topic). Add HTTP monitors: `http://test-llm-hub:4000/ready`,
      `http://test-notifications:8081/health`, `http://test-agents:8083/ready`, `http://ollama:11434/api/version`.

Any other Ubuntu VPS (MilesWeb, Hetzner…): `sudo DEPLOY_PUBKEY='<pub>' bash infra/bootstrap.sh` from a checkout of
this repo, then steps 7–11.

## Risks and limits
| Risk | Mitigation |
|---|---|
| **Idle reclamation**: Oracle may reclaim an A1 instance when, over 7 days, CPU p95, network *and* memory are all < 20% | Ollama keeps a model resident (`OLLAMA_KEEP_ALIVE=-1`), which holds RAM well above 20%. The uptime workflow pages if the VM disappears. Upgrading to PAYG is the extra safeguard. |
| A1 capacity / account lock | Everything is in the repo: a replacement VM (any provider) is cloud-init or `bootstrap.sh` plus one Infra and one Deploy run |
| Single VM, no HA | Acceptable for test and agents. Production gets its own server via the same pipeline |
| arm64 only | Service images are built multi-arch on native runners (`ubuntu-24.04-arm`). `web` builds on `SERVER_ARCH` |
| `docker` group = root | `deploy` is key-only, used by CI alone; password SSH and root login are disabled by `bootstrap.sh` |
| Monitoring password in `host/.env` | File mode 600 on the server. Beszel reads it only on first start; rotate in the Beszel UI and in the GitHub secret |
