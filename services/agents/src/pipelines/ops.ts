import type { Deps, Outcome } from "../runner.js";

export const BACKLOG_ALERT = 40;

/** Housekeeping + health: recover stranded work, prune logs, page on hub outage or a review backlog. */
export async function runOps(deps: Deps): Promise<Outcome> {
  const hk = await deps.store.housekeeping(false);
  const hubReady = await deps.hub.health();
  const content = await deps.hub.aliasUsable("tier-content");
  const pending = await deps.store.pendingReviews();
  if (!hubReady) await deps.alert("LLM hub not ready", "The agents worker cannot reach the hub /ready endpoint. Drafting is paused until it recovers.", "high");
  else if (content === false) await deps.alert("No free LLM route", "tier-content has no healthy route: every provider is out of quota or cooling down.");
  if (pending >= BACKLOG_ALERT) await deps.alert("Review queue backlog", `${pending} drafts are waiting for review in /admin/agents.`);
  return { status: "succeeded", stats: { ...hk, hubReady, tierContentUsable: content, pendingReviews: pending } };
}
