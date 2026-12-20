import type { Pool } from "pg";
import type { QuestionKind } from "@academy/shared/exams";

/** One claimed answer. Deliberately anonymous: no user id, name or email ever reaches the grader. */
export type GradingJob = {
  answer_id: string; attempt_id: string; kind: QuestionKind; prompt: string; rubric: string | null;
  reference_answer: string | null; language: string | null; max_points: number; response: string; tries: number;
};
export type Grade = { points: number; feedback: string; model: string; confidence: number; needsReview: boolean };
export type QueueDepth = { queued: number; leased: number; oldest: string | null };

export interface ExamsRepo {
  claim(limit: number, leaseSeconds: number): Promise<GradingJob[]>;
  record(answerId: string, g: Grade): Promise<boolean>;
  fail(answerId: string, error: string, maxTries: number): Promise<void>;
  expireOverdue(): Promise<number>;
  depth(): Promise<QueueDepth>;
}

/** All access goes through SECURITY DEFINER functions; exams_service has no table grants. */
export class PgExamsRepo implements ExamsRepo {
  constructor(private pool: Pool) {}
  async claim(limit: number, leaseSeconds: number) {
    const r = await this.pool.query<GradingJob>("select * from exams.claim_grading($1, $2)", [limit, leaseSeconds]);
    return r.rows;
  }
  async record(answerId: string, g: Grade) {
    const r = await this.pool.query<{ ok: boolean }>("select exams.record_grade($1, $2, $3, $4, $5, $6) as ok",
      [answerId, Math.round(g.points), g.feedback, g.model, g.confidence, g.needsReview]);
    return r.rows[0]?.ok ?? false;
  }
  async fail(answerId: string, error: string, maxTries: number) {
    await this.pool.query("select exams.grading_failed($1, $2, $3)", [answerId, error.slice(0, 1000), maxTries]);
  }
  async expireOverdue() {
    const r = await this.pool.query<{ n: number }>("select exams.expire_overdue(200) as n");
    return r.rows[0]?.n ?? 0;
  }
  async depth() {
    const r = await this.pool.query<{ queued: string; leased: string; oldest: string | null }>("select * from exams.queue_depth()");
    const row = r.rows[0];
    return { queued: Number(row?.queued ?? 0), leased: Number(row?.leased ?? 0), oldest: row?.oldest ?? null };
  }
}
