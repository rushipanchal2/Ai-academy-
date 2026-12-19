"use client";
import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { Check, CheckCircle2, Loader2, RotateCcw, Trophy, X, XCircle } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { ProgressRing } from "@/components/progress-ring";
import { idleState } from "@/lib/action-state";
import { cn } from "@/lib/utils";
import type { QuizQuestion } from "@/lib/database.types";
import { submitQuiz, type QuizResult } from "@/app/learn/actions";

type Props = {
  lessonId: string;
  questions: QuizQuestion[];
  passPct: number;
  nextHref?: string;
  enrolled: boolean;
  lastAttempt: { score: number; max_score: number; passed: boolean } | null;
};

export function QuizRunner({ lessonId, questions, passPct, nextHref, enrolled, lastAttempt }: Props) {
  const [answers, setAnswers] = useState<Record<string, string[]>>({});
  const [result, setResult] = useState<QuizResult | null>(null);
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const answered = questions.filter((q) => (answers[q.id]?.length ?? 0) > 0).length;
  const byId = useMemo(() => new Map(result?.results.map((r) => [r.question_id, r]) ?? []), [result]);

  const toggle = (q: QuizQuestion, opt: string) => {
    if (result) return;
    setAnswers((a) => {
      const cur = a[q.id] ?? [];
      if (!q.multi) return { ...a, [q.id]: [opt] };
      return { ...a, [q.id]: cur.includes(opt) ? cur.filter((x) => x !== opt) : [...cur, opt] };
    });
  };

  const submit = () =>
    start(async () => {
      setError(null);
      const f = new FormData();
      f.set("lessonId", lessonId);
      f.set("idempotencyKey", key);
      f.set("answers", JSON.stringify(answers));
      const r = await submitQuiz(idleState, f);
      if (r.status === "error") return setError(r.message);
      if (r.status === "ok" && r.data) {
        setResult(r.data);
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
    });

  const retake = () => {
    setAnswers({});
    setResult(null);
    setKey(crypto.randomUUID()); // new attempt => new idempotency key
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  return (
    <div className="flex flex-col gap-6">
      {result ? (
        <div className={cn("animate-pop flex flex-col items-center gap-4 rounded-2xl border p-6 text-center sm:flex-row sm:text-left",
          result.passed ? "border-success/40 bg-success/10" : "border-warning/50 bg-warning/10")}>
          <ProgressRing value={Math.round((result.score / result.max_score) * 100)} size={84} stroke={8} />
          <div className="flex-1">
            <p className="flex items-center justify-center gap-2 text-lg font-semibold sm:justify-start">
              {result.passed ? <><Trophy className="size-5 text-success" /> Passed!</> : "Not quite yet"}
            </p>
            <p className="text-sm text-muted-foreground">
              You scored {result.score}/{result.max_score}. Pass mark is {result.pass_pct}%.
              {result.passed ? (enrolled ? " This lesson is now marked complete." : " Enroll to save your progress.") : " Review the explanations below and try again."}
            </p>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" onClick={retake}><RotateCcw /> Retake</Button>
            {result.passed && nextHref && <Link href={nextHref} className={buttonVariants()}>Next lesson →</Link>}
          </div>
        </div>
      ) : lastAttempt ? (
        <div className="flex items-center gap-3 rounded-xl border border-border bg-muted/40 px-4 py-3 text-sm">
          {lastAttempt.passed ? <CheckCircle2 className="size-4 text-success" /> : <XCircle className="size-4 text-warning" />}
          Last attempt: {lastAttempt.score}/{lastAttempt.max_score} ({lastAttempt.passed ? "passed" : "not passed"}). Pass mark {passPct}%.
        </div>
      ) : null}

      <ol className="flex flex-col gap-4">
        {questions.map((q, i) => {
          const r = byId.get(q.id);
          const sel = answers[q.id] ?? [];
          return (
            <li key={q.id} className={cn("rounded-2xl border bg-card p-5 transition-colors",
              r ? (r.correct ? "border-success/50" : "border-destructive/50") : "border-border")}>
              <div className="mb-4 flex items-start gap-3">
                <span className="grid size-7 shrink-0 place-items-center rounded-full bg-primary/10 text-xs font-semibold text-primary">{i + 1}</span>
                <div className="flex-1">
                  <p className="font-medium leading-snug">{q.prompt}</p>
                  {q.multi && <p className="mt-0.5 text-xs text-muted-foreground">Select all that apply</p>}
                </div>
                {r && (r.correct ? <Check className="size-5 text-success" /> : <X className="size-5 text-destructive" />)}
              </div>
              <div role={q.multi ? "group" : "radiogroup"} aria-label={`Question ${i + 1}`} className="grid gap-2">
                {q.options.map((o) => {
                  const chosen = sel.includes(o.id);
                  const isCorrect = r?.correct_option_ids.includes(o.id);
                  const wasChosen = r?.selected.includes(o.id);
                  return (
                    <button key={o.id} type="button" role={q.multi ? "checkbox" : "radio"} aria-checked={r ? !!wasChosen : chosen}
                      disabled={!!r} onClick={() => toggle(q, o.id)}
                      className={cn("flex items-center gap-3 rounded-xl border px-4 py-3 text-left text-sm transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        !r && (chosen ? "border-primary bg-primary/10 shadow-sm" : "border-border hover:border-primary/50 hover:bg-accent/40"),
                        r && isCorrect && "border-success bg-success/10",
                        r && wasChosen && !isCorrect && "border-destructive bg-destructive/10",
                        r && !isCorrect && !wasChosen && "border-border opacity-60")}>
                      <span className={cn("grid size-5 shrink-0 place-items-center border-2 transition-colors", q.multi ? "rounded-md" : "rounded-full",
                        (r ? wasChosen : chosen) ? "border-primary bg-primary text-primary-foreground" : "border-input")}>
                        {(r ? wasChosen : chosen) && <Check className="size-3" strokeWidth={3} />}
                      </span>
                      <span className="flex-1">{o.text}</span>
                      {r && isCorrect && <span className="text-xs font-medium text-success">Correct answer</span>}
                    </button>
                  );
                })}
              </div>
              {r?.explanation && (
                <p className="mt-4 rounded-lg bg-muted/60 p-3 text-sm text-muted-foreground"><span className="font-medium text-foreground">Why: </span>{r.explanation}</p>
              )}
            </li>
          );
        })}
      </ol>

      {!result && (
        <div className="sticky bottom-4 z-10 flex flex-col gap-3 rounded-2xl border border-border bg-background/90 p-4 shadow-xl backdrop-blur sm:flex-row sm:items-center">
          <div className="flex flex-1 items-center gap-3">
            <Progress value={(answered / Math.max(questions.length, 1)) * 100} />
            <span className="whitespace-nowrap text-sm tabular-nums text-muted-foreground">{answered}/{questions.length} answered</span>
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <Button size="lg" disabled={pending || answered < questions.length} onClick={submit}>
            {pending && <Loader2 className="animate-spin" />} Submit answers
          </Button>
        </div>
      )}
    </div>
  );
}
