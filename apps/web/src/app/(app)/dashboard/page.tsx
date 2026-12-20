import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, BookCheck, Clock, Flame, GraduationCap, LibraryBig, ShieldCheck, Target, Wallet } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { ProgressRing } from "@/components/progress-ring";
import { CourseCard } from "@/components/lms/course-card";
import { CourseCover } from "@/components/lms/course-cover";
import { PathCard } from "@/components/lms/path-card";
import { requireUser } from "@/lib/auth/dal";
import { getCatalog } from "@/lib/lms/catalog";
import { getMyLearning } from "@/lib/lms/learner";
import { MyExams } from "@/components/exams/my-exams";
import { ProgressCard } from "@/components/achievements/progress-card";
import { formatMinutes, pct } from "@/lib/lms/format";
import { formatDateTime } from "@/lib/utils";

export const metadata: Metadata = { title: "My learning" };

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

export default async function Dashboard() {
  const user = await requireUser("/dashboard");
  const [mine, catalog] = await Promise.all([getMyLearning(), getCatalog()]);
  const name = user.profile.full_name?.split(" ")[0];
  const current = mine.courses.find((c) => !c.enrollment.completed_at) ?? mine.courses[0];
  const lessonTitles = new Map(catalog.courses.map((c) => [c.id, c.title]));
  const enrolledIds = new Set(mine.courses.map((c) => c.id));
  const suggestions = catalog.courses.filter((c) => !enrolledIds.has(c.id));
  const staffLinks = [
    user.roles.includes("admin") && { href: "/admin", icon: ShieldCheck, title: "Administration", body: "Users, roles and the audit trail." },
    user.roles.includes("admin") && { href: "/admin/courses", icon: LibraryBig, title: "Courses", body: "Publish/unpublish and see enrollments. Course builder arrives next." },
    user.roles.includes("affiliate") && { href: "/dashboard", icon: Wallet, title: "Referrals", body: "Referral code, conversions and wallet arrive in Phase 6." },
  ].filter(Boolean) as { href: string; icon: React.ElementType; title: string; body: string }[];

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-8">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{name ? `Welcome back, ${name}` : "Welcome back"} 👋</h1>
        <p className="text-muted-foreground">
          {mine.courses.length ? "Pick up where you left off." : "Start the free learning path to see your progress here."}
          {!user.profile.full_name && <> <Link href="/profile" className="text-primary hover:underline">Add your name</Link> so certificates carry it.</>}
        </p>
      </div>

      {current ? (
        <section className="grid overflow-hidden rounded-2xl border border-border bg-card shadow-sm md:grid-cols-[280px_minmax(0,1fr)]">
          <CourseCover accentName={current.accent} title={current.title} className="h-40 md:h-full" size="lg" label="Continue learning" />
          <div className="flex flex-col gap-4 p-6">
            <div>
              <h2 className="text-xl font-semibold tracking-tight">{current.title}</h2>
              <p className="text-sm text-muted-foreground">{current.subtitle}</p>
            </div>
            <div className="flex items-center gap-4">
              <ProgressRing value={pct(current.completed, current.lesson_count)} size={64} />
              <div className="flex-1 text-sm">
                <p className="font-medium">{current.completed} of {current.lesson_count} lessons complete</p>
                <p className="text-muted-foreground">
                  {current.lastViewedAt ? `Last studied ${formatDateTime(current.lastViewedAt)}` : `Enrolled ${formatDateTime(current.enrollment.enrolled_at)}`}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Link href={`/learn/${current.slug}`} className={buttonVariants()}>
                {current.completed ? "Resume" : "Start"} <ArrowRight />
              </Link>
              <Link href={`/courses/${current.slug}`} className={buttonVariants({ variant: "outline" })}>Syllabus</Link>
            </div>
          </div>
        </section>
      ) : (
        catalog.paths[0] && <PathCard path={catalog.paths[0]} />
      )}

      <section className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <Stat icon={GraduationCap} label="Courses enrolled" value={String(mine.stats.enrolled)} />
        <Stat icon={BookCheck} label="Lessons completed" value={String(mine.stats.lessonsCompleted)} />
        <Stat icon={Clock} label="Time learned" value={formatMinutes(mine.stats.minutesLearned)} />
        <Stat icon={Target} label="Avg. best quiz score" value={mine.stats.avgQuizPct === null ? "–" : `${mine.stats.avgQuizPct}%`}
          hint={`${mine.stats.quizzesPassed} passed`} />
      </section>

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_320px]">
        <section className="flex flex-col gap-4">
          <h2 className="text-lg font-semibold tracking-tight">My courses</h2>
          {mine.courses.length ? (
            <div className="grid gap-6 sm:grid-cols-2">
              {mine.courses.map((c) => <CourseCard key={c.id} course={c} completed={c.completed} href={`/courses/${c.slug}`} />)}
            </div>
          ) : (
            <div className="rounded-2xl border border-dashed border-border p-10 text-center">
              <p className="font-medium">No courses yet</p>
              <p className="mb-4 text-sm text-muted-foreground">The Applied LLM Engineering path is free to start.</p>
              <Link href="/paths/applied-llm-engineering" className={buttonVariants()}>Explore the path <ArrowRight /></Link>
            </div>
          )}
          {suggestions.length > 0 && (
            <>
              <h2 className="mt-4 text-lg font-semibold tracking-tight">Up next for you</h2>
              <div className="grid gap-6 sm:grid-cols-2">
                {suggestions.slice(0, 2).map((c) => <CourseCard key={c.id} course={c} />)}
              </div>
            </>
          )}
        </section>

        <aside className="flex flex-col gap-6">
          <ProgressCard />
          <MyExams />
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base"><Flame className="size-4 text-warning" /> Recent quiz attempts</CardTitle>
            </CardHeader>
            <div className="flex flex-col gap-3 px-5 pb-5">
              {mine.recentAttempts.length === 0 && <p className="text-sm text-muted-foreground">Checkpoint quizzes appear here once you take one.</p>}
              {mine.recentAttempts.map((a) => (
                <div key={a.created_at} className="flex flex-col gap-1.5">
                  <div className="flex justify-between text-sm">
                    <span className={a.passed ? "text-success" : "text-muted-foreground"}>{a.passed ? "Passed" : "Not passed"}</span>
                    <span className="tabular-nums">{a.score}/{a.max_score}</span>
                  </div>
                  <Progress value={pct(a.score, a.max_score)} barClassName={a.passed ? "bg-success" : "bg-warning"} />
                  <p className="text-xs text-muted-foreground">{formatDateTime(a.created_at)}</p>
                </div>
              ))}
            </div>
          </Card>
          {catalog.paths.map((p) => {
            const done = p.courses.reduce((s, c) => s + (mine.courses.find((m) => m.id === c.id)?.completed ?? 0), 0);
            const total = p.courses.reduce((s, c) => s + c.lesson_count, 0);
            return (
              <Link key={p.id} href={`/paths/${p.slug}`} className="rounded-xl border border-border bg-card p-5 transition-colors hover:bg-accent/30">
                <p className="text-xs font-medium uppercase tracking-wider text-primary">Learning path</p>
                <p className="mt-1 font-semibold">{p.title}</p>
                <div className="mt-3 flex items-center gap-3">
                  <Progress value={pct(done, total)} />
                  <span className="text-xs tabular-nums text-muted-foreground">{pct(done, total)}%</span>
                </div>
                <p className="mt-2 text-xs text-muted-foreground">{p.courses.map((c) => lessonTitles.get(c.id)).join(" → ")}</p>
              </Link>
            );
          })}
          {staffLinks.map((s) => (
            <Link key={s.title} href={s.href}>
              <Card className="transition-colors hover:bg-accent/30">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-base"><s.icon className="size-4 text-primary" />{s.title}</CardTitle>
                  <CardDescription>{s.body}</CardDescription>
                </CardHeader>
              </Card>
            </Link>
          ))}
        </aside>
      </div>
    </div>
  );
}
