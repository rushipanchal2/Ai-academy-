#!/usr/bin/env bash
# Bring the host stack (infra/host) to the state described by /opt/ai-academy/host/.env. Idempotent; run by
# bootstrap.sh, .github/workflows/infra.yml and the ai-academy-host systemd unit.
set -euo pipefail
ROOT=${ROOT:-/opt/ai-academy}
HOST_DIR=$ROOT/host
cd "$HOST_DIR"
[ -f .env ] || { echo "missing $HOST_DIR/.env (copy .env.example)"; exit 1; }

env_get() { # read KEY from .env without sourcing it (values may contain $)
  local v; v=$(grep -E "^$1=" .env | tail -1 | cut -d= -f2-) || true
  v=${v#\'}; v=${v%\'}; v=${v#\"}; v=${v%\"}; printf '%s' "$v"
}

docker network inspect edge >/dev/null 2>&1 || docker network create edge >/dev/null
mkdir -p "$ROOT/sites" enabled beszel_socket

# Monitoring UIs are published only with basic auth configured.
if [ -n "$(env_get MONITOR_PASSWORD_HASH)" ] && [ -n "$(env_get STATUS_DOMAIN)" ] && [ -n "$(env_get METRICS_DOMAIN)" ]; then
  cp monitor.caddy enabled/monitor.caddy
else
  rm -f enabled/monitor.caddy
  echo "monitoring UIs not published (set STATUS_DOMAIN, METRICS_DOMAIN, MONITOR_PASSWORD_HASH); use: ssh -L 8090:127.0.0.1:8090 <host>"
fi

# Beszel agent credentials: explicit values win; else ask the local hub (seeded admin) for its key + a universal token.
beszel_agent_env() {
  if [ -n "$(env_get BESZEL_AGENT_TOKEN)" ] && [ -n "$(env_get BESZEL_AGENT_KEY)" ]; then
    (umask 077; printf 'TOKEN=%s\nKEY=%s\n' "$(env_get BESZEL_AGENT_TOKEN)" "$(env_get BESZEL_AGENT_KEY)" > beszel-agent.env)
    return
  fi
  [ -s beszel-agent.env ] && return
  local email pw api=http://127.0.0.1:8090 tok key ut
  email=$(env_get MONITOR_EMAIL); pw=$(env_get MONITOR_PASSWORD)
  [ -n "$email" ] && [ -n "$pw" ] || { echo "beszel agent: set MONITOR_EMAIL/MONITOR_PASSWORD (or BESZEL_AGENT_TOKEN/KEY)"; return; }
  for _ in $(seq 1 20); do curl -fsS "$api/api/health" >/dev/null 2>&1 && break; sleep 2; done
  tok=$(jq -n --arg i "$email" --arg p "$pw" '{identity:$i,password:$p}' |
        curl -fsS "$api/api/collections/users/auth-with-password" -H 'content-type: application/json' -d @- | jq -r .token) || tok=
  [ -n "$tok" ] || { echo "beszel agent: hub login failed (password changed in the UI? set BESZEL_AGENT_TOKEN/KEY)"; return; }
  key=$(curl -fsS -H "Authorization: $tok" "$api/api/beszel/getkey" | jq -r .key)
  ut=$(curl -fsS -H "Authorization: $tok" "$api/api/beszel/universal-token?enable=1&permanent=1" | jq -r .token)
  [ -n "$key" ] && [ -n "$ut" ] && (umask 077; printf 'TOKEN=%s\nKEY=%s\n' "$ut" "$key" > beszel-agent.env) && echo "beszel agent: registered"
}

export COMPOSE_PROFILES
COMPOSE_PROFILES=$(env_get HOST_PROFILES | tr ' ' ',')
docker compose pull --quiet
docker compose up -d --remove-orphans
beszel_agent_env
if [ -s beszel-agent.env ]; then
  COMPOSE_PROFILES="${COMPOSE_PROFILES:+$COMPOSE_PROFILES,}metrics"
  docker compose up -d beszel-agent
fi
echo "host profiles: ${COMPOSE_PROFILES:-<none>}"
for _ in $(seq 1 15); do  # admin API needs a moment after (re)create
  docker exec edge caddy reload --config /etc/caddy/Caddyfile >/dev/null 2>&1 && break
  sleep 2
done

if [[ ",$COMPOSE_PROFILES," == *",slm,"* ]]; then
  for m in $(env_get OLLAMA_MODELS); do
    if docker compose exec -T ollama ollama pull "$m" >/dev/null; then echo "ollama: $m ready"; else echo "ollama: pull $m FAILED"; fi
  done
fi
docker image prune -f >/dev/null
docker compose ps --format 'table {{.Service}}\t{{.Status}}'
