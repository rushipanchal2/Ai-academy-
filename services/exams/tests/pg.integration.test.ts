/**
 * Real-Postgres integration: concurrent graders never double-grade, and racing submits finalise once.
 * Runs only when EXAMS_TEST_DATABASE_URL points at a DB with migrations + seed applied (supabase/tests/run.sh)
 * and a LOGIN user in role exams_service, e.g.:
 *   create role exams_app login password 'x' in role exams_service;
 *   EXAMS_TEST_DATABASE_URL=postgresql://exams_app:x@localhost:5432/academy pnpm --filter @academy/exams test
 */
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { PgExamsRepo } from "../src/repo.js";
import { tick } from "../src/worker.js";
import type { Llm } from "../src/grader.js";

const url = process.env.EXAMS_TEST_DATABASE_URL;
const FREE_COURSE = "20000000-0000-4000-8000-000000000001";

describe.skipIf(!url)("exams against Postgres", () => {
  const pool = new pg.Pool({ connectionString: url, max: 6 });
  const admin = new pg.Pool({ connectionString: (url ?? "").replace(/\/\/[^@]+@/, "//postgres@"), max: 6 });
  afterAll(async () => { await pool.end(); await admin.end(); });

  /** Runs SQL as an authenticated user (same GUCs PostgREST sets). */
  async function asUser<T>(uid: string, sql: string, params: unknown[] = []): Promise<T> {
    const c = await admin.connect();
    try {
      await c.query("begin");
      await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: uid, role: "authenticated" })]);
      await c.query("set local role authenticated");
      const r = await c.query(sql, params);
      await c.query("commit");
      return r.rows[0] as T;
    } catch (e) {
      await c.query("rollback");
      throw e;
    } finally {
      c.release();
    }
  }

  async function setup(nLearners: number, tag = randomUUID().slice(0, 8)) {
    const staff = randomUUID();
    await admin.query("insert into auth.users (id, email) values ($1, $2)", [staff, `staff-${staff}@it.test`]);
    await admin.query("insert into public.user_roles (user_id, role) values ($1, 'admin')", [staff]);
    const { id: exam } = await asUser<{ id: string }>(staff,
      "select public.staff_exam_save(null, $1, $2) as id", [FREE_COURSE, { title: "IT exam", duration_minutes: 30, max_attempts: 3 }]);
    await asUser(staff, "select public.staff_exam_set_questions($1, $2)", [exam, JSON.stringify([
      { kind: "single", prompt: "Pick a", options: [{ id: "a", text: "A" }, { id: "b", text: "B" }], correct_option_ids: ["a"] },
      { kind: "descriptive", prompt: "Explain", points: 4, rubric: "Explains it clearly and correctly." },
    ])]);
    await asUser(staff, "select public.staff_exam_set_status($1, 'published')", [exam]);
    const learners: { uid: string; attempt: string }[] = [];
    for (let i = 0; i < nLearners; i++) {
      const uid = randomUUID();
      await admin.query("insert into auth.users (id, email) values ($1, $2)", [uid, `l-${uid}@it.test`]);
      await admin.query("insert into public.enrollments (user_id, course_id, source) values ($1, $2, 'free')", [uid, FREE_COURSE]);
      const { id: attempt } = await asUser<{ id: string }>(uid, "select public.exam_start($1, $2) as id", [exam, randomUUID()]);
      const qs = await asUser<{ q: { questions: { id: string; kind: string }[] } }>(uid, "select public.exam_attempt($1) as q", [attempt]);
      for (const q of qs.q.questions) {
        await asUser(uid, "select public.exam_save_answer($1, $2, $3)", [attempt, q.id, JSON.stringify(q.kind === "single" ? ["a"] : `${tag} answer ${i}`)]);
      }
      learners.push({ uid, attempt });
    }
    return { exam, learners };
  }

  it("racing submits (double click + auto-submit) finalise exactly once", async () => {
    const { learners } = await setup(1);
    const { uid, attempt } = learners[0]!;
    const results = await Promise.all(Array.from({ length: 5 }, () =>
      asUser<{ r: { replayed: boolean; attempt: { status: string; score: number } } }>(uid, "select public.exam_submit($1) as r", [attempt])));
    expect(results.filter((x) => !x.r.replayed)).toHaveLength(1);
    expect(new Set(results.map((x) => x.r.attempt.score))).toEqual(new Set([1]));
    const { rows } = await admin.query("select count(*)::int as n from exams.answers where attempt_id = $1 and grade_status = 'queued'", [attempt]);
    expect(rows[0].n).toBe(1);
  });

  it("concurrent graders grade every answer exactly once", async () => {
    const { exam, learners } = await setup(6, "race");
    await Promise.all(learners.map((l) => asUser(l.uid, "select public.exam_submit($1)", [l.attempt])));
    const calls: string[] = [];
    const llm: Llm = async ({ messages }) => {
      const m = messages[1]!.content.match(/race answer \d+/);
      if (m) calls.push(m[0]);
      await new Promise((r) => setTimeout(r, 20));
      return { content: '{"points":3,"confidence":0.9,"feedback":"Clear."}', model: "fake/model" };
    };
    const repo = new PgExamsRepo(pool);
    const run = () => tick({ repo, llm, models: { text: "t", code: "c" }, batch: 2, maxTries: 5, log: () => {} });
    for (let i = 0; i < 4; i++) await Promise.all([run(), run(), run()]);
    expect(calls.sort()).toEqual(learners.map((_, i) => `race answer ${i}`).sort());
    const { rows } = await admin.query(
      "select status, score, passed from exams.attempts where exam_id = $1 and not is_preview", [exam]);
    expect(rows).toHaveLength(6);
    for (const r of rows) expect(r).toMatchObject({ status: "graded", score: 4, passed: true });
    const mail = await admin.query("select count(*)::int as n from notify.outbox where idempotency_key = any($1)",
      [learners.map((l) => `exam-graded:${l.attempt}`)]);
    expect(mail.rows[0].n).toBe(6);
  });
});
