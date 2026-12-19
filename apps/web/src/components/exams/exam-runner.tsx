"use client";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { AlertTriangle, CheckCircle2, ChevronLeft, ChevronRight, CloudOff, Flag, Loader2, Maximize, Send, Timer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Markdown } from "@/components/markdown";
import { Progress } from "@/components/ui/progress";
import { idleState } from "@/lib/action-state";
import { cn } from "@/lib/utils";
import type { AttemptView, ResponseValue } from "@/lib/exams/types";
import { KIND_LABEL } from "@/lib/exams/types";
import { logExamEvent, saveAnswer, submitExam } from "@/app/exams/actions";

type SaveState = "idle" | "saving" | "saved" | "error";

const filled = (v: ResponseValue | undefined) => (Array.isArray(v) ? v.length > 0 : typeof v === "string" ? v.trim() !== "" : false);
/** Untouched starter code is not an answer (not counted, not sent to the grader). */
const isAnswered = (q: { starter_code?: string }, v: ResponseValue | undefined) => filled(v) && !(typeof v === "string" && q.starter_code && v.trim() === q.starter_code.trim());
const fmt = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return `${h ? `${h}:` : ""}${String(m).padStart(h ? 2 : 1, "0")}:${String(sec).padStart(2, "0")}`;
};
const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };

/**
 * Timed exam runner. The server owns the clock (deadline + skew from server_now); answers autosave per question;
 * tab switches / pastes / fullscreen exits are reported (not blocked) and counted against the exam's flag threshold.
 */
export function ExamRunner({ view }: { view: AttemptView }) {
  const { attempt, exam, questions } = view;
  const [responses, setResponses] = useState<Record<string, ResponseValue>>(() =>
    Object.fromEntries(questions.map((q) => [q.id, q.response ?? (q.kind === "code" ? q.starter_code ?? "" : null)])));
  const [idx, setIdx] = useState(0);
  const [flags, setFlags] = useState<Set<string>>(new Set());
  const [save, setSave] = useState<Record<string, SaveState>>({});
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [signals, setSignals] = useState(attempt.focus_losses + attempt.paste_events);
  const [submitting, startSubmit] = useTransition();
  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const submitted = useRef(false);

  // Server-synced clock: skew measured once at load.
  const [skew] = useState(() => new Date(attempt.server_now).getTime() - Date.now());
  const deadline = attempt.deadline_at ? new Date(attempt.deadline_at).getTime() : null;
  const [now, setNow] = useState(() => Date.now() + skew);
  useEffect(() => {
    if (!deadline) return;
    const t = setInterval(() => setNow(Date.now() + skew), 500);
    return () => clearInterval(t);
  }, [deadline, skew]);
  const left = deadline ? deadline - now : null;

  const doSubmit = useCallback(() => {
    if (submitted.current) return;
    submitted.current = true;
    Object.values(timers.current).forEach(clearTimeout);
    startSubmit(async () => {
      const final = Object.fromEntries(questions.filter((q) => isAnswered(q, responses[q.id])).map((q) => [q.id, responses[q.id] ?? null]));
      const r = await submitExam(idleState, fd({ attemptId: attempt.id, responses: JSON.stringify(final) }));
      if (r.status === "error") { submitted.current = false; setError(r.message); }
      // ok: the action refreshes the page, which now renders the result.
    });
  }, [attempt.id, questions, responses]);

  // Auto-submit at zero (server also finalises overdue attempts on its own).
  useEffect(() => { if (left !== null && left <= 0) doSubmit(); }, [left, doSubmit]);

  const persist = useCallback((qid: string, value: ResponseValue) => {
    clearTimeout(timers.current[qid]);
    setSave((s) => ({ ...s, [qid]: "saving" }));
    timers.current[qid] = setTimeout(async () => {
      const r = await saveAnswer(idleState, fd({ attemptId: attempt.id, questionId: qid, response: JSON.stringify(value) })).catch(() => null);
      if (r?.status === "ok") return setSave((s) => ({ ...s, [qid]: "saved" }));
      setSave((s) => ({ ...s, [qid]: "error" }));
      if (r?.status === "error" && /time is up|already submitted/i.test(r.message)) doSubmit();
    }, 700);
  }, [attempt.id, doSubmit]);

  const setAnswer = (qid: string, value: ResponseValue) => {
    setResponses((r) => ({ ...r, [qid]: value }));
    persist(qid, value);
  };

  // Integrity signals.
  useEffect(() => {
    const report = (kind: "blur" | "hidden" | "paste" | "copy" | "fullscreen_exit" | "context_menu") => {
      if (submitted.current) return;
      if (kind !== "copy" && kind !== "context_menu") setSignals((n) => n + 1);
      void logExamEvent(idleState, fd({ attemptId: attempt.id, kind })).catch(() => {});
    };
    let blurTimer: ReturnType<typeof setTimeout> | undefined;
    const onVis = () => { if (document.visibilityState === "hidden") { clearTimeout(blurTimer); report("hidden"); } };
    const onBlur = () => { blurTimer = setTimeout(() => { if (document.visibilityState === "visible") report("blur"); }, 300); };
    const onPaste = () => report("paste");
    const onCopy = () => report("copy");
    const onMenu = () => report("context_menu");
    const onFs = () => { if (!document.fullscreenElement) report("fullscreen_exit"); };
    const onUnload = (e: BeforeUnloadEvent) => { if (!submitted.current) e.preventDefault(); };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("blur", onBlur);
    document.addEventListener("paste", onPaste);
    document.addEventListener("copy", onCopy);
    document.addEventListener("contextmenu", onMenu);
    document.addEventListener("fullscreenchange", onFs);
    window.addEventListener("beforeunload", onUnload);
    return () => {
      clearTimeout(blurTimer);
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("paste", onPaste);
      document.removeEventListener("copy", onCopy);
      document.removeEventListener("contextmenu", onMenu);
      document.removeEventListener("fullscreenchange", onFs);
      window.removeEventListener("beforeunload", onUnload);
    };
  }, [attempt.id]);

  const q = questions[idx]!;
  const value = responses[q.id];
  const done = questions.filter((x) => isAnswered(x, responses[x.id])).length;
  const unanswered = questions.length - done;
  const urgent = left !== null && left < 60_000;
  const anyError = Object.values(save).includes("error");

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-5">
      {/* Sticky exam bar */}
      <div className="sticky top-14 z-30 -mx-4 flex flex-wrap items-center gap-3 border-b border-border bg-background/90 px-4 py-3 backdrop-blur md:top-0 md:mx-0 md:rounded-xl md:border">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{exam.title}</p>
          <div className="mt-1 flex items-center gap-2">
            <Progress value={(done / questions.length) * 100} className="h-1.5 max-w-48" />
            <span className="text-xs tabular-nums text-muted-foreground">{done}/{questions.length} answered</span>
          </div>
        </div>
        <span className={cn("flex items-center gap-1.5 text-xs text-muted-foreground", anyError && "text-destructive")} aria-live="polite">
          {anyError ? <><CloudOff className="size-3.5" /> Not saved yet, will be sent on submit</>
            : Object.values(save).includes("saving") ? <><Loader2 className="size-3.5 animate-spin" /> Saving…</>
            : Object.keys(save).length ? <><CheckCircle2 className="size-3.5 text-success" /> All changes saved</> : null}
        </span>
        {left !== null ? (
          <span role="timer" aria-label="Time left"
            className={cn("flex items-center gap-1.5 rounded-lg border px-3 py-1.5 font-mono text-sm font-semibold tabular-nums",
              urgent ? "animate-pulse border-destructive/50 bg-destructive/10 text-destructive" : left < 300_000 ? "border-warning/50 bg-warning/10" : "border-border")}>
            <Timer className="size-4" /> {fmt(left)}
          </span>
        ) : <span className="rounded-lg border border-border px-3 py-1.5 text-xs text-muted-foreground">Untimed</span>}
        <Button onClick={() => setConfirming(true)} disabled={submitting}>
          {submitting ? <Loader2 className="animate-spin" /> : <Send />} Submit
        </Button>
      </div>

      {signals > 0 && (
        <p className="flex items-center gap-2 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-xs">
          <AlertTriangle className="size-4 text-warning" />
          Leaving the exam tab, exiting fullscreen and pasting are recorded ({signals} so far) and shown to your instructor.
        </p>
      )}
      {error && <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}

      <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_200px]">
        <section className="flex min-w-0 flex-col gap-5 rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-7">
          <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
            <span className="font-medium uppercase tracking-wider">Question {idx + 1} of {questions.length} · {KIND_LABEL[q.kind]}</span>
            <span className="tabular-nums">{q.points} {q.points === 1 ? "point" : "points"}</span>
          </div>
          <Markdown className="prose-sm sm:prose-base">{q.prompt}</Markdown>

          {(q.kind === "single" || q.kind === "multi") && (
            <fieldset className="flex flex-col gap-2.5">
              <legend className="sr-only">Options</legend>
              {q.kind === "multi" && <p className="text-xs text-muted-foreground">Select all that apply.</p>}
              {q.options!.map((o) => {
                const sel = Array.isArray(value) && value.includes(o.id);
                return (
                  <label key={o.id} className={cn("flex cursor-pointer items-start gap-3 rounded-xl border px-4 py-3 text-sm transition-colors",
                    sel ? "border-primary bg-primary/5 ring-1 ring-primary/40" : "border-border hover:bg-accent/40")}>
                    <input type={q.kind === "single" ? "radio" : "checkbox"} name={q.id} checked={sel} className="mt-0.5 accent-[var(--color-primary)]"
                      onChange={() => {
                        const cur = Array.isArray(value) ? value : [];
                        setAnswer(q.id, q.kind === "single" ? [o.id] : sel ? cur.filter((x) => x !== o.id) : [...cur, o.id]);
                      }} />
                    <span>{o.text}</span>
                  </label>
                );
              })}
            </fieldset>
          )}
          {q.kind === "short" && (
            <input value={typeof value === "string" ? value : ""} maxLength={500} placeholder="Your answer"
              onChange={(e) => setAnswer(q.id, e.target.value)}
              className="h-11 rounded-lg border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" />
          )}
          {q.kind === "descriptive" && (
            <textarea value={typeof value === "string" ? value : ""} maxLength={20000} rows={10} placeholder="Write your answer…"
              onChange={(e) => setAnswer(q.id, e.target.value)}
              className="min-h-56 rounded-lg border border-input bg-background p-3 text-sm leading-relaxed outline-none focus-visible:ring-2 focus-visible:ring-ring" />
          )}
          {q.kind === "code" && (
            <div className="overflow-hidden rounded-xl border border-border bg-zinc-950">
              <div className="flex items-center justify-between border-b border-white/10 px-3 py-1.5 text-xs text-zinc-400">
                <span className="font-mono">{q.language}</span><span>Not executed: graded by reading</span>
              </div>
              <textarea value={typeof value === "string" ? value : ""} maxLength={50000} rows={16} spellCheck={false}
                aria-label="Code answer"
                onChange={(e) => setAnswer(q.id, e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== "Tab" || e.shiftKey) return;
                  e.preventDefault();
                  const el = e.currentTarget, s = el.selectionStart, v = el.value;
                  setAnswer(q.id, `${v.slice(0, s)}  ${v.slice(el.selectionEnd)}`);
                  requestAnimationFrame(() => { el.selectionStart = el.selectionEnd = s + 2; });
                }}
                className="block min-h-72 w-full resize-y bg-transparent p-4 font-mono text-[13px] leading-relaxed text-zinc-100 outline-none" />
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
            <Button variant="outline" onClick={() => setIdx((i) => Math.max(0, i - 1))} disabled={idx === 0}><ChevronLeft /> Previous</Button>
            <Button variant="ghost" size="sm" onClick={() => setFlags((f) => { const n = new Set(f); if (n.has(q.id)) n.delete(q.id); else n.add(q.id); return n; })}>
              <Flag className={cn(flags.has(q.id) && "fill-warning text-warning")} /> {flags.has(q.id) ? "Flagged" : "Flag for review"}
            </Button>
            {idx < questions.length - 1
              ? <Button onClick={() => setIdx((i) => i + 1)}>Next <ChevronRight /></Button>
              : <Button onClick={() => setConfirming(true)}><Send /> Review & submit</Button>}
          </div>
        </section>

        <aside className="flex flex-col gap-4">
          <div className="rounded-2xl border border-border bg-card p-4">
            <p className="mb-3 text-xs font-medium uppercase tracking-wider text-muted-foreground">Questions</p>
            <div className="grid grid-cols-5 gap-1.5">
              {questions.map((x, i) => (
                <button key={x.id} onClick={() => setIdx(i)} aria-label={`Question ${i + 1}${isAnswered(x, responses[x.id]) ? ", answered" : ""}`}
                  aria-current={i === idx ? "step" : undefined}
                  className={cn("relative grid h-9 place-items-center rounded-lg border text-xs font-medium tabular-nums transition-colors",
                    i === idx ? "border-primary ring-2 ring-primary/40" : "border-border",
                    isAnswered(x, responses[x.id]) ? "bg-primary/10 text-primary" : "hover:bg-accent/50")}>
                  {i + 1}
                  {flags.has(x.id) && <span className="absolute -right-1 -top-1 size-2.5 rounded-full bg-warning" />}
                </button>
              ))}
            </div>
            <div className="mt-3 flex flex-col gap-1 text-[11px] text-muted-foreground">
              <span><span className="mr-1.5 inline-block size-2 rounded-sm bg-primary/40" />Answered</span>
              <span><span className="mr-1.5 inline-block size-2 rounded-full bg-warning" />Flagged for review</span>
            </div>
          </div>
          <Button variant="outline" size="sm" onClick={() => document.documentElement.requestFullscreen?.().catch(() => {})}>
            <Maximize /> Fullscreen
          </Button>
        </aside>
      </div>

      {confirming && (
        <div role="dialog" aria-modal="true" aria-labelledby="confirm-title" className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4"
          onKeyDown={(e) => { if (e.key === "Escape") setConfirming(false); }}>
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-6 shadow-xl">
            <h2 id="confirm-title" className="text-lg font-semibold">Submit your exam?</h2>
            <p className="mt-2 text-sm text-muted-foreground">
              {unanswered > 0 ? `${unanswered} question${unanswered === 1 ? " is" : "s are"} unanswered` : "All questions are answered"}
              {flags.size > 0 ? ` and ${flags.size} flagged for review` : ""}. You can&apos;t change answers after submitting.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="outline" onClick={() => setConfirming(false)} autoFocus>Keep working</Button>
              <Button onClick={() => { setConfirming(false); doSubmit(); }}><Send /> Submit</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
