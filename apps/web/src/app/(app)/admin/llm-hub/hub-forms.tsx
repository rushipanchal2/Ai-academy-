"use client";
import { startTransition, useActionState, useMemo, type FormEvent } from "react";
import { CheckCircle2, CircleAlert, Shuffle, Zap } from "lucide-react";
import { CardDeck as CardDeckSchema, type CardDeck as Deck } from "@academy/shared/cards";
import { CardDeck } from "@/components/cards/card-deck";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { FieldError, Input, Label, NativeSelect, Textarea } from "@/components/ui/input";
import { SubmitButton } from "@/components/submit-button";
import { Button } from "@/components/ui/button";
import { idleState, type ActionState } from "@/lib/action-state";
import type { ChatResult, ContentJob } from "@/lib/llm-hub";
import { runContentTask, runPlayground, runProbe } from "./actions";

export type AliasOption = { id: string; description: string; configured: number; kind: string };

const n = new Intl.NumberFormat("en-IN");

/** Submit without React's automatic form reset, so selections survive a run. */
function keepValues(run: (fd: FormData) => void) {
  return (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    startTransition(() => run(fd));
  };
}

function Meta({ items }: { items: Array<[string, React.ReactNode]> }) {
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-4">
      {items.map(([k, v]) => (
        <div key={k} className="flex flex-col">
          <dt className="text-xs text-muted-foreground">{k}</dt>
          <dd className="font-medium tabular-nums">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Playground({ aliases }: { aliases: AliasOption[] }) {
  const [state, formAction, pending] = useActionState(runPlayground, idleState as ActionState<ChatResult>);
  const err = state.status === "error" ? state.fieldErrors : undefined;
  const r = state.status === "ok" ? state.data : undefined;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Zap className="size-4 text-primary" aria-hidden />Playground</CardTitle>
        <CardDescription>Send one prompt through an alias. The hub picks the provider; you see which one served it.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <form onSubmit={keepValues(formAction)} className="grid gap-3 sm:grid-cols-6">
          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <Label htmlFor="pg-alias">Alias</Label>
            <NativeSelect id="pg-alias" name="alias" defaultValue={aliases.find((a) => a.id === "tier-free")?.id ?? aliases[0]?.id}>
              {aliases.filter((a) => a.kind === "chat").map((a) => (
                <option key={a.id} value={a.id} disabled={a.configured === 0}>{a.id}{a.configured === 0 ? " (no provider configured)" : ` · ${a.configured} route${a.configured === 1 ? "" : "s"}`}</option>
              ))}
            </NativeSelect>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="pg-temp">Temperature</Label>
            <Input id="pg-temp" name="temperature" type="number" step="0.1" min="0" max="2" defaultValue="0.4" />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="pg-max">Max tokens</Label>
            <Input id="pg-max" name="maxTokens" type="number" min="16" max="8000" defaultValue="512" />
          </div>
          <label className="flex items-end gap-2 pb-2 text-sm sm:col-span-2">
            <input type="checkbox" name="sensitive" className="size-4 accent-[var(--primary)]" />
            Sensitive (skip providers that train on prompts)
          </label>
          <div className="flex flex-col gap-1.5 sm:col-span-6">
            <Label htmlFor="pg-system">System (optional)</Label>
            <Input id="pg-system" name="system" placeholder="You are a concise technical assistant." />
          </div>
          <div className="flex flex-col gap-1.5 sm:col-span-6">
            <Label htmlFor="pg-prompt">Prompt</Label>
            <Textarea id="pg-prompt" name="prompt" required aria-invalid={!!err?.prompt} defaultValue="Explain what a token is to a new engineer in 3 bullets." />
            <FieldError errors={err?.prompt} />
          </div>
          <div className="sm:col-span-6">
            <Button type="submit" disabled={pending}>{pending ? "Routing…" : "Send"}</Button>
          </div>
        </form>
        {state.status === "error" && !err && <p className="flex items-center gap-2 text-sm text-destructive"><CircleAlert className="size-4" aria-hidden />{state.message}</p>}
        {r && (
          <div className="flex flex-col gap-3 rounded-xl border border-border bg-muted/30 p-4">
            <Meta items={[
              ["Provider", r.provider ?? "-"],
              ["Model", <span key="m" className="break-all font-mono text-xs">{r.model ?? "-"}</span>],
              ["Latency", `${n.format(r.latencyMs)} ms`],
              ["Tokens in / out", `${n.format(r.promptTokens)} / ${n.format(r.completionTokens)}`],
            ]} />
            <div className="flex flex-wrap gap-1.5">
              {r.fallback && <Badge variant="secondary"><Shuffle className="mr-1 size-3" aria-hidden />fallback used</Badge>}
              {r.cache && <Badge variant="outline">cache {r.cache}</Badge>}
              {r.requestId && <Badge variant="outline" className="font-mono">{r.requestId.slice(0, 8)}</Badge>}
            </div>
            <pre className="max-h-96 overflow-auto whitespace-pre-wrap rounded-lg bg-background p-3 text-sm leading-relaxed">{r.content || "(empty reply)"}</pre>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

type QuizQ = { prompt: string; multi: boolean; options: Array<{ id: string; text: string }>; correct_option_ids: string[]; explanation: string };

function DeckPreview({ output }: { output: unknown }) {
  const parsed = useMemo(() => CardDeckSchema.safeParse(output), [output]);
  if (!parsed.success) {
    return (
      <div className="rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-sm">
        <p className="font-medium text-destructive">Fails the CardDeck contract in this build of the web app:</p>
        <ul className="mt-1 list-disc pl-5">{parsed.error.issues.slice(0, 8).map((i, k) => <li key={k}><code>{i.path.join(".") || "(root)"}</code>: {i.message}</li>)}</ul>
      </div>
    );
  }
  const deck: Deck = parsed.data;
  const visuals = deck.cards.filter((c) => c.visual).map((c) => c.visual!.type);
  return (
    <div className="flex flex-col gap-3">
      <p className="flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground">
        <CheckCircle2 className="size-4 text-emerald-500" aria-hidden />Valid CardDeck · {deck.cards.length} cards · {visuals.length} visuals:
        {[...new Set(visuals)].map((v) => <Badge key={v} variant="outline">{v}</Badge>)}
      </p>
      <CardDeck deck={deck} storageKey={`admin-hub-preview:${JSON.stringify(deck.cards.map((c) => c.id))}`} />
    </div>
  );
}

function QuizPreview({ output }: { output: unknown }) {
  const qs = (output as { questions?: QuizQ[] } | null)?.questions ?? [];
  return (
    <ol className="flex flex-col gap-3">
      {qs.map((q, i) => (
        <li key={i} className="rounded-xl border border-border p-4">
          <p className="font-medium">{i + 1}. {q.prompt} {q.multi && <Badge variant="secondary" className="ml-1">multi</Badge>}</p>
          <ul className="mt-2 flex flex-col gap-1 text-sm">
            {q.options.map((o) => {
              const ok = q.correct_option_ids.includes(o.id);
              return <li key={o.id} className={ok ? "font-medium text-emerald-600 dark:text-emerald-400" : "text-muted-foreground"}>{o.id}) {o.text}{ok ? "  ✓" : ""}</li>;
            })}
          </ul>
          <p className="mt-2 text-sm text-muted-foreground">{q.explanation}</p>
        </li>
      ))}
    </ol>
  );
}

export function ContentRunner({ aliases }: { aliases: AliasOption[] }) {
  const [state, formAction, pending] = useActionState(runContentTask, idleState as ActionState<{ job: ContentJob; ms: number }>);
  const err = state.status === "error" ? state.fieldErrors : undefined;
  const r = state.status === "ok" ? state.data : undefined;
  const defaultAlias = ["tier-content", "tier-free"].find((id) => aliases.some((a) => a.id === id && a.configured > 0)) ?? "tier-content";
  return (
    <Card>
      <CardHeader>
        <CardTitle>Content runner</CardTitle>
        <CardDescription>Draft a lesson card deck or quiz with free models. Output must pass the same contract the course player uses; failed drafts get up to two repair rounds. Takes 10-90 s.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <form onSubmit={keepValues(formAction)} className="grid gap-3 sm:grid-cols-6">
          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <Label htmlFor="ct-kind">Task</Label>
            <NativeSelect id="ct-kind" name="kind" defaultValue="card_deck">
              <option value="card_deck">Card deck</option>
              <option value="quiz">Quiz</option>
            </NativeSelect>
          </div>
          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <Label htmlFor="ct-alias">Alias</Label>
            <NativeSelect id="ct-alias" name="alias" defaultValue={defaultAlias}>
              {aliases.filter((a) => a.kind === "chat").map((a) => <option key={a.id} value={a.id} disabled={a.configured === 0}>{a.id}{a.configured === 0 ? " (none configured)" : ""}</option>)}
            </NativeSelect>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="ct-level">Level</Label>
            <NativeSelect id="ct-level" name="level" defaultValue="beginner">
              <option value="beginner">Beginner</option><option value="intermediate">Intermediate</option><option value="advanced">Advanced</option>
            </NativeSelect>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="ct-count">Cards / questions</Label>
            <Input id="ct-count" name="count" type="number" min="3" max="16" defaultValue="6" />
          </div>
          <div className="flex flex-col gap-1.5 sm:col-span-3">
            <Label htmlFor="ct-course">Course</Label>
            <Input id="ct-course" name="course" defaultValue="LLM Foundations for Builders" />
          </div>
          <div className="flex flex-col gap-1.5 sm:col-span-3">
            <Label htmlFor="ct-lesson">Lesson</Label>
            <Input id="ct-lesson" name="lesson" defaultValue="Caching LLM responses" aria-invalid={!!err?.lesson} />
            <FieldError errors={err?.lesson} />
          </div>
          <div className="flex flex-col gap-1.5 sm:col-span-3">
            <Label htmlFor="ct-obj">Objectives (one per line)</Label>
            <Textarea id="ct-obj" name="objectives" aria-invalid={!!err?.objectives}
              defaultValue={"Explain exact-match vs semantic caching\nEstimate savings from a cache hit rate\nKnow when caching is unsafe"} />
            <FieldError errors={err?.objectives} />
          </div>
          <div className="flex flex-col gap-1.5 sm:col-span-3">
            <Label htmlFor="ct-notes">Source notes (optional, public material only)</Label>
            <Textarea id="ct-notes" name="sourceNotes" placeholder="Paste an outline or facts the draft must stay faithful to." />
          </div>
          <div className="flex flex-wrap items-center gap-4 sm:col-span-6">
            <Button type="submit" disabled={pending}>{pending ? "Generating… (up to 90 s)" : "Generate draft"}</Button>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="fresh" className="size-4" />Regenerate (ignore stored draft for this input)</label>
          </div>
        </form>
        {state.status === "error" && !err && <p className="flex items-center gap-2 text-sm text-destructive"><CircleAlert className="size-4" aria-hidden />{state.message}</p>}
        {r && (
          <div className="flex flex-col gap-4">
            <Meta items={[
              ["Status", r.job.status === "succeeded" ? (r.job.reused ? "succeeded (stored draft)" : "succeeded") : r.job.status],
              ["Model", <span key="m" className="break-all font-mono text-xs">{r.job.model ?? "-"}</span>],
              ["Attempts", r.job.attempts],
              ["Time", `${n.format(r.ms)} ms`],
            ]} />
            {r.job.status !== "succeeded" && r.job.error && (
              <p className="rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">Validation / routing error: {r.job.error}</p>
            )}
            {r.job.status === "succeeded" && (r.job.kind === "card_deck" ? <DeckPreview output={r.job.output} /> : <QuizPreview output={r.job.output} />)}
            {r.job.status === "succeeded" && (
              <details className="text-sm">
                <summary className="cursor-pointer text-muted-foreground">Raw JSON (copy into content/courses/…)</summary>
                <pre className="mt-2 max-h-96 overflow-auto rounded-lg bg-muted/40 p-3 text-xs">{JSON.stringify(r.job.output, null, 2)}</pre>
              </details>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function ProbeButton() {
  const [state, formAction] = useActionState(runProbe, idleState);
  return (
    <form action={formAction} className="flex items-center gap-2">
      <SubmitButton size="sm" variant="outline" pendingText="Probing…">Probe now</SubmitButton>
      {state.status !== "idle" && <span className={state.status === "error" ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>{state.message}</span>}
    </form>
  );
}
