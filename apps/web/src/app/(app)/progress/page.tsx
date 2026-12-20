import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Award, ClipboardCheck, Flame, Sparkles, Trophy } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { ActivityHeatmap } from "@/components/achievements/activity-heatmap";
import { CertificateCell } from "@/components/achievements/certificate-cell";
import { requireUser } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { pct } from "@/lib/lms/format";
import { formatDateTime } from "@/lib/utils";
import { XP_RULES } from "@academy/shared/certificates";
import type { MyProgress } from "@/lib/achievements/types";

export const metadata: Metadata = { title: "Progress & certificates" };

function Stat({ icon: Icon, label, value, hint }: { icon: React.ElementType; label: string; value: string; hint?: string }) {
  return (
    <div className="flex items-center gap-4 rounded-xl border border-border bg-card p-4">
      <span className="grid size-10 place-items-center rounded-lg bg-primary/10 text-primary"><Icon className="size-5" /></span>
      <div>
        <p className="text-2xl font-semibold tabular-nums leading-none">{value}</p>
        <p className="mt-1 text-xs text-muted-foreground">{label}{hint ? ` · ${hint}` : ""}</p>
      </div>
    </div>
  );
}

export default async function ProgressPage() {
  const user = await requireUser("/progress");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("my_progress");
  if (error || !data) throw new Error("Could not load progress");
  const p = data as unknown as MyProgress;
  const nf = new Intl.NumberFormat("en-IN");
  const issued = p.courses.filter((c) => c.certificate && !c.certificate.revoked).length;
  const claimable = p.courses.filter((c) => c.eligible && !c.certificate).length;

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-8">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Progress & certificates</h1>
        <p className="text-muted-foreground">
          Your scores, streak and standing.
          {claimable > 0 && <> <span className="font-medium text-foreground">{claimable} certificate{claimable === 1 ? " is" : "s are"} ready to claim.</span></>}
          {!user.profile.full_name && <> <Link href="/profile" className="text-primary hover:underline">Add your full name</Link> before claiming: it is printed on the certificate.</>}
        </p>
      </div>

      <section className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <Stat icon={Sparkles} label="Total XP" value={nf.format(p.xp.all)} hint={`+${nf.format(p.xp.week)} this week`} />
        <Stat icon={Trophy} label="Leaderboard rank" value={p.rank ? `#${p.rank}` : "–"} hint={p.leaderboard_visible ? "all time" : "hidden from others"} />
        <Stat icon={Flame} label="Day streak" value={String(p.streak_days)} />
        <Stat icon={Award} label="Certificates" value={String(issued)} hint={`${p.exams.passed} exam${p.exams.passed === 1 ? "" : "s"} passed`} />
      </section>

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_340px]">
        <section className="flex flex-col gap-4">
          <h2 className="text-lg font-semibold tracking-tight">Courses</h2>
          {p.courses.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-border p-10 text-center">
              <p className="font-medium">No courses yet</p>
              <p className="mb-4 text-sm text-muted-foreground">Enroll in a course to start earning XP and certificates.</p>
              <Link href="/courses" className={buttonVariants()}>Browse courses <ArrowRight /></Link>
            </div>
          ) : (
            <ul className="flex flex-col gap-3">
              {p.courses.map((c) => {
                const v = pct(c.lessons_done, c.lessons_total);
                return (
                  <li key={c.course_id} className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 sm:flex-row sm:items-center">
                    <div className="min-w-0 flex-1">
                      <Link href={`/courses/${c.slug}`} className="font-medium hover:underline">{c.title}</Link>
                      <div className="mt-2 flex items-center gap-3">
                        <Progress value={v} className="h-1.5 flex-1" label={`${v}% of lessons complete`} />
                        <span className="w-24 text-right text-xs tabular-nums text-muted-foreground">{c.lessons_done}/{c.lessons_total} lessons</span>
                      </div>
                      <p className="mt-1.5 text-xs text-muted-foreground">
                        {c.exams.length > 0 && <>{c.exams.filter((e) => e.passed).length}/{c.exams.length} exams passed · </>}
                        {c.completed_at ? `Completed ${formatDateTime(c.completed_at)}`
                          : c.last_activity_at ? `Last studied ${formatDateTime(c.last_activity_at)}` : "Not started"}
                      </p>
                    </div>
                    <div className="shrink-0"><CertificateCell c={c} /></div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <aside className="flex flex-col gap-6">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Activity</CardTitle>
              <CardDescription>XP earned per day (IST)</CardDescription>
            </CardHeader>
            <div className="px-6 pb-6"><ActivityHeatmap days={p.activity} /></div>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base"><ClipboardCheck className="size-4 text-primary" /> Exams</CardTitle>
            </CardHeader>
            <dl className="grid grid-cols-2 gap-4 px-6 pb-6 text-sm">
              <div><dt className="text-xs text-muted-foreground">Attempts</dt><dd className="text-lg font-semibold tabular-nums">{p.exams.attempts}</dd></div>
              <div><dt className="text-xs text-muted-foreground">Average score</dt><dd className="text-lg font-semibold tabular-nums">{p.exams.avg_pct === null ? "–" : `${p.exams.avg_pct}%`}</dd></div>
              <div><dt className="text-xs text-muted-foreground">Exams passed</dt><dd className="text-lg font-semibold tabular-nums">{p.exams.passed}</dd></div>
              <div><dt className="text-xs text-muted-foreground">Being graded</dt><dd className="text-lg font-semibold tabular-nums">{p.exams.pending}</dd></div>
            </dl>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="text-base">How XP works</CardTitle>
              <CardDescription>
                {XP_RULES.lesson} per lesson, {XP_RULES.course} per completed course, and your best % on each passed exam.
              </CardDescription>
            </CardHeader>
            <div className="px-6 pb-6">
              <Link href="/leaderboard" className={buttonVariants({ variant: "outline", className: "w-full" })}>See the leaderboard <ArrowRight /></Link>
            </div>
          </Card>
        </aside>
      </div>
    </div>
  );
}
