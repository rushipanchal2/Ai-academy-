import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { AttemptResult } from "@/components/exams/attempt-result";
import { ExamRunner } from "@/components/exams/exam-runner";
import { requireUser } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import type { AttemptView } from "@/lib/exams/types";

export const metadata: Metadata = { title: "Exam attempt" };
const uuid = /^[0-9a-f-]{36}$/i;

export default async function AttemptPage({ params }: PageProps<"/exams/[examId]/attempt/[attemptId]">) {
  const { examId, attemptId } = await params;
  await requireUser(`/exams/${examId}/attempt/${attemptId}`);
  if (!uuid.test(examId) || !uuid.test(attemptId)) notFound();
  const supabase = await createClient();
  // Finalises the attempt first if its time ran out while the learner was away.
  const { data, error } = await supabase.rpc("exam_attempt", { _attempt_id: attemptId });
  if (error || !data) notFound();
  const view = data as unknown as AttemptView;
  if (view.exam.id !== examId) notFound();

  if (view.attempt.status === "in_progress") return <ExamRunner key={view.attempt.id} view={view} />;
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <Link href={`/exams/${examId}`} className="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ChevronLeft className="size-4" /> {view.exam.title}
      </Link>
      <AttemptResult view={view} />
    </div>
  );
}
