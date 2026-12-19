#!/usr/bin/env bash
# Host watchdog (systemd timer, every 5 min). Zero-config baseline that works before any dashboard is set up:
# disk, memory, load, unhealthy/restarting containers -> ntfy. One alert per condition per hour (state in /run).
set -uo pipefail
ENV_FILE=${ENV_FILE:-/opt/ai-academy/host/.env}
get() { grep -E "^$1=" "$ENV_FILE" 2>/dev/null | tail -1 | cut -d= -f2- | sed -e "s/^['\"]//" -e "s/['\"]$//"; }
NTFY_TOPIC_URL=$(get NTFY_TOPIC_URL); NTFY_TOKEN=$(get NTFY_TOKEN)
DISK=$(get WATCH_DISK_PCT); DISK=${DISK:-85}
MEM=$(get WATCH_MEM_PCT); MEM=${MEM:-90}
LOADX=$(get WATCH_LOAD_PER_CPU); LOADX=${LOADX:-2}
STATE=${RUNTIME_DIRECTORY:-/tmp/ai-academy-watchdog}; mkdir -p "$STATE"
HOST=$(hostname)

alert() { # key title message
  local f="$STATE/$1"
  if [ -f "$f" ] && [ $(( $(date +%s) - $(stat -c %Y "$f") )) -lt 3600 ]; then return; fi
  touch "$f"; logger -t ai-academy-watchdog "$2: $3"
  [ -n "$NTFY_TOPIC_URL" ] || return 0
  local auth=(); [ -n "$NTFY_TOKEN" ] && auth=(-H "Authorization: Bearer $NTFY_TOKEN")
  curl -fsS -m 10 "${auth[@]}" -H "Title: [$HOST] $2" -H "Priority: 4" -H "Tags: warning" --data-binary "$3" "$NTFY_TOPIC_URL" >/dev/null || true
}
ok() { rm -f "$STATE/$1"; }

disk=$(df --output=pcent / | tail -1 | tr -dc 0-9)
if [ "$disk" -ge "$DISK" ]; then alert disk "Disk ${disk}%" "Root filesystem ${disk}% full (threshold ${DISK}%). Try: docker system prune -af; journalctl --vacuum-size=200M"; else ok disk; fi

mem=$(awk '/MemTotal/{t=$2}/MemAvailable/{a=$2}END{printf "%d", (t-a)*100/t}' /proc/meminfo)
if [ "$mem" -ge "$MEM" ]; then alert mem "Memory ${mem}%" "Memory ${mem}% used (threshold ${MEM}%). Top: $(ps -eo comm,rss --sort=-rss | sed -n 2,4p | awk '{printf "%s %dMB; ", $1, $2/1024}')"; else ok mem; fi

cpus=$(nproc); load=$(cut -d' ' -f1 /proc/loadavg)
if awk -v l="$load" -v c="$cpus" -v x="$LOADX" 'BEGIN{exit !(l > c*x)}'; then alert load "Load ${load}" "1-min load ${load} on ${cpus} CPUs"; else ok load; fi

bad=$(docker ps --filter health=unhealthy --format '{{.Names}}'; docker ps -a --filter status=restarting --format '{{.Names}}'; docker ps -a --filter status=exited --filter label=com.docker.compose.project --format '{{.Names}} {{.Status}}' | grep -v 'Exited (0)' | cut -d' ' -f1)
bad=$(echo "$bad" | sort -u | tr '\n' ' ' | xargs)
if [ -n "$bad" ]; then alert containers "Containers down" "Unhealthy/restarting/exited: $bad"; else ok containers; fi
