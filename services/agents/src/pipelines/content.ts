import { combine, critic, deckDeterministic, deckText, quizDeterministic } from "../review.js";
import type { Deps, Outcome } from "../runner.js";
import type { Settings } from "../store.js";

const PER_RUN = 2;           // each draft can take minutes on free models
export const MAX_ATTEMPTS = 3;

/** Course content factory: admin-queued plans -> hub card_deck/quiz -> contract + critic checks -> review queue. */
export async function runContent(deps: Deps, settings: Settings): Promise<Outcome> {
  const remaining = settings.contentDailyCap - (await deps.store.countReviewsToday("content_plan", deps.cfg.tz));
  if (remaining <= 0) return { status: "skipped", stats: { reason: "daily cap reached" } };
  if ((await deps.hub.aliasUsable("tier-content")) === false) return { status: "skipped", stats: { reason: "tier-content has no healthy route (quota/circuits)" } };

  const plans = await deps.store.claimPlans(Math.min(remaining, PER_RUN));
  let drafted = 0, failed = 0, requeued = 0;
  for (const plan of plans) {
    const r = await deps.hub.content(plan.kind, plan.input, `plan:${plan.id}`);
    if (!r.ok) {
      if (r.retryable && plan.attempts < MAX_ATTEMPTS) {
        await deps.store.finishPlan(plan.id, "pending", r.error);
        requeued++;
      } else {
        await deps.store.finishPlan(plan.id, "failed", r.error);
        await deps.alert("content draft failed", `"${plan.title}" failed after ${plan.attempts} attempt(s): ${r.error}`);
        failed++;
      }
      continue;
    }
    const det = plan.kind === "card_deck"
      ? deckDeterministic(r.output)
      : quizDeterministic(r.output, typeof plan.input.count === "number" ? plan.input.count : undefined);
    const c = plan.kind === "card_deck"
      ? await critic(deps.hub, `Review this lesson card deck ("${plan.title}") for factual errors, outdated claims and misleading simplifications for engineers.`, deckText(r.output))
      : await critic(deps.hub, `Verify every answer key and explanation in this quiz ("${plan.title}"). Flag any question whose marked answer is wrong or ambiguous.`, JSON.stringify(r.output));
    await deps.store.insertReview({
      kind: plan.kind, title: plan.title, origin: "content_plan", originId: plan.id, model: r.model,
      idempotencyKey: `plan:${plan.id}:${plan.attempts}`,
      payload: plan.kind === "card_deck" ? { deck: r.output, plan: { input: plan.input, targetLessonId: plan.target_lesson_id } } : { quiz: r.output, plan: { input: plan.input, targetLessonId: plan.target_lesson_id } },
      checks: { ...combine(det, c) },
    });
    await deps.store.finishPlan(plan.id, "drafted");
    drafted++;
  }
  return { status: "succeeded", stats: { claimed: plans.length, drafted, failed, requeued } };
}
