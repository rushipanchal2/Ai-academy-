import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { CircleAlert, Megaphone } from "lucide-react";
import { ActionButton } from "@/components/action-form";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { requireRole } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { setCampaignStatus } from "./actions";
import { BrandForm, BriefForm, CampaignForm, CopyButton, MarkPostedForm, type BrandValues } from "./marketing-forms";

export const metadata: Metadata = { title: "Marketing" };

const IST = "Asia/Kolkata";
const dayKey = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: IST }).format(d);
const dayLabel = (d: Date) => new Intl.DateTimeFormat("en-IN", { timeZone: IST, weekday: "short", day: "numeric", month: "short" }).format(d);
const timeLabel = (s: string) => new Intl.DateTimeFormat("en-IN", { timeZone: IST, hour: "2-digit", minute: "2-digit" }).format(new Date(s));
const CH: Record<string, string> = { linkedin: "LinkedIn", x: "X", instagram: "Instagram", blog: "Blog", email: "Email" };
const strs = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);

export default async function MarketingPage() {
  await requireRole(["admin"], "/admin/marketing");
  await connection();
  const supabase = await createClient();
  const now = new Date();
  const horizon = new Date(now.getTime() + 14 * 86_400_000).toISOString();
  const [settings, campaigns, briefs, calendar, ready] = await Promise.all([
    supabase.from("agent_settings").select("key, value").in("key", ["brand.profile", "marketing.daily_cap", "marketing.auto_briefs"]),
    supabase.from("marketing_campaigns").select("id, name, goal, channels, starts_on, ends_on, posts_per_week, status").order("created_at", { ascending: false }).limit(20),
    supabase.from("marketing_briefs").select("id, kind, topic, status, attempts, last_error, created_at").order("created_at", { ascending: false }).limit(15),
    supabase.from("review_items").select("id, kind, title, channel, status, scheduled_for").in("status", ["pending", "approved", "published"]).gte("scheduled_for", now.toISOString()).lte("scheduled_for", horizon).order("scheduled_for"),
    supabase.from("review_items").select("id, kind, title, channel, payload, scheduled_for").eq("status", "approved").in("kind", ["social_post", "blog_post", "newsletter"]).order("scheduled_for", { ascending: true, nullsFirst: false }).limit(20),
  ]);
  const err = [settings, campaigns, briefs, calendar, ready].find((r) => r.error)?.error;

  const s = new Map((settings.data ?? []).map((r) => [r.key, r.value as unknown]));
  const b = (s.get("brand.profile") ?? {}) as Record<string, unknown>;
  const brand: BrandValues = {
    name: String(b.name ?? "AI Academy"), tagline: String(b.tagline ?? ""), audience: String(b.audience ?? ""),
    voice: strs(b.voice), avoid: strs(b.avoid), hashtags: strs(b.hashtags), cta_url: String(b.cta_url ?? ""), emoji: String(b.emoji ?? "none"),
    marketingDailyCap: Number(s.get("marketing.daily_cap") ?? 12), autoBriefs: s.get("marketing.auto_briefs") !== false,
  };

  const days = Array.from({ length: 14 }, (_, i) => new Date(now.getTime() + i * 86_400_000));
  const byDay = new Map<string, NonNullable<typeof calendar.data>>();
  for (const it of calendar.data ?? []) {
    const k = dayKey(new Date(it.scheduled_for!));
    byDay.set(k, [...(byDay.get(k) ?? []), it]);
  }

  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight"><Megaphone className="size-5 text-primary" aria-hidden />Marketing</h1>
        <p className="text-sm text-muted-foreground">
          Agents draft posts, blogs and newsletters in your brand voice and slot them into a calendar. You approve them in the{" "}
          <Link href="/admin/agents" className="text-primary underline-offset-4 hover:underline">review queue</Link>, post them yourself, then mark them posted. Nothing is published to social or email automatically.
        </p>
      </div>
      {err && <p className="flex items-center gap-2 rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive"><CircleAlert className="size-4" aria-hidden />Could not load marketing data. Is migration 20261219000600 applied?</p>}

      <Card>
        <CardHeader><CardTitle>Content calendar · next 14 days</CardTitle><CardDescription>Slots (IST): LinkedIn Tue to Thu 09:30, X weekdays 18:30, Instagram Wed and Sat 19:00, blog Mon 10:00, email Fri 08:00.</CardDescription></CardHeader>
        <CardContent className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
          {days.map((d) => {
            const items = byDay.get(dayKey(d)) ?? [];
            return (
              <div key={dayKey(d)} className="flex min-h-24 flex-col gap-1 rounded-lg border border-border p-2">
                <p className="text-xs font-medium text-muted-foreground">{dayLabel(d)}</p>
                {items.map((it) => (
                  <div key={it.id} className="rounded bg-accent/40 px-1.5 py-1 text-[11px] leading-tight" title={it.title}>
                    <span className="font-medium">{timeLabel(it.scheduled_for!)} {CH[it.channel ?? ""] ?? it.kind}</span>
                    <span className={it.status === "pending" ? " text-amber-600" : it.status === "published" ? " text-emerald-600" : " text-primary"}> · {it.status}</span>
                    <div className="truncate text-muted-foreground">{it.title.replace(/^[^:]+:\s*/, "")}</div>
                  </div>
                ))}
              </div>
            );
          })}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Ready to post · {ready.data?.length ?? 0}</CardTitle><CardDescription>Approved drafts. Copy, post on the channel, then record the live link.</CardDescription></CardHeader>
        <CardContent className="flex flex-col gap-4">
          {(ready.data ?? []).length === 0 && <p className="text-sm text-muted-foreground">Nothing approved yet.</p>}
          {(ready.data ?? []).map((r) => {
            const p = (r.payload ?? {}) as Record<string, unknown>;
            const text = String(p.text ?? p.markdown ?? "");
            return (
              <div key={r.id} className="flex flex-col gap-2 rounded-xl border border-border p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="secondary">{CH[r.channel ?? ""] ?? r.kind}</Badge>
                  <span className="font-medium">{r.title}</span>
                  {r.scheduled_for && <span className="text-xs text-muted-foreground">slot {dayLabel(new Date(r.scheduled_for))} {timeLabel(r.scheduled_for)}</span>}
                </div>
                {"subject" in p && <p className="text-sm"><span className="font-medium">Subject:</span> {String(p.subject)}</p>}
                <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-lg bg-muted p-3 text-xs">{text}</pre>
                <div className="flex flex-wrap items-center gap-3"><CopyButton text={text} /><MarkPostedForm id={r.id} /></div>
              </div>
            );
          })}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>New brief</CardTitle><CardDescription>One-off drafts. Auto-briefs from AI shorts and campaigns appear in the list below.</CardDescription></CardHeader>
        <CardContent className="flex flex-col gap-6">
          <BriefForm />
          {(briefs.data ?? []).length > 0 && (
            <div className="overflow-x-auto">
              <Table>
                <THead><TR><TH>Brief</TH><TH>Status</TH><TH>Attempts</TH></TR></THead>
                <TBody>
                  {(briefs.data ?? []).map((x) => (
                    <TR key={x.id}>
                      <TD><div className="font-medium">{x.topic}</div><div className="text-xs text-muted-foreground">{x.kind.replace("_", " ")}{x.last_error ? ` · ${x.last_error.slice(0, 120)}` : ""}</div></TD>
                      <TD><Badge variant={x.status === "failed" ? "destructive" : x.status === "drafted" ? "default" : "secondary"}>{x.status}</Badge></TD>
                      <TD className="tabular-nums">{x.attempts}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Campaigns</CardTitle><CardDescription>The planner spreads each active campaign&apos;s posts over the week (08:00 IST daily), rotating angles.</CardDescription></CardHeader>
        <CardContent className="flex flex-col gap-6">
          {(campaigns.data ?? []).length > 0 && (
            <div className="overflow-x-auto">
              <Table>
                <THead><TR><TH>Campaign</TH><TH>Channels</TH><TH>Dates</TH><TH>Status</TH><TH /></TR></THead>
                <TBody>
                  {(campaigns.data ?? []).map((c) => (
                    <TR key={c.id}>
                      <TD><div className="font-medium">{c.name}</div><div className="max-w-sm truncate text-xs text-muted-foreground">{c.goal}</div></TD>
                      <TD className="text-xs">{c.channels.map((x) => CH[x] ?? x).join(", ")} · {c.posts_per_week}/wk</TD>
                      <TD className="text-xs">{c.starts_on} → {c.ends_on}</TD>
                      <TD><Badge variant={c.status === "active" ? "default" : "outline"}>{c.status}</Badge></TD>
                      <TD>
                        {c.status === "active" && <ActionButton action={setCampaignStatus} fields={{ id: c.id, status: "paused" }} size="sm" variant="ghost">Pause</ActionButton>}
                        {c.status === "paused" && <ActionButton action={setCampaignStatus} fields={{ id: c.id, status: "active" }} size="sm" variant="ghost">Resume</ActionButton>}
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </div>
          )}
          <CampaignForm today={dayKey(now)} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Brand voice</CardTitle><CardDescription>Fed to every marketing prompt. &quot;Never say&quot; words, emoji, foreign links and numbers missing from the brief are flagged before review.</CardDescription></CardHeader>
        <CardContent><BrandForm v={brand} /></CardContent>
      </Card>
    </>
  );
}
