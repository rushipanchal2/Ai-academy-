import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Bot, ChevronLeft, ShieldAlert } from "lucide-react";
import { ActionButton } from "@/components/action-form";
import { AttemptResult } from "@/components/exams/attempt-result";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { requireRole } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import type { StaffAttemptView } from "@/lib/exams/types";
import { isSubjective } from "@academy/shared/exams";
import { formatDateTime } from "@/lib/utils";
import { regradeAttempt } from "@/app/exams/actions";
import { GradeForm } from "./grade-form";

export const metadata: Metadata = { title: "Review attempt · Admin" };

const EVENT_LABEL: Record<string, string> = {
  blur: "Left the window", hidden: "Switched tab / minimised", paste: "Pasted", copy: "Copied", fullscreen_exit: "Exited fullscreen", context_menu: "Right-click",
};

export default async function ReviewAttempt({ params }: PageProps<"/admin/exams/attempts/[attemptId]">) {
  const { attemptId } = await params;
  await requireRole(["admin"], `/admin/exams/attempts/${attemptId}`);
  if (!/^[0-9a-f-]{36}$/i.test(attemptId)) notFound();
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("staff_attempt_detail", { _attempt_id: attemptId });
  if (error || !data) notFound();
  const view = data as unknown as StaffAttemptView;
  const finished = view.attempt.status !== "in_progress";

  return (
    <>
      <Link href={`/admin/exams/${view.exam.id}/attempts`} className="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ChevronLeft className="size-4" /> {view.exam.title} attempts
      </Link>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{view.learner?.name ?? view.learner?.email ?? "Learner"}</h1>
          <p className="text-sm text-muted-foreground">{view.learner?.email} · attempt {view.attempt.attempt_no} · started {formatDateTime(view.attempt.started_at)}</p>
        </div>
        {finished && view.questions.some((q) => isSubjective(q.kind)) && (
          <ActionButton action={regradeAttempt} fields={{ attemptId }} variant="outline" size="sm" pendingText="Queuing…"><Bot /> Re-run AI grading</ActionButton>
        )}
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_280px]">
        {finished ? (
          <AttemptResult view={view} staffSlot={(q) => (
            <div className="flex flex-col gap-2">
              {(q.ai_model || q.last_error) && (
                <p className="text-xs text-muted-foreground">
                  {q.ai_model && <>AI: {q.ai_model}{q.ai_confidence != null && ` · confidence ${Math.round(q.ai_confidence * 100)}%`}</>}
                  {q.last_error && <span className="text-destructive"> · last error: {q.last_error}</span>}
                </p>
              )}
              {q.rubric && <details className="text-xs"><summary className="cursor-pointer text-muted-foreground">Rubric</summary><p className="mt-1 whitespace-pre-wrap">{q.rubric}</p></details>}
              <GradeForm attemptId={attemptId} questionId={q.id} points={q.points} max={q.max_points ?? 1} feedback={q.feedback ?? null} />
            </div>
          )} />
        ) : <p className="text-sm text-muted-foreground">This attempt is still in progress (deadline {view.attempt.deadline_at ? formatDateTime(view.attempt.deadline_at) : "none"}).</p>}
        <Card className="h-fit">
          <CardHeader><CardTitle className="flex items-center gap-2 text-base"><ShieldAlert className="size-4" /> Integrity
            {view.attempt.flagged && <Badge variant="destructive">flagged</Badge>}</CardTitle></CardHeader>
          <CardContent className="flex flex-col gap-2 text-sm">
            <p className="text-muted-foreground">{view.attempt.focus_losses} focus losses · {view.attempt.paste_events} pastes</p>
            <ol className="flex max-h-96 flex-col gap-1 overflow-auto text-xs">
              {view.events.map((e, i) => (
                <li key={i} className="flex justify-between gap-2"><span>{EVENT_LABEL[e.kind] ?? e.kind}</span>
                  <span className="tabular-nums text-muted-foreground">{new Date(e.at).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata" })}</span></li>
              ))}
              {view.events.length === 0 && <li className="text-muted-foreground">No signals recorded.</li>}
            </ol>
            <p className="pt-2 text-xs text-muted-foreground">Signals are evidence for a human decision, not proof: a notification or a second monitor also blurs the window.</p>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
