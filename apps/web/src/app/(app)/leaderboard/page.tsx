import type { Metadata } from "next";
import Link from "next/link";
import { Crown, EyeOff, Medal, Trophy } from "lucide-react";
import { ActionButton } from "@/components/action-form";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { setLeaderboardVisible } from "@/app/achievements/actions";
import { requireUser } from "@/lib/auth/dal";
import { getCatalog } from "@/lib/lms/catalog";
import { createClient } from "@/lib/supabase/server";
import { leaderboardQuery } from "@/lib/validation/achievements";
import { cn } from "@/lib/utils";
import type { Leaderboard } from "@/lib/achievements/types";

export const metadata: Metadata = { title: "Leaderboard" };

const PERIODS = [{ id: "week", label: "This week" }, { id: "month", label: "30 days" }, { id: "all", label: "All time" }] as const;
const nf = new Intl.NumberFormat("en-IN");

function RankMark({ rank }: { rank: number }) {
  if (rank === 1) return <Crown className="size-4 text-amber-500" aria-label="1st" />;
  if (rank <= 3) return <Medal className={cn("size-4", rank === 2 ? "text-slate-400" : "text-amber-700")} aria-label={rank === 2 ? "2nd" : "3rd"} />;
  return <span className="tabular-nums text-muted-foreground">{rank}</span>;
}

export default async function LeaderboardPage({ searchParams }: PageProps<"/leaderboard">) {
  await requireUser("/leaderboard");
  const q = leaderboardQuery.parse(await searchParams);
  const supabase = await createClient();
  const [{ data, error }, catalog] = await Promise.all([
    supabase.rpc("leaderboard", { _period: q.period, _course_id: q.course ?? null, _limit: 50 }),
    getCatalog(),
  ]);
  if (error || !data) throw new Error("Could not load the leaderboard");
  const lb = data as unknown as Leaderboard;
  const href = (o: { period?: string; course?: string | null }) => {
    const p = new URLSearchParams();
    const period = o.period ?? q.period;
    const course = o.course === undefined ? q.course : o.course;
    if (period !== "all") p.set("period", period);
    if (course) p.set("course", course);
    return `/leaderboard${p.size ? `?${p}` : ""}`;
  };
  const meOnBoard = lb.rows.some((r) => r.is_me);

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight sm:text-3xl"><Trophy className="size-7 text-primary" /> Leaderboard</h1>
        <p className="text-muted-foreground">XP from lessons, completed courses and passed exams. Names are shortened; staff are not ranked.</p>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <nav aria-label="Period" className="inline-flex w-fit rounded-lg border border-border p-0.5">
          {PERIODS.map((p) => (
            <Link key={p.id} href={href({ period: p.id })} aria-current={q.period === p.id ? "page" : undefined}
              className={cn("rounded-md px-3 py-1.5 text-sm", q.period === p.id ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}>
              {p.label}
            </Link>
          ))}
        </nav>
        <nav aria-label="Course" className="flex flex-wrap gap-1.5">
          <Link href={href({ course: null })} className={cn("rounded-full border px-3 py-1 text-xs", !q.course ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground hover:text-foreground")}>All courses</Link>
          {catalog.courses.slice(0, 6).map((c) => (
            <Link key={c.id} href={href({ course: c.id })}
              className={cn("max-w-48 truncate rounded-full border px-3 py-1 text-xs", q.course === c.id ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground hover:text-foreground")}>
              {c.title}
            </Link>
          ))}
        </nav>
      </div>

      <Card className="overflow-hidden p-0">
        {lb.rows.length === 0 ? (
          <p className="p-10 text-center text-sm text-muted-foreground">No XP earned in this period yet. Complete a lesson to get on the board.</p>
        ) : (
          <ol>
            {lb.rows.map((r) => (
              <li key={`${r.rank}-${r.name}-${r.xp}`} aria-current={r.is_me ? "true" : undefined}
                className={cn("flex items-center gap-4 border-b border-border px-5 py-3 last:border-0", r.is_me && "bg-primary/5")}>
                <span className="grid w-6 place-items-center text-sm"><RankMark rank={r.rank} /></span>
                <span className="flex-1 truncate font-medium">{r.name}{r.is_me && <Badge className="ml-2">You</Badge>}</span>
                <span className="tabular-nums text-sm font-semibold">{nf.format(r.xp)} XP</span>
              </li>
            ))}
          </ol>
        )}
        {!meOnBoard && !lb.me.staff && (
          <div className="flex items-center gap-4 border-t border-dashed border-border bg-muted/40 px-5 py-3 text-sm">
            <span className="w-6 text-center tabular-nums text-muted-foreground">{lb.me.rank ?? "–"}</span>
            <span className="flex-1">You{!lb.me.visible && <span className="ml-2 inline-flex items-center gap-1 text-xs text-muted-foreground"><EyeOff className="size-3" /> hidden from others</span>}</span>
            <span className="tabular-nums font-semibold">{nf.format(lb.me.xp)} XP</span>
          </div>
        )}
      </Card>

      {!lb.me.staff && (
        <div className="flex flex-col gap-2 rounded-xl border border-border p-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-muted-foreground">
            {lb.me.visible ? "Other learners can see your shortened name and XP." : "You are hidden. Your rank is only shown to you."}
          </p>
          <ActionButton action={setLeaderboardVisible} fields={{ visible: String(!lb.me.visible) }} variant="outline" size="sm">
            {lb.me.visible ? "Hide me" : "Show me on the board"}
          </ActionButton>
        </div>
      )}
    </div>
  );
}
