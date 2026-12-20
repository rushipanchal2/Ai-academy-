import type { QuestionKind } from "@academy/shared/exams";

/** Shapes returned by the exam RPCs (jsonb). Keys only appear when the reveal policy allows. */
export type AttemptStatus = "in_progress" | "grading" | "needs_review" | "graded";
export type GradeStatus = "saved" | "auto" | "queued" | "ai" | "needs_review" | "manual";
export type ResponseValue = string[] | string | null;

export type AttemptQuestion = {
  id: string; kind: QuestionKind; prompt: string; points: number; language?: string; starter_code?: string;
  options?: { id: string; text: string }[];
  response: ResponseValue;
  // after submit
  max_points?: number; feedback?: string; grade_status?: GradeStatus;
  // when revealed
  correct_option_ids?: string[]; accepted_answers?: string[]; explanation?: string; reference_answer?: string;
  // staff only
  rubric?: string; ai_model?: string; ai_confidence?: number; last_error?: string; graded_by?: string;
};

export type AttemptView = {
  attempt: {
    id: string; attempt_no: number; status: AttemptStatus; started_at: string; deadline_at: string | null;
    submitted_at: string | null; auto_submitted: boolean; score: number | null; max_score: number; passed: boolean | null;
    flagged: boolean; focus_losses: number; paste_events: number; is_preview: boolean; server_now: string;
  };
  exam: { id: string; title: string; duration_minutes: number | null; pass_pct: number; reveal: string; closes_at: string | null; status: string };
  course: { id: string; slug: string; title: string };
  reveal: boolean;
  /** For finished attempts `points` on each question is the awarded score (question max is `max_points`). */
  questions: (Omit<AttemptQuestion, "points"> & { points: number })[];
  replayed?: boolean;
};

export type StaffAttemptView = AttemptView & {
  learner: { id: string; name: string | null; email: string } | null;
  events: { kind: string; at: string }[];
};

export type AttemptSummary = {
  id: string; attempt_no: number; status: AttemptStatus; started_at: string; submitted_at: string | null;
  score: number | null; max_score: number; passed: boolean | null; auto_submitted: boolean; is_preview: boolean;
};

export type ExamOverview = {
  exam: {
    id: string; title: string; description_md: string | null; status: string; duration_minutes: number | null; pass_pct: number;
    max_attempts: number | null; reveal: string; opens_at: string | null; closes_at: string | null; question_count: number;
    max_score: number; kinds: QuestionKind[];
  };
  course: { id: string; slug: string; title: string };
  is_staff: boolean;
  attempts_used: number;
  can_start: boolean;
  blocked_reason: "not_enrolled" | "not_open" | "closed" | "no_attempts_left" | "no_questions" | null;
  attempts: AttemptSummary[];
};

export type MyExam = {
  id: string; title: string; course_title: string; course_slug: string; duration_minutes: number | null; closes_at: string | null;
  attempts_used: number; max_attempts: number | null; best_score: number | null; max_score: number; passed: boolean | null;
  grading: boolean | null; active_attempt_id: string | null;
};

export type CourseExam = {
  id: string; title: string; status: string; duration_minutes: number | null; pass_pct: number; max_attempts: number | null;
  opens_at: string | null; closes_at: string | null; question_count: number; attempts_used: number; best_score: number | null;
  max_score: number; passed: boolean | null; active_attempt_id: string | null;
};

export type StaffExamRow = {
  id: string; title: string; status: string; course_id: string; course_title: string; duration_minutes: number | null;
  updated_at: string; question_count: number; attempts: number; needs_review: number; grading: number; flagged: number;
};

export type StaffExam = {
  id: string; course_id: string; title: string; description_md: string | null; status: string; duration_minutes: number | null;
  pass_pct: number; max_attempts: number | null; shuffle_questions: boolean; shuffle_options: boolean; reveal: string;
  opens_at: string | null; closes_at: string | null; flag_threshold: number; locked: boolean;
  questions: Record<string, unknown>[];
};

export type StaffAttemptRow = AttemptSummary & {
  user_id: string; name: string | null; email: string; flagged: boolean; focus_losses: number; paste_events: number;
};

export const BLOCKED_LABEL: Record<NonNullable<ExamOverview["blocked_reason"]>, string> = {
  not_enrolled: "Enroll in the course to take this exam.",
  not_open: "This exam hasn't opened yet.",
  closed: "This exam is closed.",
  no_attempts_left: "You've used all your attempts.",
  no_questions: "This exam has no questions yet.",
};

export const STATUS_LABEL: Record<AttemptStatus, string> = {
  in_progress: "In progress", grading: "Grading", needs_review: "In review", graded: "Graded",
};

export const KIND_LABEL: Record<QuestionKind, string> = {
  single: "Single choice", multi: "Multiple choice", short: "Short answer", descriptive: "Written answer", code: "Code",
};
