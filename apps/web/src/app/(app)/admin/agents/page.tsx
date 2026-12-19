import type { Metadata } from "next";
import { connection } from "next/server";
import { Bot, CircleAlert, ExternalLink } from "lucide-react";
import { ActionButton } from "@/components/action-form";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { requireRole } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { setPlanStatus, toggleSource } from "./actions";
import { DeckPreview, DecideForm, PlanForm, SettingsForm, type LessonOption, type SettingsValues } from "./agent-forms";

export const metadata: Metadata = { title: "Agents" };

const n = new Intl.NumberFormat("en-IN");
const when = (s: string | null) => (s ? new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(s)) : "-");
const KIND_LABEL: Record<string, string> = { card_deck: "Card deck", quiz: "Quiz", short_card: "AI short", newsletter: "Newsletter", social_post: "Social post", blog_post: "Blog post" };

type Checks = { passed?: boolean; score?: number | null; issues?: string[]; critic?: string | null };
type Json = Record<string, unknown>;

function ChecksLine({ c }: { c: Checks }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <Badge variant={c.passed ? "default" : "destructive"}>{c.passed ? "checks passed" : "needs a look"}</Badge>
      {c.score != null && <Badge variant="outline">critic {c.score.toFixed(2)}</Badge>}
      {c.critic && <span className="text-muted-foreground">by {c.critic}</span>}
      {(c.issues ?? []).slice(0, 4).map((i, k) => <span key={k} className="rounded bg-amber-500/10 px-1.5 py-0.5 text-amber-700 dark:text-amber-300">{i}</span>)}
    </div>
  );
}

function Preview({ kind, payload, id }: { kind: string; payload: Json; id: string }) {
  if (kind === "card_deck") return <DeckPreview deck={payload.deck} id={id} />;
  if (kind === "quiz") {
    const qs = ((payload.quiz as Json | undefined)?.questions ?? []) as Array<{ prompt: string; options: { id: string; text: string }[]; correct_option_ids: string[]; explanation: string }>;
    return (
      <ol className="flex list-decimal flex-col gap-3 pl-5 text-sm">
        {qs.map((q, i) => (
          <li key={i}>
            <p className="font-medium">{q.prompt}</p>
            <ul className="mt-1 flex flex-col gap-0.5">
              {q.options.map((o) => <li key={o.id} className={q.correct_option_ids.includes(o.id) ? "font-medium text-emerald-600 dark:text-emerald-400" : "text-muted-foreground"}>{o.id}. {o.text}</li>)}
            </ul>
            <p className="mt-1 text-xs text-muted-foreground">{q.explanation}</p>
          </li>
        ))}
      </ol>
    );
  }
  if (kind === "short_card") {
    const s = (payload.short ?? {}) as Json;
    const r = (payload.report ?? {}) as Json;
    return (
      <div className="flex flex-col gap-2 text-sm">
        <p className="text-base font-semibold">{String(s.headline ?? "")}</p>
        <p>{String(s.summary ?? "")}</p>
        <p className="text-muted-foreground"><span className="font-medium text-foreground">Takeaway:</span> {String(s.takeaway ?? "")}</p>
        <details className="text-muted-foreground"><summary className="cursor-pointer">Deep report</summary>
          {Object.entries(r).map(([k, v]) => <p key={k} className="mt-1"><span className="font-medium text-foreground">{k.replaceAll("_", " ")}:</span> {String(v)}</p>)}
        </details>
        <a href={String(payload.sourceUrl)} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1 text-primary underline-offset-4 hover:underline">
          {String(payload.sourceTitle ?? payload.sourceUrl)}<ExternalLink className="size-3" aria-hidden />
        </a>
      </div>
    );
  }
  // newsletter / social / blog drafts: show the text exactly as it would be sent or posted.
  const text = String(payload.markdown ?? payload.text ?? JSON.stringify(payload, null, 2));
  return (
    <div className="flex flex-col gap-1 text-sm">
      {"subject" in payload && <p><span className="font-medium">Subject:</span> {String(payload.subject)}</p>}
      <pre className="max-h-96 overflow-auto whitespace-pre-wrap rounded-lg bg-muted p-3 text-xs">{text}</pre>
    </div>
  );
}

const publishHint = (kind: string, target: boolean) =>
  kind === "short_card" ? "Approve publishes it on /news."
    : kind === "card_deck" || kind === "quiz" ? (target ? "Approve writes it into the target lesson." : "No target lesson: approve keeps it in the library.")
      : "Approve marks it ready; nothing is sent or posted automatically.";

export default async function AgentsPage() {
  await requireRole(["admin"], "/admin/agents");
  await connection();
  const supabase = await createClient();
  const [pending, recent, plans, settings, sources, runs, lessons] = await Promise.all([
    supabase.from("review_items").select("id, kind, title, payload, origin, checks, model, created_at").eq("status", "pending").order("created_at", { ascending: false }).limit(30),
    supabase.from("review_items").select("id, kind, title, status, decided_at, published_ref").neq("status", "pending").order("decided_at", { ascending: false, nullsFirst: false }).limit(15),
    supabase.from("content_plans").select("id, kind, title, status, attempts, last_error, target_lesson_id, created_at").order("created_at", { ascending: false }).limit(20),
    supabase.from("agent_settings").select("key, value"),
    supabase.from("agent_sources").select("id, name, url, enabled, last_fetched_at, last_status, last_error").order("name"),
    supabase.from("agent_runs").select("id, pipeline, status, started_at, finished_at, stats, error").order("started_at", { ascending: false }).limit(25),
    supabase.from("lessons").select("id, title, kind, courses(title)").in("kind", ["cards", "quiz"]).order("title").limit(200),
  ]);
  const err = [pending, recent, plans, settings, sources, runs, lessons].find((r) => r.error)?.error;

  const s = new Map((settings.data ?? []).map((r) => [r.key, r.value as unknown]));
  const sv: SettingsValues = {
    paused: s.get("pipelines.paused") === true,
    newsGate: String(s.get("news.gate") ?? "review"),
    newsDailyCap: Number(s.get("news.daily_cap") ?? 20),
    newsAutoMinScore: Number(s.get("news.auto_min_score") ?? 0.8),
    contentDailyCap: Number(s.get("content.daily_cap") ?? 10),
    digestEnabled: s.get("digest.enabled") !== false,
  };
  const lessonOpts: LessonOption[] = (lessons.data ?? []).map((l) => ({
    id: l.id, kind: l.kind, label: `${(l.courses as { title?: string } | null)?.title ?? "Course"} / ${l.title}`,
  }));
  const lastRun = runs.data?.[0];

  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight"><Bot className="size-5 text-primary" aria-hidden />Agents</h1>
        <p className="text-sm text-muted-foreground">
          24/7 drafting through the LLM hub. Agents only draft; you decide. {sv.paused ? "All pipelines are paused." : `Last run: ${lastRun ? `${lastRun.pipeline} ${lastRun.status}, ${when(lastRun.started_at)}` : "none yet (is the worker running?)"}.`}
        </p>
      </div>
      {err && <p className="flex items-center gap-2 rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive"><CircleAlert className="size-4" aria-hidden />Could not load agent data. Is migration 20261219000500 applied?</p>}

      <Card>
        <CardHeader>
          <CardTitle>Review queue · {n.format(pending.data?.length ?? 0)} waiting</CardTitle>
          <CardDescription>Everything the agents drafted. Approving is audited; publishing happens in the same database transaction.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {(pending.data ?? []).length === 0 && <p className="text-sm text-muted-foreground">Nothing to review.</p>}
          {(pending.data ?? []).map((r) => {
            const payload = (r.payload ?? {}) as Json;
            const plan = payload.plan as { targetLessonId?: string | null } | undefined;
            return (
              <details key={r.id} className="group rounded-xl border border-border p-4 open:bg-accent/20">
                <summary className="flex cursor-pointer flex-col gap-1.5 [&::-webkit-details-marker]:hidden">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="secondary">{KIND_LABEL[r.kind] ?? r.kind}</Badge>
                    <span className="font-medium">{r.title}</span>
                    <span className="text-xs text-muted-foreground">{when(r.created_at)}{r.model ? ` · ${r.model}` : ""}</span>
                  </div>
                  <ChecksLine c={(r.checks ?? {}) as Checks} />
                </summary>
                <div className="mt-4 flex flex-col gap-4">
                  <Preview kind={r.kind} payload={payload} id={r.id} />
                  <DecideForm id={r.id} publishHint={publishHint(r.kind, !!plan?.targetLessonId)} />
                </div>
              </details>
            );
          })}
          {(recent.data ?? []).length > 0 && (
            <details className="text-sm"><summary className="cursor-pointer text-muted-foreground">Recently decided</summary>
              <ul className="mt-2 flex flex-col gap-1">
                {(recent.data ?? []).map((r) => (
                  <li key={r.id} className="flex flex-wrap gap-2"><Badge variant={r.status === "rejected" ? "outline" : "default"}>{r.status}</Badge>{KIND_LABEL[r.kind] ?? r.kind}: {r.title} <span className="text-muted-foreground">{when(r.decided_at)}</span></li>
                ))}
              </ul>
            </details>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Content factory</CardTitle>
          <CardDescription>Queue a lesson. The worker drafts it on tier-content (free models), checks it against the card contract, has a second model critique it, and puts it in the review queue.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-6">
          <PlanForm lessons={lessonOpts} />
          {(plans.data ?? []).length > 0 && (
            <div className="overflow-x-auto">
              <Table>
                <THead><TR><TH>Plan</TH><TH>Status</TH><TH>Attempts</TH><TH>Queued</TH><TH /></TR></THead>
                <TBody>
                  {(plans.data ?? []).map((p) => (
                    <TR key={p.id}>
                      <TD><div className="font-medium">{p.title}</div><div className="text-xs text-muted-foreground">{KIND_LABEL[p.kind]}{p.last_error ? ` · ${p.last_error.slice(0, 120)}` : ""}</div></TD>
                      <TD><Badge variant={p.status === "failed" ? "destructive" : p.status === "drafted" ? "default" : "secondary"}>{p.status}</Badge></TD>
                      <TD className="tabular-nums">{p.attempts}</TD>
                      <TD className="text-xs">{when(p.created_at)}</TD>
                      <TD>
                        {p.status === "pending" && <ActionButton action={setPlanStatus} fields={{ id: p.id, status: "cancelled" }} size="sm" variant="ghost">Cancel</ActionButton>}
                        {p.status === "failed" && <ActionButton action={setPlanStatus} fields={{ id: p.id, status: "pending" }} size="sm" variant="outline">Retry</ActionButton>}
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Gates and budgets</CardTitle>
          <CardDescription>Caps keep the agents inside free LLM quotas. Course content and marketing always need your approval; only AI news can be set to auto.</CardDescription>
        </CardHeader>
        <CardContent><SettingsForm v={sv} /></CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>News sources</CardTitle><CardDescription>Fetched every 30 minutes, deduped by URL and title, scored without an LLM. Only items scoring 0.6+ are summarised.</CardDescription></CardHeader>
        <CardContent className="overflow-x-auto">
          <Table>
            <THead><TR><TH>Source</TH><TH>Last fetch</TH><TH>Status</TH><TH /></TR></THead>
            <TBody>
              {(sources.data ?? []).map((src) => (
                <TR key={src.id} className={src.enabled ? "" : "opacity-50"}>
                  <TD><div className="font-medium">{src.name}</div><div className="font-mono text-xs text-muted-foreground">{src.url}</div></TD>
                  <TD className="text-xs">{when(src.last_fetched_at)}</TD>
                  <TD className="text-xs">{src.last_error ? <span className="text-destructive">{src.last_error}</span> : src.last_status ?? "-"}</TD>
                  <TD><ActionButton action={toggleSource} fields={{ id: src.id, enabled: String(!src.enabled) }} size="sm" variant="ghost">{src.enabled ? "Disable" : "Enable"}</ActionButton></TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Runs</CardTitle><CardDescription>Last 25 pipeline runs. Three failures in a row send a phone alert (ntfy).</CardDescription></CardHeader>
        <CardContent className="overflow-x-auto">
          <Table>
            <THead><TR><TH>Pipeline</TH><TH>Status</TH><TH>Started</TH><TH>Details</TH></TR></THead>
            <TBody>
              {(runs.data ?? []).map((r) => (
                <TR key={r.id}>
                  <TD className="font-mono text-xs">{r.pipeline}</TD>
                  <TD><Badge variant={r.status === "failed" ? "destructive" : r.status === "skipped" ? "outline" : "secondary"}>{r.status}</Badge></TD>
                  <TD className="text-xs">{when(r.started_at)}</TD>
                  <TD className="max-w-md truncate font-mono text-xs text-muted-foreground" title={r.error ?? JSON.stringify(r.stats)}>{r.error ?? JSON.stringify(r.stats)}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </CardContent>
      </Card>
    </>
  );
}
