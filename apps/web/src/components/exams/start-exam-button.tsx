"use client";
import { useActionState, useState } from "react";
import { Play } from "lucide-react";
import { SubmitButton } from "@/components/submit-button";
import { idleState } from "@/lib/action-state";
import { startExam } from "@/app/exams/actions";

/** One idempotency key per page view: double clicks and retries resume the same attempt. */
export function StartExamButton({ examId, label }: { examId: string; label: string }) {
  const [key] = useState(() => crypto.randomUUID());
  const [state, formAction] = useActionState(startExam, idleState);
  return (
    <form action={formAction} className="flex flex-col gap-2">
      <input type="hidden" name="examId" value={examId} />
      <input type="hidden" name="idempotencyKey" value={key} />
      <SubmitButton size="lg" pendingText="Starting…"><Play /> {label}</SubmitButton>
      {state.status === "error" && <p role="alert" className="text-sm text-destructive">{state.message}</p>}
    </form>
  );
}
