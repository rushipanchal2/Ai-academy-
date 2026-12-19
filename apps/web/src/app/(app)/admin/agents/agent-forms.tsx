"use client";
import { useActionState, useMemo } from "react";
import { CardDeck as CardDeckSchema } from "@academy/shared/cards";
import { CardDeck } from "@/components/cards/card-deck";
import { SubmitButton } from "@/components/submit-button";
import { FieldError, Input, Label, NativeSelect, Textarea } from "@/components/ui/input";
import { idleState, type ActionState } from "@/lib/action-state";
import { decideReview, queuePlan, saveSettings } from "./actions";

function Status({ state }: { state: ActionState }) {
  if (state.status === "error") return <p role="alert" className="text-sm text-destructive">{state.message}</p>;
  if (state.status === "ok" && state.message) return <p role="status" className="text-sm text-emerald-600 dark:text-emerald-400">{state.message}</p>;
  return null;
}

export function DecideForm({ id, publishHint }: { id: string; publishHint: string }) {
  const [state, formAction] = useActionState(decideReview, idleState);
  return (
    <form action={formAction} className="flex flex-col gap-2">
      <input type="hidden" name="id" value={id} />
      <Input name="note" placeholder="Note (optional, saved in the audit log)" maxLength={1000} aria-label="Decision note" />
      <div className="flex flex-wrap items-center gap-2">
        <SubmitButton name="decision" value="approve" size="sm" pendingText="Saving…">Approve</SubmitButton>
        <SubmitButton name="decision" value="reject" size="sm" variant="outline" pendingText="Saving…">Reject</SubmitButton>
        <span className="text-xs text-muted-foreground">{publishHint}</span>
      </div>
      <Status state={state} />
    </form>
  );
}

export function DeckPreview({ deck, id }: { deck: unknown; id: string }) {
  const parsed = useMemo(() => CardDeckSchema.safeParse(deck), [deck]);
  if (!parsed.success) return <p className="text-sm text-destructive">This draft fails the CardDeck contract; reject it or re-queue the plan.</p>;
  return <CardDeck deck={parsed.data} storageKey={`review-preview:${id}`} />;
}

export type LessonOption = { id: string; label: string; kind: string };

export function PlanForm({ lessons }: { lessons: LessonOption[] }) {
  const [state, formAction] = useActionState(queuePlan, idleState);
  const fe = state.status === "error" ? state.fieldErrors : undefined;
  return (
    <form action={formAction} className="grid gap-3 sm:grid-cols-2">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="kind">Draft</Label>
        <NativeSelect id="kind" name="kind" defaultValue="card_deck">
          <option value="card_deck">Card deck (infographic lesson)</option>
          <option value="quiz">Quiz questions</option>
        </NativeSelect>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="targetLessonId">Publish into lesson (optional)</Label>
        <NativeSelect id="targetLessonId" name="targetLessonId" defaultValue="">
          <option value="">None: keep approved draft in the library</option>
          {lessons.map((l) => <option key={l.id} value={l.id}>{l.label} · {l.kind}</option>)}
        </NativeSelect>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="course">Course</Label>
        <Input id="course" name="course" required maxLength={120} placeholder="LLM Foundations for Builders" />
        <FieldError errors={fe?.course} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="lesson">Lesson / topic</Label>
        <Input id="lesson" name="lesson" required maxLength={160} placeholder="KV cache and why long prompts cost more" />
        <FieldError errors={fe?.lesson} />
      </div>
      <div className="flex flex-col gap-1.5 sm:col-span-2">
        <Label htmlFor="objectives">Learning objectives (one per line)</Label>
        <Textarea id="objectives" name="objectives" rows={3} required />
        <FieldError errors={fe?.objectives} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="level">Level</Label>
        <NativeSelect id="level" name="level" defaultValue="beginner">
          <option value="beginner">Beginner</option><option value="intermediate">Intermediate</option><option value="advanced">Advanced</option>
        </NativeSelect>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="count">Cards / questions</Label>
        <Input id="count" name="count" type="number" min={3} max={16} defaultValue={8} />
      </div>
      <div className="flex flex-col gap-1.5 sm:col-span-2">
        <Label htmlFor="sourceNotes">Source notes (optional: outline, your notes; public material only)</Label>
        <Textarea id="sourceNotes" name="sourceNotes" rows={4} maxLength={20000} />
      </div>
      <div className="flex items-center gap-3 sm:col-span-2">
        <SubmitButton pendingText="Queuing…">Queue draft</SubmitButton>
        <Status state={state} />
      </div>
    </form>
  );
}

export type SettingsValues = { paused: boolean; newsGate: string; newsDailyCap: number; newsAutoMinScore: number; contentDailyCap: number; digestEnabled: boolean };

export function SettingsForm({ v }: { v: SettingsValues }) {
  const [state, formAction] = useActionState(saveSettings, idleState);
  return (
    <form action={formAction} className="grid gap-3 sm:grid-cols-3">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="newsGate">AI news gate</Label>
        <NativeSelect id="newsGate" name="newsGate" defaultValue={v.newsGate}>
          <option value="off">Off: don&apos;t draft news</option>
          <option value="review">Review: I approve every short</option>
          <option value="auto">Auto: publish shorts that pass every check</option>
        </NativeSelect>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="newsDailyCap">News shorts / day</Label>
        <Input id="newsDailyCap" name="newsDailyCap" type="number" min={0} max={200} defaultValue={v.newsDailyCap} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="newsAutoMinScore">Auto-publish min critic score</Label>
        <Input id="newsAutoMinScore" name="newsAutoMinScore" type="number" step="0.05" min={0.5} max={1} defaultValue={v.newsAutoMinScore} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="contentDailyCap">Course drafts / day</Label>
        <Input id="contentDailyCap" name="contentDailyCap" type="number" min={0} max={100} defaultValue={v.contentDailyCap} />
      </div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="digestEnabled" defaultChecked={v.digestEnabled} />Draft daily digest (07:30 IST)</label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="paused" defaultChecked={v.paused} />Pause all pipelines</label>
      <div className="flex items-center gap-3 sm:col-span-3">
        <SubmitButton pendingText="Saving…" size="sm">Save settings</SubmitButton>
        <Status state={state} />
      </div>
    </form>
  );
}
