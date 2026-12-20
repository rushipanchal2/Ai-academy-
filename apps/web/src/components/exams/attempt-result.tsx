import { Bot, CheckCircle2, Clock, Hourglass, MinusCircle, UserCheck, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Markdown } from "@/components/markdown";
import { ProgressRing } from "@/components/progress-ring";
import { cn, formatDateTime } from "@/lib/utils";
import { KIND_LABEL, STATUS_LABEL, type AttemptView } from "@/lib/exams/types";

type Q = AttemptView["questions"][number];

function Verdict({ q }: { q: Q }) {
  if (q.grade_status === "queued") return <Badge variant="secondary"><Hourglass className="mr-1 size-3" />Grading</Badge>;
  if (q.grade_status === "needs_review") return <Badge variant="secondary"><UserCheck className="mr-1 size-3" />Instructor review</Badge>;
  const max = q.max_points ?? 0, got = q.points ?? 0;
  const Icon = got >= max ? CheckCircle2 : got > 0 ? MinusCircle : XCircle;
  return (
    <span className={cn("flex items-center gap-1.5 text-sm font-medium tabular-nums",
      got >= max ? "text-success" : got > 0 ? "text-warning" : "text-destructive")}>
      <Icon className="size-4" /> {got}/{max}
    </span>
  );
}

function Response({ q }: { q: Q }) {
  if (q.options) {
    const picked = new Set(Array.isArray(q.response) ? q.response : []);
    const correct = new Set(q.correct_option_ids ?? []);
    return (
      <ul className="flex flex-col gap-1.5">
        {q.options.map((o) => (
          <li key={o.id} className={cn("flex items-start gap-2 rounded-lg border px-3 py-2 text-sm",
            correct.has(o.id) ? "border-success/50 bg-success/5" : picked.has(o.id) ? "border-destructive/40 bg-destructive/5" : "border-border")}>
            <span className={cn("mt-0.5 size-3.5 shrink-0 rounded-full border", picked.has(o.id) ? "border-primary bg-primary" : "border-muted-foreground/40")} aria-hidden />
            <span className="flex-1">{o.text}</span>
            {picked.has(o.id) && <span className="text-xs text-muted-foreground">your pick</span>}
            {correct.has(o.id) && <CheckCircle2 className="size-4 text-success" aria-label="correct" />}
          </li>
        ))}
      </ul>
    );
  }
  const text = typeof q.response === "string" ? q.response : "";
  if (!text.trim()) return <p className="text-sm italic text-muted-foreground">No answer.</p>;
  return q.kind === "code"
    ? <pre className="max-h-96 overflow-auto rounded-lg bg-zinc-950 p-4 font-mono text-[13px] leading-relaxed text-zinc-100">{text}</pre>
    : <p className="whitespace-pre-wrap rounded-lg bg-muted/40 p-3 text-sm leading-relaxed">{text}</p>;
}

/** Finished attempt. `staffSlot` renders per-question grading controls on the admin review page. */
export function AttemptResult({ view, staffSlot }: { view: AttemptView; staffSlot?: (q: Q) => React.ReactNode }) {
  const { attempt, exam } = view;
  const pctScore = attempt.max_score ? Math.round(((attempt.score ?? 0) / attempt.max_score) * 100) : 0;
  const pending = attempt.status === "grading" || attempt.status === "needs_review";
  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-5 rounded-2xl border border-border bg-card p-6 shadow-sm sm:flex-row sm:items-center">
        <ProgressRing value={pctScore} size={96} stroke={8}>
          <span className="text-xl font-semibold tabular-nums">{pctScore}%</span>
        </ProgressRing>
        <div className="flex flex-1 flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-xl font-semibold tracking-tight">
              {pending ? "Submitted" : attempt.passed ? "Passed" : "Not passed"}
            </h2>
            <Badge variant={attempt.passed ? "default" : pending ? "secondary" : "destructive"}>{STATUS_LABEL[attempt.status]}</Badge>
            {attempt.auto_submitted && <Badge variant="outline"><Clock className="mr-1 size-3" />Auto-submitted at time-up</Badge>}
            {attempt.is_preview && <Badge variant="outline">Staff preview</Badge>}
          </div>
          <p className="text-sm text-muted-foreground">
            Score <span className="font-medium tabular-nums text-foreground">{attempt.score ?? 0}/{attempt.max_score}</span>
            {" · "}pass mark {exam.pass_pct}% · attempt {attempt.attempt_no}
            {attempt.submitted_at && <> · submitted {formatDateTime(attempt.submitted_at)}</>}
          </p>
          {attempt.status === "grading" && (
            <p className="flex items-center gap-1.5 text-sm text-muted-foreground"><Bot className="size-4" />
              Written and code answers are being graded. The score so far counts the auto-graded questions; refresh in a minute
              {" "}(we also email you).
            </p>
          )}
          {attempt.status === "needs_review" && (
            <p className="flex items-center gap-1.5 text-sm text-muted-foreground"><UserCheck className="size-4" />
              An instructor is reviewing some answers. Your final score appears here once they are done.
            </p>
          )}
        </div>
      </section>

      {!view.reveal && (
        <p className="rounded-lg border border-border bg-muted/30 px-4 py-3 text-sm text-muted-foreground">
          {exam.reveal === "never" ? "Correct answers are not shown for this exam." : `Correct answers are shown after the exam closes${exam.closes_at ? ` (${formatDateTime(exam.closes_at)})` : ""}.`}
        </p>
      )}

      <ol className="flex flex-col gap-4">
        {view.questions.map((q, i) => (
          <li key={q.id} className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-5">
            <div className="flex items-start justify-between gap-3">
              <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">Q{i + 1} · {KIND_LABEL[q.kind]}</p>
              <Verdict q={q} />
            </div>
            <Markdown className="prose-sm">{q.prompt}</Markdown>
            <Response q={q} />
            {q.accepted_answers && <p className="text-sm"><span className="text-muted-foreground">Accepted: </span>{q.accepted_answers.join(" · ")}</p>}
            {q.feedback && (
              <div className="rounded-lg border border-primary/20 bg-primary/5 p-3 text-sm">
                <p className="mb-1 flex items-center gap-1.5 text-xs font-medium text-primary">
                  {q.grade_status === "manual" ? <><UserCheck className="size-3.5" /> Instructor feedback</> : <><Bot className="size-3.5" /> Feedback</>}
                </p>
                <p className="whitespace-pre-wrap">{q.feedback}</p>
              </div>
            )}
            {q.explanation && <p className="text-sm text-muted-foreground"><span className="font-medium text-foreground">Why: </span>{q.explanation}</p>}
            {q.reference_answer && (
              <details className="text-sm">
                <summary className="cursor-pointer text-muted-foreground">Reference answer</summary>
                <pre className="mt-2 overflow-auto whitespace-pre-wrap rounded-lg bg-muted/40 p-3 font-mono text-[13px]">{q.reference_answer}</pre>
              </details>
            )}
            {staffSlot?.(q)}
          </li>
        ))}
      </ol>
    </div>
  );
}
