"use server";
import { redirect } from "next/navigation";
import { refresh, updateTag } from "next/cache";
import { z } from "zod";
import { action, dbErrorMessage } from "@/lib/action";
import { createClient } from "@/lib/supabase/server";
import { CATALOG_TAG } from "@/lib/lms/catalog";
import {
  courseStatusSchema,
  lessonCompleteSchema,
  lessonViewSchema,
  quizSubmitSchema,
} from "@/lib/validation/lms";

const slug = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).max(120);

/** Free self-enrollment, then straight into the course. Paid courses are rejected by the RPC (Phase 3 checkout). */
export const enrollCourse = action({ schema: z.object({ courseId: z.uuid(), courseSlug: slug, lessonSlug: slug.optional() }) }, async (input) => {
  const supabase = await createClient();
  const { error } = await supabase.rpc("enroll_free", { _course_id: input.courseId });
  if (error) return { status: "error", message: error.message === "payment required" ? "This course needs a purchase (checkout ships in Phase 3)." : dbErrorMessage(error) };
  redirect(input.lessonSlug ? `/learn/${input.courseSlug}/${input.lessonSlug}` : `/learn/${input.courseSlug}`);
});

export const enrollPath = action({ schema: z.object({ pathId: z.uuid(), firstCourseSlug: slug }) }, async (input) => {
  const supabase = await createClient();
  const { error } = await supabase.rpc("enroll_path_free", { _path_id: input.pathId });
  if (error) return { status: "error", message: dbErrorMessage(error) };
  redirect(`/learn/${input.firstCourseSlug}`);
});

export const setLessonComplete = action({ schema: lessonCompleteSchema }, async (input) => {
  const supabase = await createClient();
  const complete = () => supabase.rpc("set_lesson_complete", { _lesson_id: input.lessonId, _completed: input.completed });
  let { error } = await complete();
  // Not enrolled yet: enroll_free (the RPC rejects paid courses and drafts), then retry once.
  if (error?.code === "42501" && input.courseId && input.completed) {
    const { error: enrollError } = await supabase.rpc("enroll_free", { _course_id: input.courseId });
    if (enrollError) return { status: "error", message: enrollError.message === "payment required" ? "Buy the course to track progress." : dbErrorMessage(enrollError) };
    ({ error } = await complete());
  }
  if (error) return { status: "error", message: error.code === "42501" ? error.message : dbErrorMessage(error) };
  refresh();
  return { status: "ok", message: input.completed ? "Marked complete" : "Marked incomplete" };
});

/** Fire-and-forget from the player: last viewed + video resume position. Never refreshes the page. */
export const recordLessonView = action({ schema: lessonViewSchema }, async (input) => {
  const supabase = await createClient();
  const { error } = await supabase.rpc("record_lesson_view", { _lesson_id: input.lessonId, _position_seconds: input.position });
  if (error) return { status: "error", message: dbErrorMessage(error) };
  return { status: "ok" };
});

export type QuizResult = {
  score: number;
  max_score: number;
  passed: boolean;
  pass_pct: number;
  replayed: boolean;
  results: { question_id: string; correct: boolean; selected: string[]; correct_option_ids: string[]; explanation: string | null }[];
};

export const submitQuiz = action({ schema: quizSubmitSchema }, async (input) => {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("submit_quiz", {
    _lesson_id: input.lessonId,
    _answers: input.answers,
    _idempotency_key: input.idempotencyKey,
  });
  if (error) return { status: "error", message: dbErrorMessage(error) };
  refresh();
  return { status: "ok", data: data as unknown as QuizResult };
});

export const setCourseStatus = action({ schema: courseStatusSchema, roles: ["admin", "instructor"] }, async (input) => {
  const supabase = await createClient();
  const { error } = await supabase.rpc("staff_set_course_status", { _course_id: input.courseId, _status: input.status });
  if (error) return { status: "error", message: dbErrorMessage(error) };
  updateTag(CATALOG_TAG);
  return { status: "ok", message: `Course ${input.status}` };
});
