"use server";
import { after } from "next/server";
import { redirect } from "next/navigation";
import { refresh } from "next/cache";
import { action, dbErrorMessage } from "@/lib/action";
import { createClient } from "@/lib/supabase/server";
import { kickGrading, runGrading } from "@/lib/exams/grading";
import type { AttemptView } from "@/lib/exams/types";
import {
  attemptIdForm, examEventSchema, examIdForm, examQuestionsForm, examSettingsForm, examStatusForm, gradeAnswerForm,
  saveAnswerSchema, startExamSchema, submitExamSchema,
} from "@/lib/validation/exams";
import type { Json } from "@/lib/database.types";

/** Rule violations come back as 42501 with a learner-readable message ("Time is up", "No attempts left"). */
const msg = (e: { code?: string; message?: string }) => (e.code === "42501" || e.code === "22023" ? e.message ?? "Not allowed" : dbErrorMessage(e));

// ---------------------------------------------------------------- learner
export const startExam = action({ schema: startExamSchema }, async (input) => {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("exam_start", { _exam_id: input.examId, _idempotency_key: input.idempotencyKey });
  if (error) return { status: "error", message: msg(error) };
  redirect(`/exams/${input.examId}/attempt/${data}`);
});

export const saveAnswer = action({ schema: saveAnswerSchema }, async (input) => {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("exam_save_answer", {
    _attempt_id: input.attemptId, _question_id: input.questionId, _response: input.response as Json,
  });
  if (error) return { status: "error", message: msg(error) };
  return { status: "ok", data: { savedAt: data } };
});

export const logExamEvent = action({ schema: examEventSchema }, async (input) => {
  const supabase = await createClient();
  const { error } = await supabase.rpc("exam_log_event", { _attempt_id: input.attemptId, _kind: input.kind });
  if (error) return { status: "error", message: msg(error) };
  return { status: "ok" };
});

export const submitExam = action({ schema: submitExamSchema }, async (input) => {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("exam_submit", { _attempt_id: input.attemptId, _responses: (input.responses ?? null) as Json });
  if (error) return { status: "error", message: msg(error) };
  const view = data as unknown as AttemptView;
  if (view.attempt.status === "grading") after(kickGrading);   // LLM grading starts now, not on the next poll
  refresh();
  return { status: "ok", data: view };
});

// ---------------------------------------------------------------- staff (admin; the RPCs also allow a course's instructor)
const STAFF = ["admin", "instructor"] as const;

export const saveExamSettings = action({ schema: examSettingsForm, roles: STAFF }, async (input) => {
  const { examId, courseId, ...settings } = input;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("staff_exam_save", { _exam_id: examId ?? null, _course_id: courseId, _data: settings as unknown as Json });
  if (error) return { status: "error", message: msg(error) };
  if (!examId) redirect(`/admin/exams/${data}`);
  refresh();
  return { status: "ok", message: "Saved" };
});

export const saveExamQuestions = action({ schema: examQuestionsForm, roles: STAFF }, async (input) => {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("staff_exam_set_questions", { _exam_id: input.examId, _questions: input.questions as unknown as Json });
  if (error) return { status: "error", message: msg(error) };
  refresh();
  return { status: "ok", message: `Saved ${data} questions` };
});

export const setExamStatus = action({ schema: examStatusForm, roles: STAFF }, async (input) => {
  const supabase = await createClient();
  const { error } = await supabase.rpc("staff_exam_set_status", { _exam_id: input.examId, _status: input.status });
  if (error) return { status: "error", message: msg(error) };
  refresh();
  return { status: "ok" };
});

export const duplicateExam = action({ schema: examIdForm, roles: STAFF }, async (input) => {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("staff_exam_duplicate", { _exam_id: input.examId });
  if (error) return { status: "error", message: msg(error) };
  redirect(`/admin/exams/${data}`);
});

export const gradeAnswer = action({ schema: gradeAnswerForm, roles: STAFF }, async (input) => {
  const supabase = await createClient();
  const { error } = await supabase.rpc("staff_grade_answer", {
    _attempt_id: input.attemptId, _question_id: input.questionId, _points: input.points, _feedback: input.feedback,
  });
  if (error) return { status: "error", message: msg(error) };
  refresh();
  return { status: "ok", message: "Grade saved" };
});

export const regradeAttempt = action({ schema: attemptIdForm, roles: STAFF }, async (input) => {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("staff_regrade_attempt", { _attempt_id: input.attemptId });
  if (error) return { status: "error", message: msg(error) };
  if (data) after(kickGrading);
  refresh();
  return { status: "ok", message: data ? `Re-queued ${data} answer(s) for AI grading` : "Nothing to re-grade" };
});

/** Admin "run grader now" (the only way grading progresses on the Vercel test deploy besides submits). */
export const runGraderNow = action({ schema: examIdForm.partial(), roles: ["admin"] }, async () => {
  try {
    const r = await runGrading();
    refresh();
    if (!r) return { status: "error", message: "Grader not configured (set EXAMS_URL, or EXAMS_DATABASE_URL + INTERNAL_HMAC_SECRET)" };
    if (!r.aiGrading) return { status: "ok", message: `Expired ${r.expired} attempt(s). AI grading is off (no LLM_HUB_URL).` };
    return { status: "ok", message: `Graded ${r.graded} of ${r.claimed} answer(s)${r.failed ? `, ${r.failed} failed (will retry)` : ""}.` };
  } catch (e) {
    return { status: "error", message: (e as Error).message };
  }
});
