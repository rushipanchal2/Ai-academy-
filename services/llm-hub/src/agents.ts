import type { Router } from "./router.js";
import type { HubStore } from "./store.js";

/**
 * SRE agents, triggered by a scheduler (GitHub Actions cron / systemd timer) via /internal/agent/*.
 * Deterministic code, no LLM in the loop: they only flip circuit state and prune data.
 */

/** Probe each configured chat model with a 4-token prompt, skipping ones that served real traffic in the last 30 min. */
export async function probe(router: Router, store: HubStore, opts: { now?: number; freshMs?: number } = {}) {
  const now = opts.now ?? Date.now();
  const freshMs = opts.freshMs ?? 30 * 60_000;
  const results: Array<{ target: string; ok: boolean; status: number; ms: number; skipped?: string }> = [];
  const seen = new Set<string>();
  for (const alias of router.catalog.aliases.values()) {
    if (alias.kind !== "chat") continue;
    for (const t of router.catalog.chain(alias.name)) {
      if (seen.has(t.id)) continue;
      seen.add(t.id);
      const b = router.breakers.get(t.id);
      if (b.lastSuccessAt && now - b.lastSuccessAt < freshMs) { results.push({ target: t.id, ok: true, status: 200, ms: b.ewmaMs ?? 0, skipped: "recent_traffic" }); continue; }
      if (b.state === "open" && b.cooldownUntil > now) { results.push({ target: t.id, ok: false, status: 0, ms: 0, skipped: "cooling_down" }); continue; }
      // Route through a one-model chain so probes obey the same quota counters and breaker updates as traffic.
      const started = Date.now();
      const r = await router.chatTarget(t.id, { model: t.id, messages: [{ role: "user", content: "Reply with OK" }], max_tokens: 4, temperature: 0 });
      const ms = Date.now() - started;
      results.push({ target: t.id, ok: r.ok, status: r.ok ? 200 : r.status, ms });
      await store.insertProbe({ targetId: t.id, ok: r.ok, status: r.ok ? 200 : r.status, latencyMs: ms, error: r.ok ? undefined : r.error });
    }
  }
  await store.agentAction("probe", "probe_run", { probed: results.filter((r) => !r.skipped).length, failed: results.filter((r) => !r.ok && !r.skipped).map((r) => r.target) });
  return results;
}

/** Half-open expired circuits, prune telemetry, and report aliases that currently have no usable route. */
export async function heal(router: Router, store: HubStore, retentionDays: number) {
  const reopened = await store.halfOpenExpired();
  const pruned = await store.prune(retentionDays);
  await router.hydrate();
  const unhealthy: Array<{ alias: string; configured: number }> = [];
  for (const alias of router.catalog.aliases.values()) {
    const configured = router.catalog.chain(alias.name);
    const usable = configured.filter((t) => router.breakers.available(t.id));
    if (configured.length > 0 && usable.length === 0) unhealthy.push({ alias: alias.name, configured: configured.length });
  }
  await store.agentAction("heal", "heal_run", { reopened, pruned, unhealthy });
  return { reopened, pruned, unhealthy };
}
