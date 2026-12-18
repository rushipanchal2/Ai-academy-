import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import { PostgrestClient } from "@supabase/postgrest-js";
import { publicEnv } from "@/lib/env";
import type { Course, CourseModule, Database, LearningPath, Lesson } from "@/lib/database.types";

/**
 * Public catalog reads. Session-less (anon key) so results are identical for every visitor and can be
 * shared through the Next cache ("use cache"); RLS still limits anon to published rows.
 * Invalidate with updateTag(CATALOG_TAG) after any catalog mutation.
 */
export const CATALOG_TAG = "catalog";

/**
 * Bare PostgREST client: no auth module, so no session timers / Date.now() during prerender,
 * and nothing user-specific can leak into a shared cache entry.
 */
function anon() {
  const key = publicEnv.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  return new PostgrestClient<Database>(`${publicEnv.NEXT_PUBLIC_SUPABASE_URL}/rest/v1`, {
    headers: { apikey: key, ...(key.startsWith("eyJ") ? { Authorization: `Bearer ${key}` } : {}) },
  });
}

export type CourseCard = Course & { lesson_count: number; total_minutes: number; module_count: number };
export type LessonMeta = Pick<Lesson, "id" | "slug" | "title" | "kind" | "duration_minutes" | "is_preview" | "position" | "module_id" | "pass_pct">;
export type CurriculumModule = CourseModule & { lessons: LessonMeta[] };
export type CourseDetail = CourseCard & { modules: CurriculumModule[]; paths: Pick<LearningPath, "slug" | "title">[] };
export type PathDetail = LearningPath & { courses: CourseCard[] };

function unwrap<T>(r: { data: T | null; error: { message: string } | null }): T {
  if (r.error) throw new Error(`catalog query failed: ${r.error.message}`);
  return r.data as T;
}

async function withStats(courses: Course[]): Promise<CourseCard[]> {
  if (courses.length === 0) return [];
  const stats = unwrap(await anon().from("course_stats").select("*").in("course_id", courses.map((c) => c.id)));
  const byId = new Map(stats.map((s) => [s.course_id, s]));
  return courses.map((c) => ({
    ...c,
    lesson_count: byId.get(c.id)?.lesson_count ?? 0,
    total_minutes: byId.get(c.id)?.total_minutes ?? 0,
    module_count: byId.get(c.id)?.module_count ?? 0,
  }));
}

export async function getCatalog(): Promise<{ paths: PathDetail[]; courses: CourseCard[] }> {
  "use cache";
  cacheLife("minutes");
  cacheTag(CATALOG_TAG);
  const db = anon();
  const [paths, courses, links] = await Promise.all([
    db.from("learning_paths").select("*").order("position").then(unwrap),
    db.from("courses").select("*").order("published_at", { ascending: true }).then(unwrap),
    db.from("learning_path_courses").select("*").order("position").then(unwrap),
  ]);
  const cards = await withStats(courses);
  const byId = new Map(cards.map((c) => [c.id, c]));
  return {
    courses: cards,
    paths: paths.map((p) => ({
      ...p,
      courses: links.filter((l) => l.path_id === p.id).map((l) => byId.get(l.course_id)).filter((c): c is CourseCard => !!c),
    })),
  };
}

export async function getPath(slug: string): Promise<PathDetail | null> {
  const { paths } = await getCatalog();
  return paths.find((p) => p.slug === slug) ?? null;
}

export async function getCourse(slug: string): Promise<CourseDetail | null> {
  "use cache";
  cacheLife("minutes");
  cacheTag(CATALOG_TAG);
  const db = anon();
  const { data: course, error } = await db.from("courses").select("*").eq("slug", slug).maybeSingle();
  if (error) throw new Error(`catalog query failed: ${error.message}`);
  if (!course) return null;
  const [modules, lessons, links, [card]] = await Promise.all([
    db.from("course_modules").select("*").eq("course_id", course.id).order("position").then(unwrap),
    db.from("lessons").select("id, slug, title, kind, duration_minutes, is_preview, position, module_id, pass_pct")
      .eq("course_id", course.id).order("position").then(unwrap),
    db.from("learning_path_courses").select("learning_paths(slug, title)").eq("course_id", course.id).then(unwrap),
    withStats([course]),
  ]);
  return {
    ...card,
    modules: modules.map((m) => ({ ...m, lessons: lessons.filter((l) => l.module_id === m.id) })),
    paths: links.flatMap((l) => (l.learning_paths ? [l.learning_paths] : [])),
  };
}

/** Flattened lesson order across modules: drives prev/next and "continue". */
export function lessonOrder(course: CourseDetail): (LessonMeta & { moduleTitle: string })[] {
  return course.modules.flatMap((m) => m.lessons.map((l) => ({ ...l, moduleTitle: m.title })));
}
