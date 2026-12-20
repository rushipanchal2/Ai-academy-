import type { ExamsRepo } from "./repo.js";
import { gradeOne, type Llm } from "./grader.js";

export type TickResult = { expired: number; claimed: number; graded: number; failed: number };
export type Log = (level: "info" | "warn" | "error", msg: string, extra?: Record<string, unknown>) => void;

/**
 * One pass: close overdue attempts, then grade a batch of queued answers. Safe to run from many processes at
 * once (SKIP LOCKED claims + leases), so the container loop, the web's post-submit kick and a manual run can overlap.
 * Without an LLM it only expires attempts: answers stay queued for staff (no tries are burned).
 */
export async function tick(d: {
  repo: ExamsRepo; llm: Llm | null; models: { text: string; code: string }; batch: number; maxTries: number; log: Log;
}): Promise<TickResult> {
  const out: TickResult = { expired: await d.repo.expireOverdue(), claimed: 0, graded: 0, failed: 0 };
  if (!d.llm) return out;
  const llm = d.llm;
  const jobs = await d.repo.claim(d.batch, 180);
  out.claimed = jobs.length;
  await Promise.all(jobs.map(async (job) => {
    try {
      const g = await gradeOne(job, llm, d.models);
      if (await d.repo.record(job.answer_id, g)) out.graded++;
      d.log("info", "graded", { answer: job.answer_id, kind: job.kind, model: g.model, review: g.needsReview });
    } catch (e) {
      out.failed++;
      const msg = (e as Error).message;
      d.log("warn", "grading failed", { answer: job.answer_id, try: job.tries, error: msg });
      await d.repo.fail(job.answer_id, msg, d.maxTries).catch((err) => d.log("error", "could not record failure", { error: String(err) }));
    }
  }));
  return out;
}
