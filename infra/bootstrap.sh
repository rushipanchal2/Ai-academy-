#!/usr/bin/env bash
# One-time (idempotent) server setup for Ubuntu 22.04/24.04, amd64 or arm64 (Oracle Ampere A1, MilesWeb VPS, any VPS).
# Run as root:  DEPLOY_PUBKEY='ssh-ed25519 AAAA... ci-deploy' bash infra/bootstrap.sh
# Oracle: infra/oracle/cloud-init.yaml runs this on first boot.
# Does: Docker Engine + compose plugin, `deploy` user (docker group, key-only SSH), 2 GB swap, unattended security
# upgrades, Docker log rotation, host firewall 80/443, /opt/ai-academy layout, host stack units + watchdog timer.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "run as root"; exit 1; }
SRC=$(cd "$(dirname "$0")" && pwd)         # .../infra
ROOT=/opt/ai-academy
export DEBIAN_FRONTEND=noninteractive

apt-get update -q
apt-get install -yq ca-certificates curl jq unattended-upgrades
# Docker from Docker's apt repo (not the convenience script piped to sh)
if ! command -v docker >/dev/null; then
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  . /etc/os-release
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu ${VERSION_CODENAME} stable" \
    > /etc/apt/sources.list.d/docker.list
  apt-get update -q
  apt-get install -yq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi
mkdir -p /etc/docker
[ -f /etc/docker/daemon.json ] || cat > /etc/docker/daemon.json <<'JSON'
{ "log-driver": "json-file", "log-opts": { "max-size": "10m", "max-file": "3" }, "live-restore": true }
JSON
systemctl enable --now docker
systemctl restart docker

# Unattended security upgrades (no automatic reboot; the watchdog doesn't cover kernel updates, check monthly)
dpkg-reconfigure -f noninteractive unattended-upgrades

# Swap: 2 GB cushion for npm/ollama spikes on a 12 GB box
if ! swapon --show | grep -q /swapfile; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  sysctl -w vm.swappiness=10 && echo 'vm.swappiness=10' > /etc/sysctl.d/90-swappiness.conf
fi

# deploy user: CI logs in as this user; docker group == root-equivalent, so key-only and nothing else on the box.
id deploy >/dev/null 2>&1 || adduser --disabled-password --gecos "" deploy
usermod -aG docker deploy
install -d -m 700 -o deploy -g deploy /home/deploy/.ssh
if [ -n "${DEPLOY_PUBKEY:-}" ]; then
  touch /home/deploy/.ssh/authorized_keys
  grep -qxF "$DEPLOY_PUBKEY" /home/deploy/.ssh/authorized_keys || echo "$DEPLOY_PUBKEY" >> /home/deploy/.ssh/authorized_keys
  chown deploy:deploy /home/deploy/.ssh/authorized_keys && chmod 600 /home/deploy/.ssh/authorized_keys
fi
cat > /etc/ssh/sshd_config.d/60-ai-academy.conf <<'SSHD'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no
SSHD
systemctl reload ssh 2>/dev/null || systemctl reload sshd 2>/dev/null || true

# Host firewall. Oracle Ubuntu images ship iptables rules that REJECT everything but 22 in INPUT; open 80/443 there.
# (The cloud-side Security List / NSG must allow them too.) Elsewhere use ufw if present.
if [ -f /etc/iptables/rules.v4 ]; then
  for rule in "-p tcp --dport 80" "-p tcp --dport 443" "-p udp --dport 443"; do
    # shellcheck disable=SC2086
    iptables -C INPUT -m state --state NEW $rule -j ACCEPT 2>/dev/null || iptables -I INPUT 5 -m state --state NEW $rule -j ACCEPT
  done
  netfilter-persistent save >/dev/null 2>&1 || iptables-save > /etc/iptables/rules.v4
elif command -v ufw >/dev/null; then
  ufw allow OpenSSH && ufw allow 80/tcp && ufw allow 443 && ufw --force enable
fi

# Layout: /opt/ai-academy/{host,sites,<env>}; deploy owns it so CI never needs root.
install -d -o deploy -g deploy "$ROOT" "$ROOT/host" "$ROOT/host/bin" "$ROOT/sites"
install -m 644 -o deploy -g deploy "$SRC/host/compose.yml" "$SRC/host/Caddyfile" "$SRC/host/monitor.caddy" "$ROOT/host/"
install -m 755 -o deploy -g deploy "$SRC/bin/host-up.sh" "$SRC/bin/watchdog.sh" "$ROOT/host/bin/"
[ -f "$ROOT/host/.env" ] || install -m 600 -o deploy -g deploy "$SRC/host/.env.example" "$ROOT/host/.env"
docker network inspect edge >/dev/null 2>&1 || docker network create edge >/dev/null

install -m 644 "$SRC"/systemd/ai-academy-*.service "$SRC"/systemd/ai-academy-*.timer /etc/systemd/system/
systemctl daemon-reload
systemctl enable ai-academy-host.service
systemctl enable --now ai-academy-watchdog.timer
systemctl restart ai-academy-host.service || echo "host stack failed to start: journalctl -u ai-academy-host"

echo "bootstrap done. Next: docs/operations/servers.md (GitHub secrets, DNS, DEPLOY_SERVER=true)."
