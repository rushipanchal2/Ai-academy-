import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight, Bot, ChevronLeft, Clock, Eye, ListChecks, RotateCcw, ShieldAlert, Target } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Markdown } from "@/components/markdown";
import { StartExamButton } from "@/components/exams/start-exam-button";
import { requireUser } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { BLOCKED_LABEL, KIND_LABEL, STATUS_LABEL, type ExamOverview } from "@/lib/exams/types";
import { isSubjective } from "@academy/shared/exams";
import { formatDateTime } from "@/lib/utils";

export const metadata: Metadata = { title: "Exam" };

function Fact({ icon: Icon, label, value }: { icon: React.ElementType; label: string; value: string }) {
  return (
    <div className="flex items-center gap-3 rounded-xl border border-border bg-card p-3">
      <span className="grid size-9 place-items-center rounded-lg bg-primary/10 text-primary"><Icon className="size-4" /></span>
      <div><p className="text-sm font-medium">{value}</p><p className="text-xs text-muted-foreground">{label}</p></div>
    </div>
  );
}

export default async function ExamPage({ params }: PageProps<"/exams/[examId]">) {
  const { examId } = await params;
  await requireUser(`/exams/${examId}`);
  if (!/^[0-9a-f-]{36}$/i.test(examId)) notFound();
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("exam_overview", { _exam_id: examId });
  if (error || !data) notFound();
  const o = data as unknown as ExamOverview;
  const { exam } = o;
  const active = o.attempts.find((a) => a.status === "in_progress");
  const aiGraded = exam.kinds.some(isSubjective);

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <Link href={`/courses/${o.course.slug}`} className="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ChevronLeft className="size-4" /> {o.course.title}
      </Link>
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{exam.title}</h1>
          {exam.status !== "published" && <Badge variant="secondary">{exam.status}</Badge>}
        </div>
        <p className="text-sm text-muted-foreground">{exam.kinds.map((k) => KIND_LABEL[k]).join(" · ")}</p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <Fact icon={Clock} label="Time limit" value={exam.duration_minutes ? `${exam.duration_minutes} minutes` : "Untimed"} />
        <Fact icon={ListChecks} label="Questions" value={`${exam.question_count} · ${exam.max_score} points`} />
        <Fact icon={Target} label="Pass mark" value={`${exam.pass_pct}%`} />
        <Fact icon={RotateCcw} label="Attempts" value={exam.max_attempts ? `${o.attempts_used} of ${exam.max_attempts} used` : `${o.attempts_used} used · unlimited`} />
      </div>

      {exam.description_md && <Markdown className="prose-sm">{exam.description_md}</Markdown>}

      <ul className="flex flex-col gap-2 rounded-xl border border-border bg-muted/30 p-4 text-sm">
        <li className="flex gap-2"><Clock className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          {exam.duration_minutes ? "The timer starts when you begin and keeps running if you close the tab. At zero your saved answers are submitted automatically." : "No timer: answers autosave, submit when you're done."}
          {exam.closes_at && ` Closes ${formatDateTime(exam.closes_at)}.`}
        </li>
        <li className="flex gap-2"><ShieldAlert className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          Switching tabs, leaving fullscreen and pasting are recorded and visible to your instructor.</li>
        {aiGraded && <li className="flex gap-2"><Bot className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          Written and code answers are graded by AI against an instructor rubric (code is read, not run). Instructors review low-confidence grades.</li>}
        <li className="flex gap-2"><Eye className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          {exam.reveal === "after_submit" ? "Correct answers are shown after you submit." : exam.reveal === "after_close" ? "Correct answers are shown after the exam closes." : "Correct answers are not shown."}</li>
      </ul>

      <div className="flex flex-wrap items-center gap-3">
        {active ? (
          <Link href={`/exams/${exam.id}/attempt/${active.id}`} className={buttonVariants({ size: "lg" })}>Resume attempt <ArrowRight /></Link>
        ) : o.can_start ? (
          <StartExamButton examId={exam.id} label={o.attempts_used ? "Start a new attempt" : o.is_staff ? "Preview as learner" : "Start exam"} />
        ) : (
          <p className="text-sm text-muted-foreground">{o.blocked_reason ? BLOCKED_LABEL[o.blocked_reason] : null}</p>
        )}
        {o.blocked_reason === "not_enrolled" && <Link href={`/courses/${o.course.slug}`} className={buttonVariants({ variant: "outline" })}>Go to course</Link>}
        {o.is_staff && <Link href={`/admin/exams/${exam.id}`} className={buttonVariants({ variant: "outline" })}>Edit exam</Link>}
      </div>

      {o.attempts.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold">Your attempts</h2>
          <ul className="divide-y divide-border rounded-xl border border-border">
            {o.attempts.map((a) => (
              <li key={a.id}>
                <Link href={`/exams/${exam.id}/attempt/${a.id}`} className="flex items-center gap-3 px-4 py-3 text-sm hover:bg-accent/30">
                  <span className="w-20 text-muted-foreground">Attempt {a.attempt_no}</span>
                  <Badge variant={a.passed ? "default" : a.status === "graded" ? "destructive" : "secondary"}>
                    {a.status === "graded" ? (a.passed ? "Passed" : "Not passed") : STATUS_LABEL[a.status]}
                  </Badge>
                  {a.is_preview && <Badge variant="outline">preview</Badge>}
                  <span className="ml-auto tabular-nums">{a.score ?? "–"}/{a.max_score}</span>
                  <span className="hidden w-40 text-right text-xs text-muted-foreground sm:block">{formatDateTime(a.started_at)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
