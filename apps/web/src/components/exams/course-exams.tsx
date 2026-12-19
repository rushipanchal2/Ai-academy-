import Link from "next/link";
import { ArrowRight, ClipboardCheck, Clock } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { createClient } from "@/lib/supabase/server";
import type { CourseExam } from "@/lib/exams/types";

/** Course page "Assessments" section. Signed-in only (the RPC needs a user); renders nothing when there are none. */
export async function CourseExams({ courseId }: { courseId: string }) {
  const supabase = await createClient();
  const { data } = await supabase.rpc("exam_list_for_course", { _course_id: courseId });
  const exams = (data ?? []) as unknown as CourseExam[];
  if (exams.length === 0) return null;
  return (
    <section>
      <h2 className="mb-4 text-lg font-semibold tracking-tight">Assessments</h2>
      <ul className="flex flex-col gap-3">
        {exams.map((e) => (
          <li key={e.id}>
            <Link href={e.active_attempt_id ? `/exams/${e.id}/attempt/${e.active_attempt_id}` : `/exams/${e.id}`}
              className="flex items-center gap-4 rounded-xl border border-border bg-card p-4 transition-colors hover:bg-accent/30">
              <span className="grid size-10 place-items-center rounded-lg bg-primary/10 text-primary"><ClipboardCheck className="size-5" /></span>
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2 font-medium">{e.title}
                  {e.status !== "published" && <Badge variant="secondary">{e.status}</Badge>}
                  {e.passed && <Badge>Passed</Badge>}
                  {e.active_attempt_id && <Badge variant="outline">In progress</Badge>}
                </p>
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Clock className="size-3.5" />{e.duration_minutes ? `${e.duration_minutes} min` : "Untimed"} · {e.question_count} questions
                  {e.best_score !== null && ` · best ${e.best_score}/${e.max_score}`}
                  {e.max_attempts && ` · ${e.attempts_used}/${e.max_attempts} attempts`}
                </p>
              </div>
              <ArrowRight className="size-4 text-muted-foreground" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
