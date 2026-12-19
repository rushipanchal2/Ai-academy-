import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { ActionButton } from "@/components/action-form";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireRole } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import type { StaffExam } from "@/lib/exams/types";
import { duplicateExam, setExamStatus } from "@/app/exams/actions";
import { ExamSettingsForm, QuestionsEditor } from "../exam-forms";

export const metadata: Metadata = { title: "Edit exam · Admin" };

export default async function AdminExam({ params }: PageProps<"/admin/exams/[examId]">) {
  const { examId } = await params;
  await requireRole(["admin"], `/admin/exams/${examId}`);
  if (!/^[0-9a-f-]{36}$/i.test(examId)) notFound();
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("staff_exam_get", { _exam_id: examId });
  if (error || !data) notFound();
  const exam = data as unknown as StaffExam;

  return (
    <>
      <Link href="/admin/exams" className="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ChevronLeft className="size-4" /> Exams</Link>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-2">
          <h1 className="text-2xl font-semibold tracking-tight">{exam.title}</h1>
          <Badge variant={exam.status === "published" ? "default" : "secondary"}>{exam.status}</Badge>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href={`/exams/${exam.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>Preview</Link>
          <Link href={`/admin/exams/${exam.id}/attempts`} className={buttonVariants({ variant: "outline", size: "sm" })}>Attempts</Link>
          <ActionButton action={duplicateExam} fields={{ examId: exam.id }} variant="outline" size="sm">Duplicate</ActionButton>
          {exam.status !== "published"
            ? <ActionButton action={setExamStatus} fields={{ examId: exam.id, status: "published" }} size="sm">Publish</ActionButton>
            : <ActionButton action={setExamStatus} fields={{ examId: exam.id, status: "draft" }} variant="outline" size="sm">Unpublish</ActionButton>}
          {exam.status !== "archived" && <ActionButton action={setExamStatus} fields={{ examId: exam.id, status: "archived" }} variant="ghost" size="sm">Archive</ActionButton>}
        </div>
      </div>
      <Card>
        <CardHeader><CardTitle>Settings</CardTitle><CardDescription>Changes apply to attempts started after saving; running attempts keep their deadline.</CardDescription></CardHeader>
        <CardContent><ExamSettingsForm exam={exam} /></CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Questions</CardTitle><CardDescription>Validated against the shared contract before saving; the database re-checks every rule.</CardDescription></CardHeader>
        <CardContent><QuestionsEditor exam={exam} /></CardContent>
      </Card>
    </>
  );
}
