import { z } from "zod";

/**
 * Exam engine contracts (Phase 4). Owned by services/exams; used by apps/web (admin editor, runner) and the grader.
 * The database re-checks every rule here (CHECK constraints + RPC validation); these schemas give early, readable errors.
 */
export const QUESTION_KINDS = ["single", "multi", "short", "descriptive", "code"] as const;
export type QuestionKind = (typeof QUESTION_KINDS)[number];
export const CODE_LANGUAGES = ["python", "javascript", "typescript", "sql", "java", "cpp", "go", "bash", "other"] as const;
export const PROCTOR_EVENTS = ["blur", "hidden", "paste", "copy", "fullscreen_exit", "context_menu"] as const;
export const REVEAL_POLICIES = ["never", "after_submit", "after_close"] as const;

/** Kinds scored by the LLM grader; the rest are scored in SQL at submit. */
export const isSubjective = (k: QuestionKind) => k === "descriptive" || k === "code";

const optionId = z.string().regex(/^[a-z0-9_-]{1,16}$/i, "option ids: 1-16 letters, digits, - or _");
const option = z.object({ id: optionId, text: z.string().trim().min(1).max(500) });
const base = {
  prompt: z.string().trim().min(1).max(5000),
  points: z.number().int().min(1).max(100).default(1),
  explanation: z.string().max(2000).optional(),
};

const choice = (kind: "single" | "multi") =>
  z.object({ kind: z.literal(kind), ...base, options: z.array(option).min(2).max(8), correct_option_ids: z.array(optionId).min(1).max(8) })
    .superRefine((q, ctx) => {
      const ids = new Set(q.options.map((o) => o.id));
      if (ids.size !== q.options.length) ctx.addIssue({ code: "custom", path: ["options"], message: "option ids must be unique" });
      for (const c of q.correct_option_ids) {
        if (!ids.has(c)) ctx.addIssue({ code: "custom", path: ["correct_option_ids"], message: `"${c}" is not an option id` });
      }
      if (kind === "single" && q.correct_option_ids.length !== 1) {
        ctx.addIssue({ code: "custom", path: ["correct_option_ids"], message: "single-choice needs exactly one correct option" });
      }
    });

export const questionDef = z.discriminatedUnion("kind", [
  choice("single"),
  choice("multi"),
  z.object({ kind: z.literal("short"), ...base, accepted_answers: z.array(z.string().trim().min(1).max(200)).min(1).max(20) }),
  z.object({ kind: z.literal("descriptive"), ...base, rubric: z.string().trim().min(10).max(5000), reference_answer: z.string().max(20000).optional() }),
  z.object({
    kind: z.literal("code"), ...base, language: z.enum(CODE_LANGUAGES), rubric: z.string().trim().min(10).max(5000),
    reference_answer: z.string().max(20000).optional(), starter_code: z.string().max(20000).optional(),
  }),
]);
export type QuestionDef = z.infer<typeof questionDef>;
export const questionSet = z.array(questionDef).min(1).max(200);

const optionalInt = (min: number, max: number) =>
  z.preprocess((v) => (v === "" || v === null || v === undefined ? null : v), z.coerce.number().int().min(min).max(max).nullable());
const boolish = z.preprocess(
  (v) => (v === true || v === "true" || v === "on" ? true : v === false || v === "false" || v === "" || v == null ? false : v),
  z.boolean(),
);
const optionalDate = z.preprocess((v) => (v === "" || v == null ? null : v), z.iso.datetime({ offset: true }).nullable());

export const examSettings = z.object({
  title: z.string().trim().min(3).max(160),
  description_md: z.string().max(20000).optional().default(""),
  duration_minutes: optionalInt(1, 600),          // null = untimed (take-home assignment)
  pass_pct: z.coerce.number().int().min(0).max(100).default(60),
  max_attempts: optionalInt(1, 50),               // null = unlimited
  shuffle_questions: boolish,                     // form checkbox: missing = false
  shuffle_options: boolish,
  reveal: z.enum(REVEAL_POLICIES).default("after_submit"),
  opens_at: optionalDate,
  closes_at: optionalDate,
  flag_threshold: z.coerce.number().int().min(1).max(100).default(3),
}).superRefine((s, ctx) => {
  if (s.opens_at && s.closes_at && new Date(s.closes_at) <= new Date(s.opens_at)) {
    ctx.addIssue({ code: "custom", path: ["closes_at"], message: "must be after the opening time" });
  }
  if (s.reveal === "after_close" && !s.closes_at) {
    ctx.addIssue({ code: "custom", path: ["reveal"], message: "needs a closing time" });
  }
});
export type ExamSettings = z.infer<typeof examSettings>;

/** A learner's response: option ids for single/multi, text for the rest. */
export const responseValue = z.union([z.array(optionId).max(8), z.string().max(50_000), z.null()]);

// ---------------------------------------------------------------------------------------------------------------
// LLM grading
// ---------------------------------------------------------------------------------------------------------------

/** What the grader model must return (JSON mode). Points are clamped again in SQL. */
export const gradeVerdict = z.object({
  points: z.number().min(0),
  confidence: z.number().min(0).max(1),
  feedback: z.string().trim().min(1).max(2000),
  /** Model's own signal that the answer tries to manipulate grading, is off-topic, or can't be judged. */
  needs_review: z.boolean().default(false),
});
export type GradeVerdict = z.infer<typeof gradeVerdict>;

/** Below this the grade is kept as a suggestion and the answer goes to staff review. */
export const REVIEW_CONFIDENCE = 0.6;

export const examGradedEvent = z.object({
  type: z.literal("exams.attempt_graded.v1"),
  attemptId: z.uuid(),
  examId: z.uuid(),
  examTitle: z.string(),
  score: z.number().int(),
  maxScore: z.number().int(),
  passed: z.boolean(),
});
