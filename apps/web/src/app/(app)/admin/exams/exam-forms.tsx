"use client";
import { useActionState, useMemo, useState } from "react";
import { SubmitButton } from "@/components/submit-button";
import { FieldError, Input, Label, NativeSelect, Textarea } from "@/components/ui/input";
import { idleState } from "@/lib/action-state";
import { questionSet } from "@academy/shared/exams";
import { saveExamQuestions, saveExamSettings } from "@/app/exams/actions";
import type { StaffExam } from "@/lib/exams/types";

export function NewExamForm({ courses }: { courses: { id: string; title: string }[] }) {
  const [state, formAction] = useActionState(saveExamSettings, idleState);
  const fe = state.status === "error" ? state.fieldErrors : undefined;
  return (
    <form action={formAction} className="grid gap-4 sm:grid-cols-[1fr_1fr_160px_auto] sm:items-end">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="courseId">Course</Label>
        <NativeSelect id="courseId" name="courseId" required>{courses.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}</NativeSelect>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="title">Title</Label>
        <Input id="title" name="title" required minLength={3} maxLength={160} placeholder="Module 2 checkpoint" aria-invalid={!!fe?.title} />
        <FieldError errors={fe?.title} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="duration_minutes">Minutes</Label>
        <Input id="duration_minutes" name="duration_minutes" type="number" min={1} max={600} defaultValue={30} />
      </div>
      <input type="hidden" name="shuffle_questions" value="true" />
      <input type="hidden" name="shuffle_options" value="true" />
      <input type="hidden" name="max_attempts" value="2" />
      <SubmitButton pendingText="Creating…">Create draft</SubmitButton>
      {state.status === "error" && !fe && <p role="alert" className="text-sm text-destructive sm:col-span-4">{state.message}</p>}
    </form>
  );
}

const toLocal = (iso: string | null) => {
  if (!iso) return "";
  // Show IST wall time in the datetime-local input (the server reads it back as +05:30).
  const d = new Date(new Date(iso).getTime() + 5.5 * 3600_000);
  return d.toISOString().slice(0, 16);
};

export function ExamSettingsForm({ exam }: { exam: StaffExam }) {
  const [state, formAction] = useActionState(saveExamSettings, idleState);
  const fe = state.status === "error" ? state.fieldErrors : undefined;
  return (
    <form action={formAction} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <input type="hidden" name="examId" value={exam.id} />
      <input type="hidden" name="courseId" value={exam.course_id} />
      <div className="flex flex-col gap-1.5 sm:col-span-2">
        <Label htmlFor="title">Title</Label>
        <Input id="title" name="title" defaultValue={exam.title} required minLength={3} maxLength={160} aria-invalid={!!fe?.title} />
        <FieldError errors={fe?.title} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="duration_minutes">Time limit (minutes)</Label>
        <Input id="duration_minutes" name="duration_minutes" type="number" min={1} max={600} defaultValue={exam.duration_minutes ?? ""} placeholder="Untimed" />
        <FieldError errors={fe?.duration_minutes} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="pass_pct">Pass mark (%)</Label>
        <Input id="pass_pct" name="pass_pct" type="number" min={0} max={100} defaultValue={exam.pass_pct} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="max_attempts">Max attempts</Label>
        <Input id="max_attempts" name="max_attempts" type="number" min={1} max={50} defaultValue={exam.max_attempts ?? ""} placeholder="Unlimited" />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="reveal">Show correct answers</Label>
        <NativeSelect id="reveal" name="reveal" defaultValue={exam.reveal}>
          <option value="after_submit">After submit</option>
          <option value="after_close">After the exam closes</option>
          <option value="never">Never</option>
        </NativeSelect>
        <FieldError errors={fe?.reveal} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="opens_at">Opens (IST)</Label>
        <Input id="opens_at" name="opens_at" type="datetime-local" defaultValue={toLocal(exam.opens_at)} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="closes_at">Closes (IST)</Label>
        <Input id="closes_at" name="closes_at" type="datetime-local" defaultValue={toLocal(exam.closes_at)} />
        <FieldError errors={fe?.closes_at} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="flag_threshold">Flag after N integrity signals</Label>
        <Input id="flag_threshold" name="flag_threshold" type="number" min={1} max={100} defaultValue={exam.flag_threshold} />
      </div>
      <div className="flex flex-col justify-end gap-2 text-sm">
        <label className="flex items-center gap-2"><input type="checkbox" name="shuffle_questions" defaultChecked={exam.shuffle_questions} /> Shuffle questions</label>
        <label className="flex items-center gap-2"><input type="checkbox" name="shuffle_options" defaultChecked={exam.shuffle_options} /> Shuffle options</label>
      </div>
      <div className="flex flex-col gap-1.5 sm:col-span-2 lg:col-span-4">
        <Label htmlFor="description_md">Instructions (Markdown)</Label>
        <Textarea id="description_md" name="description_md" rows={3} defaultValue={exam.description_md ?? ""} />
      </div>
      <div className="flex items-center gap-3 sm:col-span-2 lg:col-span-4">
        <SubmitButton pendingText="Saving…">Save settings</SubmitButton>
        {state.status === "ok" && <span className="text-sm text-success">{state.message}</span>}
        {state.status === "error" && <span role="alert" className="text-sm text-destructive">{state.message}</span>}
      </div>
    </form>
  );
}

const TEMPLATE = [
  { kind: "single", prompt: "Which metric rewards ranking the first relevant document higher?", points: 1,
    options: [{ id: "a", text: "MRR" }, { id: "b", text: "BLEU" }, { id: "c", text: "Perplexity" }], correct_option_ids: ["a"],
    explanation: "MRR averages 1/rank of the first relevant hit." },
  { kind: "multi", prompt: "Which reduce hallucination in RAG answers?", points: 2,
    options: [{ id: "a", text: "Citing retrieved chunks" }, { id: "b", text: "Higher temperature" }, { id: "c", text: "Answer-only-from-context instructions" }],
    correct_option_ids: ["a", "c"] },
  { kind: "short", prompt: "Acronym for the fusion method that merges BM25 and vector rankings by reciprocal rank?", accepted_answers: ["RRF"] },
  { kind: "descriptive", prompt: "When would you add a reranker to a RAG pipeline, and what does it cost you?", points: 5,
    rubric: "Full marks: precision@k / top-k quality motivation; cross-encoder scoring query+doc jointly; latency/cost trade-off; when NOT to (small corpora, tight latency). Partial for 2 of 4.",
    reference_answer: "Add a cross-encoder reranker when first-stage recall is fine but top-k precision is poor..." },
  { kind: "code", language: "python", prompt: "Implement `cosine(a, b)` for two equal-length float lists.", points: 5,
    rubric: "Correct dot product and norms (3); handles zero vectors without ZeroDivisionError (1); O(n), no numpy required (1).",
    starter_code: "def cosine(a: list[float], b: list[float]) -> float:\n    ..." },
];

export function QuestionsEditor({ exam }: { exam: StaffExam }) {
  const [state, formAction] = useActionState(saveExamQuestions, idleState);
  const initial = exam.questions.length ? JSON.stringify(exam.questions.map((q) => Object.fromEntries(Object.entries(q).filter(([k]) => k !== "id" && k !== "position"))), null, 2) : JSON.stringify(TEMPLATE, null, 2);
  const [text, setText] = useState(initial);
  const check = useMemo(() => {
    let raw: unknown;
    try { raw = JSON.parse(text); } catch (e) { return { ok: false as const, errors: [`JSON: ${(e as Error).message}`] }; }
    const r = questionSet.safeParse(raw);
    if (r.success) return { ok: true as const, count: r.data.length, points: r.data.reduce((s, q) => s + q.points, 0) };
    return { ok: false as const, errors: r.error.issues.slice(0, 6).map((i) => `#${Number(i.path[0]) + 1} ${i.path.slice(1).join(".")}: ${i.message}`) };
  }, [text]);

  if (exam.locked) {
    return <p className="text-sm text-muted-foreground">Questions are locked because learners have attempted this exam. Duplicate the exam to change them.</p>;
  }
  return (
    <form action={formAction} className="flex flex-col gap-3">
      <input type="hidden" name="examId" value={exam.id} />
      <p className="text-xs text-muted-foreground">
        JSON array. Kinds: <code>single</code>, <code>multi</code> (options + correct_option_ids), <code>short</code> (accepted_answers, case/space-insensitive),
        {" "}<code>descriptive</code> (rubric, optional reference_answer), <code>code</code> (language, rubric, optional starter_code). Rubrics and references are never shown to learners before submit.
      </p>
      <Textarea name="questions" value={text} onChange={(e) => setText(e.target.value)} rows={22} spellCheck={false}
        className="font-mono text-xs leading-relaxed" aria-invalid={!check.ok} />
      <div className="flex flex-wrap items-center gap-3">
        <SubmitButton disabled={!check.ok} pendingText="Saving…">Save questions</SubmitButton>
        {check.ok ? <span className="text-sm text-muted-foreground">{check.count} questions · {check.points} points</span>
          : <ul className="text-xs text-destructive">{check.errors.map((e) => <li key={e}>{e}</li>)}</ul>}
        {state.status === "ok" && <span className="text-sm text-success">{state.message}</span>}
        {state.status === "error" && <span role="alert" className="text-sm text-destructive">{state.message}</span>}
      </div>
    </form>
  );
}
