"use client";
import { useActionState } from "react";
import { SubmitButton } from "@/components/submit-button";
import { Input, Textarea } from "@/components/ui/input";
import { idleState } from "@/lib/action-state";
import { gradeAnswer } from "@/app/exams/actions";

/** Staff override for one answer. Prefilled with the current (auto/AI) grade, so "accept" is one click. */
export function GradeForm({ attemptId, questionId, points, max, feedback }: {
  attemptId: string; questionId: string; points: number | null; max: number; feedback: string | null;
}) {
  const [state, formAction] = useActionState(gradeAnswer, idleState);
  return (
    <form action={formAction} className="flex flex-col gap-2 rounded-lg border border-dashed border-border p-3">
      <input type="hidden" name="attemptId" value={attemptId} />
      <input type="hidden" name="questionId" value={questionId} />
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <label htmlFor={`p-${questionId}`} className="text-muted-foreground">Points</label>
        <Input id={`p-${questionId}`} name="points" type="number" min={0} max={max} defaultValue={points ?? 0} className="w-20" />
        <span className="text-muted-foreground">/ {max}</span>
        <SubmitButton size="sm" pendingText="Saving…" className="ml-auto">Save grade</SubmitButton>
      </div>
      <Textarea name="feedback" rows={2} defaultValue={feedback ?? ""} placeholder="Feedback to the learner" maxLength={5000} />
      {state.status === "ok" && <p className="text-xs text-success">{state.message}</p>}
      {state.status === "error" && <p role="alert" className="text-xs text-destructive">{state.message}</p>}
    </form>
  );
}
