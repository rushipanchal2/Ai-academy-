import Link from "next/link";
import { Award, Flame, Sparkles, Trophy } from "lucide-react";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { createClient } from "@/lib/supabase/server";
import type { MyProgress } from "@/lib/achievements/types";

/** Dashboard summary: XP, rank, streak and certificates waiting to be claimed. */
export async function ProgressCard() {
  const supabase = await createClient();
  const { data } = await supabase.rpc("my_progress");
  if (!data) return null;
  const p = data as unknown as MyProgress;
  const claimable = p.courses.filter((c) => c.eligible && !c.certificate).length;
  const nf = new Intl.NumberFormat("en-IN");
  return (
    <Card>
      <CardHeader><CardTitle className="flex items-center gap-2 text-base"><Sparkles className="size-4 text-primary" /> Your standing</CardTitle></CardHeader>
      <div className="grid grid-cols-3 gap-2 px-6 text-center">
        <div><p className="text-lg font-semibold tabular-nums">{nf.format(p.xp.all)}</p><p className="text-xs text-muted-foreground">XP</p></div>
        <div><p className="flex items-center justify-center gap-1 text-lg font-semibold tabular-nums"><Trophy className="size-4 text-amber-500" />{p.rank ? `#${p.rank}` : "–"}</p><p className="text-xs text-muted-foreground">Rank</p></div>
        <div><p className="flex items-center justify-center gap-1 text-lg font-semibold tabular-nums"><Flame className="size-4 text-orange-500" />{p.streak_days}</p><p className="text-xs text-muted-foreground">Day streak</p></div>
      </div>
      <div className="flex flex-col gap-1 px-3 pb-4 pt-3">
        {claimable > 0 && (
          <Link href="/progress" className="flex items-center gap-2 rounded-lg bg-primary/10 px-3 py-2 text-sm font-medium text-primary hover:bg-primary/15">
            <Award className="size-4" /> {claimable} certificate{claimable === 1 ? "" : "s"} ready to claim
          </Link>
        )}
        <Link href="/progress" className="rounded-lg px-3 py-2 text-sm text-muted-foreground hover:bg-accent/40 hover:text-foreground">Progress & certificates →</Link>
        <Link href="/leaderboard" className="rounded-lg px-3 py-2 text-sm text-muted-foreground hover:bg-accent/40 hover:text-foreground">Leaderboard →</Link>
      </div>
    </Card>
  );
}
