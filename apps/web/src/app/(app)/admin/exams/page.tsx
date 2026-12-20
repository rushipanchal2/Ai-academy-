import type { Metadata } from "next";
import Link from "next/link";
import { ActionButton } from "@/components/action-form";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { requireRole } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import type { StaffExamRow } from "@/lib/exams/types";
import { formatDateTime } from "@/lib/utils";
import { runGraderNow } from "@/app/exams/actions";
import { NewExamForm } from "./exam-forms";

export const metadata: Metadata = { title: "Exams · Admin" };

export default async function AdminExams() {
  await requireRole(["admin"], "/admin/exams");
  const supabase = await createClient();
  const [{ data: list }, { data: courses }] = await Promise.all([
    supabase.rpc("staff_exam_list"),
    supabase.from("courses").select("id, title").order("title"),
  ]);
  const exams = (list ?? []) as unknown as StaffExamRow[];
  const review = exams.reduce((s, e) => s + e.needs_review, 0);
  const grading = exams.reduce((s, e) => s + e.grading, 0);

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Exams</h1>
          <p className="text-sm text-muted-foreground">Timed assessments with auto-scoring. Written and code answers are graded by the LLM hub; low-confidence grades land in review.</p>
        </div>
        <ActionButton action={runGraderNow} fields={{}} variant="outline" size="sm" pendingText="Grading…">Run grader now</ActionButton>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        {[["Exams", String(exams.length)], ["Attempts awaiting AI grading", String(grading)], ["Attempts needing review", String(review)]].map(([k, v]) => (
          <Card key={k}><CardHeader><CardDescription>{k}</CardDescription><CardTitle className="text-2xl tabular-nums">{v}</CardTitle></CardHeader></Card>
        ))}
      </div>
      <Card>
        <CardHeader><CardTitle>New exam</CardTitle><CardDescription>Creates a draft; add questions, then publish.</CardDescription></CardHeader>
        <CardContent><NewExamForm courses={courses ?? []} /></CardContent>
      </Card>
      <Card>
        <CardContent className="pt-5">
          <Table>
            <THead><TR><TH>Exam</TH><TH>Course</TH><TH>Status</TH><TH className="text-right">Questions</TH><TH className="text-right">Attempts</TH><TH>Attention</TH><TH>Updated</TH></TR></THead>
            <TBody>
              {exams.map((e) => (
                <TR key={e.id}>
                  <TD><Link href={`/admin/exams/${e.id}`} className="font-medium text-primary hover:underline">{e.title}</Link>
                    <div className="text-xs text-muted-foreground">{e.duration_minutes ? `${e.duration_minutes} min` : "Untimed"}</div></TD>
                  <TD className="max-w-48 truncate">{e.course_title}</TD>
                  <TD><Badge variant={e.status === "published" ? "default" : "secondary"}>{e.status}</Badge></TD>
                  <TD className="text-right tabular-nums">{e.question_count}</TD>
                  <TD className="text-right tabular-nums"><Link href={`/admin/exams/${e.id}/attempts`} className="hover:underline">{e.attempts}</Link></TD>
                  <TD className="flex flex-wrap gap-1">
                    {e.needs_review > 0 && <Badge variant="destructive">{e.needs_review} review</Badge>}
                    {e.grading > 0 && <Badge variant="secondary">{e.grading} grading</Badge>}
                    {e.flagged > 0 && <Badge variant="outline">{e.flagged} flagged</Badge>}
                  </TD>
                  <TD className="whitespace-nowrap text-xs text-muted-foreground">{formatDateTime(e.updated_at)}</TD>
                </TR>
              ))}
              {exams.length === 0 && <TR><TD colSpan={7} className="py-8 text-center text-muted-foreground">No exams yet.</TD></TR>}
            </TBody>
          </Table>
        </CardContent>
      </Card>
    </>
  );
}
