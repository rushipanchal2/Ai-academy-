import type { Alerter } from "./alerts.js";
import type { Hub } from "./hub.js";
import type { Settings, Store } from "./store.js";

export type Deps = {
  store: Store;
  hub: Hub;
  alert: Alerter;
  fetchImpl: typeof fetch;
  cfg: { userAgent: string; tz: string; siteUrl: string };
  now?: () => number;
};
export type Outcome = { status: "succeeded" | "skipped"; stats: Record<string, unknown> };
export type Pipeline = (deps: Deps, settings: Settings) => Promise<Outcome>;

/**
 * Every pipeline run is logged to agent_runs (the admin "Runs" table) and honours the global pause switch.
 * Three failures in a row page the operator via ntfy. Errors are rethrown so pg-boss records/retries the job.
 */
export async function runLogged(deps: Deps, name: string, jobId: string | null, fn: Pipeline): Promise<Outcome> {
  const runId = await deps.store.startRun(name, jobId);
  const started = Date.now();
  try {
    const settings = await deps.store.settings();
    const out = settings.paused && name !== "ops" ? { status: "skipped" as const, stats: { reason: "paused" } } : await fn(deps, settings);
    const stats = { ...out.stats, ms: Date.now() - started };
    await deps.store.finishRun(runId, out.status, stats);
    console.log(JSON.stringify({ level: "info", msg: "run", pipeline: name, status: out.status, ...stats }));
    return out;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await deps.store.finishRun(runId, "failed", { ms: Date.now() - started }, msg).catch(() => undefined);
    console.error(JSON.stringify({ level: "error", msg: "run_failed", pipeline: name, err: msg }));
    if ((await deps.store.recentFailures(name, 3).catch(() => 0)) >= 3) {
      await deps.alert(`${name} failing`, `Last 3 runs of ${name} failed. Latest: ${msg}`, "high");
    }
    throw e;
  }
}
