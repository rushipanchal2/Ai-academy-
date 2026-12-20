import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft, ShieldAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { requireRole } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { STATUS_LABEL, type StaffAttemptRow } from "@/lib/exams/types";
import { formatDateTime } from "@/lib/utils";

export const metadata: Metadata = { title: "Exam attempts · Admin" };

export default async function ExamAttempts({ params }: PageProps<"/admin/exams/[examId]/attempts">) {
  const { examId } = await params;
  await requireRole(["admin"], `/admin/exams/${examId}/attempts`);
  if (!/^[0-9a-f-]{36}$/i.test(examId)) notFound();
  const supabase = await createClient();
  const [{ data, error }, { data: exam }] = await Promise.all([
    supabase.rpc("staff_exam_attempts", { _exam_id: examId }),
    supabase.rpc("staff_exam_get", { _exam_id: examId }),
  ]);
  if (error || !data) notFound();
  const rows = data as unknown as StaffAttemptRow[];
  const title = (exam as { title?: string } | null)?.title ?? "Exam";

  return (
    <>
      <Link href={`/admin/exams/${examId}`} className="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ChevronLeft className="size-4" /> {title}</Link>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Attempts</h1>
        <p className="text-sm text-muted-foreground">Needs-review and flagged attempts first. Integrity signals = tab switches, fullscreen exits and pastes.</p>
      </div>
      <Card>
        <CardContent className="pt-5">
          <Table>
            <THead><TR><TH>Learner</TH><TH>#</TH><TH>Status</TH><TH className="text-right">Score</TH><TH>Integrity</TH><TH>Started</TH><TH /></TR></THead>
            <TBody>
              {rows.map((a) => (
                <TR key={a.id}>
                  <TD className="max-w-56"><div className="truncate font-medium">{a.name ?? a.email}</div><div className="truncate text-xs text-muted-foreground">{a.email}</div></TD>
                  <TD className="tabular-nums">{a.attempt_no}{a.is_preview && <Badge variant="outline" className="ml-1">preview</Badge>}</TD>
                  <TD><Badge variant={a.status === "needs_review" ? "destructive" : a.status === "graded" ? (a.passed ? "default" : "outline") : "secondary"}>
                    {a.status === "graded" ? (a.passed ? "Passed" : "Not passed") : STATUS_LABEL[a.status]}</Badge>
                    {a.auto_submitted && <span className="ml-1 text-xs text-muted-foreground">auto</span>}</TD>
                  <TD className="text-right tabular-nums">{a.score ?? "–"}/{a.max_score}</TD>
                  <TD>{a.flagged
                    ? <Badge variant="destructive"><ShieldAlert className="mr-1 size-3" />{a.focus_losses + a.paste_events}</Badge>
                    : <span className="text-xs tabular-nums text-muted-foreground">{a.focus_losses + a.paste_events}</span>}</TD>
                  <TD className="whitespace-nowrap text-xs text-muted-foreground">{formatDateTime(a.started_at)}</TD>
                  <TD className="text-right"><Link href={`/admin/exams/attempts/${a.id}`} className="text-sm text-primary hover:underline">Review</Link></TD>
                </TR>
              ))}
              {rows.length === 0 && <TR><TD colSpan={7} className="py-8 text-center text-muted-foreground">No attempts yet.</TD></TR>}
            </TBody>
          </Table>
        </CardContent>
      </Card>
    </>
  );
}
