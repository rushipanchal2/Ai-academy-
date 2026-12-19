import Link from "next/link";
import { ClipboardCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { createClient } from "@/lib/supabase/server";
import type { MyExam } from "@/lib/exams/types";

/** Dashboard card: exams in the learner's enrolled courses, in-progress first. */
export async function MyExams() {
  const supabase = await createClient();
  const { data } = await supabase.rpc("my_exams");
  const exams = (data ?? []) as unknown as MyExam[];
  if (exams.length === 0) return null;
  return (
    <Card>
      <CardHeader><CardTitle className="flex items-center gap-2 text-base"><ClipboardCheck className="size-4 text-primary" /> Exams</CardTitle></CardHeader>
      <ul className="flex flex-col gap-1 px-3 pb-4">
        {exams.slice(0, 6).map((e) => (
          <li key={e.id}>
            <Link href={e.active_attempt_id ? `/exams/${e.id}/attempt/${e.active_attempt_id}` : `/exams/${e.id}`}
              className="flex items-center gap-2 rounded-lg px-2 py-2 text-sm hover:bg-accent/40">
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{e.title}</span>
                <span className="block truncate text-xs text-muted-foreground">{e.course_title}</span>
              </span>
              {e.active_attempt_id ? <Badge variant="outline">Resume</Badge>
                : e.grading ? <Badge variant="secondary">Grading</Badge>
                : e.passed ? <Badge>{e.best_score}/{e.max_score}</Badge>
                : e.best_score !== null ? <Badge variant="destructive">{e.best_score}/{e.max_score}</Badge>
                : <Badge variant="secondary">{e.duration_minutes ? `${e.duration_minutes} min` : "Open"}</Badge>}
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}
