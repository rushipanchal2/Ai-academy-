// Thin facade over the generated types so app code imports stable names.
// Regenerate with: supabase gen types typescript --local > apps/web/src/lib/database.generated.ts
import type { Database as Generated, Tables, Enums } from "./database.generated";

export type Database = Generated;
export type Json = import("./database.generated").Json;
export type { AppRole } from "@academy/shared/roles";
export type Profile = Tables<"profiles">;
export type AuditEntry = Tables<"audit_log">;

export type LearningPath = Tables<"learning_paths">;
export type Course = Tables<"courses">;
export type CourseModule = Tables<"course_modules">;
export type Lesson = Tables<"lessons">;
export type LessonKind = Enums<"lesson_kind">;
export type CourseLevel = Enums<"course_level">;
export type ContentStatus = Enums<"content_status">;
export type LessonContent = Tables<"lesson_content">;
export type Enrollment = Tables<"enrollments">;
export type LessonProgress = Tables<"lesson_progress">;
/** Client-visible columns only: the answer key is not granted to `authenticated`. */
export type QuizQuestion = Pick<Tables<"quiz_questions">, "id" | "lesson_id" | "position" | "prompt" | "multi"> & {
  options: { id: string; text: string }[];
};
