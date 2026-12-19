import "server-only";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/auth/dal";
import { getCatalog, type CourseCard } from "@/lib/lms/catalog";
import type { Enrollment, LessonContent, LessonProgress, QuizQuestion } from "@/lib/database.types";

/**
 * Per-user reads with the request-scoped client. RLS lets staff read *everyone's* enrollments,
 * so every learner query also filters on the caller's id explicitly.
 */

export type CourseProgress = {
  enrollment: Enrollment | null;
  progress: Map<string, LessonProgress>;
  completed: number;
  lastViewedLessonId: string | null;
};

export async function getCourseProgress(courseId: string): Promise<CourseProgress> {
  const [supabase, user] = await Promise.all([createClient(), getSessionUser()]);
  if (!user) return { enrollment: null, progress: new Map(), completed: 0, lastViewedLessonId: null };
  const [{ data: enrollment }, { data: rows }] = await Promise.all([
    supabase.from("enrollments").select("*").eq("course_id", courseId).eq("user_id", user.id).maybeSingle(),
    supabase.from("lesson_progress").select("*").eq("course_id", courseId).eq("user_id", user.id).order("last_viewed_at", { ascending: false }),
  ]);
  const progress = new Map((rows ?? []).map((r) => [r.lesson_id, r]));
  return {
    enrollment: enrollment ?? null,
    progress,
    completed: (rows ?? []).filter((r) => r.completed_at).length,
    lastViewedLessonId: rows?.[0]?.lesson_id ?? null,
  };
}

export type MyCourse = CourseCard & {
  enrollment: Enrollment;
  completed: number;
  lastViewedAt: string | null;
  resumeLessonId: string | null;
};

export type MyLearning = {
  courses: MyCourse[];
  stats: { enrolled: number; lessonsCompleted: number; minutesLearned: number; quizzesPassed: number; avgQuizPct: number | null };
  recentAttempts: { lesson_id: string; score: number; max_score: number; passed: boolean; created_at: string }[];
};

export async function getMyLearning(): Promise<MyLearning> {
  const [supabase, user] = await Promise.all([createClient(), getSessionUser()]);
  const uid = user?.id ?? "00000000-0000-0000-0000-000000000000";
  const [{ data: enrollments }, { data: progress }, { data: attempts }, catalog] = await Promise.all([
    supabase.from("enrollments").select("*").eq("user_id", uid).order("enrolled_at", { ascending: false }),
    supabase.from("lesson_progress").select("lesson_id, course_id, completed_at, last_viewed_at, lessons(duration_minutes)").eq("user_id", uid)
      .order("last_viewed_at", { ascending: false }),
    supabase.from("quiz_attempts").select("lesson_id, score, max_score, passed, created_at").eq("user_id", uid).order("created_at", { ascending: false }).limit(50),
    getCatalog(),
  ]);
  const cards = new Map(catalog.courses.map((c) => [c.id, c]));
  const prog = progress ?? [];
  const courses: MyCourse[] = (enrollments ?? []).flatMap((e) => {
    const card = cards.get(e.course_id);
    if (!card) return [];
    const mine = prog.filter((p) => p.course_id === e.course_id);
    return [{
      ...card,
      enrollment: e,
      completed: mine.filter((p) => p.completed_at).length,
      lastViewedAt: mine[0]?.last_viewed_at ?? null,
      resumeLessonId: mine[0]?.lesson_id ?? null,
    }];
  });
  courses.sort((a, b) => (b.lastViewedAt ?? b.enrollment.enrolled_at).localeCompare(a.lastViewedAt ?? a.enrollment.enrolled_at));

  const att = attempts ?? [];
  const bestByLesson = new Map<string, number>();
  for (const a of att) bestByLesson.set(a.lesson_id, Math.max(bestByLesson.get(a.lesson_id) ?? 0, a.score / a.max_score));
  const best = [...bestByLesson.values()];
  return {
    courses,
    stats: {
      enrolled: courses.length,
      lessonsCompleted: prog.filter((p) => p.completed_at).length,
      minutesLearned: prog.filter((p) => p.completed_at).reduce((s, p) => s + (p.lessons?.duration_minutes ?? 0), 0),
      quizzesPassed: new Set(att.filter((a) => a.passed).map((a) => a.lesson_id)).size,
      avgQuizPct: best.length ? Math.round((best.reduce((s, x) => s + x, 0) / best.length) * 100) : null,
    },
    recentAttempts: att.slice(0, 5),
  };
}

export async function getLessonPayload(lessonId: string): Promise<{
  content: LessonContent | null;
  questions: QuizQuestion[];
  lastAttempt: { score: number; max_score: number; passed: boolean; results: unknown; created_at: string } | null;
}> {
  const [supabase, user] = await Promise.all([createClient(), getSessionUser()]);
  const [{ data: content }, { data: questions }, { data: attempt }] = await Promise.all([
    supabase.from("lesson_content").select("*").eq("lesson_id", lessonId).maybeSingle(),
    supabase.from("quiz_questions").select("id, lesson_id, position, prompt, multi, options").eq("lesson_id", lessonId).order("position"),
    supabase.from("quiz_attempts").select("score, max_score, passed, results, created_at").eq("lesson_id", lessonId).eq("user_id", user?.id ?? "00000000-0000-0000-0000-000000000000")
      .order("created_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  return {
    content: content ?? null,
    questions: (questions ?? []).map((q) => ({ ...q, options: q.options as QuizQuestion["options"] })),
    lastAttempt: attempt ?? null,
  };
}
