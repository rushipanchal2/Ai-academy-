import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ArrowRight, Check, CheckCircle2, Clock, Layers, Lock } from "lucide-react";
import { ActionButton } from "@/components/action-form";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { CourseCover } from "@/components/lms/course-cover";
import { PriceTag } from "@/components/lms/course-card";
import { getSessionUser } from "@/lib/auth/dal";
import { getPath } from "@/lib/lms/catalog";
import { getMyLearning } from "@/lib/lms/learner";
import { LEVEL_LABEL, formatMinutes, pct } from "@/lib/lms/format";
import { cn } from "@/lib/utils";
import { enrollPath } from "@/app/learn/actions";

export async function generateMetadata({ params }: PageProps<"/paths/[slug]">): Promise<Metadata> {
  const path = await getPath((await params).slug);
  return path
    ? { title: path.title, description: path.subtitle ?? undefined, alternates: { canonical: `/paths/${path.slug}` } }
    : { title: "Path not found", robots: { index: false } };
}

async function PathContent({ params }: { params: PageProps<"/paths/[slug]">["params"] }) {
  const path = await getPath((await params).slug);
  if (!path) notFound();
  const user = await getSessionUser();
  const mine = user ? await getMyLearning() : null;
  const byCourse = new Map(mine?.courses.map((c) => [c.id, c]) ?? []);
  const minutes = path.courses.reduce((s, c) => s + c.total_minutes, 0);
  const lessons = path.courses.reduce((s, c) => s + c.lesson_count, 0);
  const doneLessons = path.courses.reduce((s, c) => s + (byCourse.get(c.id)?.completed ?? 0), 0);
  const started = path.courses.some((c) => byCourse.has(c.id));
  const first = path.courses[0];

  return (
    <>
      <section className="relative isolate overflow-hidden border-b border-border/60">
        <CourseCover accentName={path.accent} title={path.title} className="absolute inset-0 -z-10 opacity-[0.12] dark:opacity-20" size="lg" />
        <div className="bg-grid absolute inset-0 -z-10" />
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-4 py-14 sm:px-6">
          <Badge className="w-fit">Learning path · {LEVEL_LABEL[path.level]} → Intermediate</Badge>
          <h1 className="max-w-3xl text-3xl font-semibold tracking-tight sm:text-5xl">{path.title}</h1>
          <p className="max-w-2xl text-lg text-muted-foreground">{path.subtitle}</p>
          <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-muted-foreground">
            <span className="inline-flex items-center gap-1.5"><Layers className="size-4" />{path.courses.length} courses · {lessons} lessons</span>
            <span className="inline-flex items-center gap-1.5"><Clock className="size-4" />{formatMinutes(minutes)}</span>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            {!user ? (
              <Link href={`/login?next=${encodeURIComponent(`/paths/${path.slug}`)}`} className={buttonVariants({ size: "lg" })}>
                Sign in to start <ArrowRight />
              </Link>
            ) : started ? (
              <Link href={`/learn/${first.slug}`} className={buttonVariants({ size: "lg" })}>Continue path <ArrowRight /></Link>
            ) : (
              <ActionButton action={enrollPath} fields={{ pathId: path.id, firstCourseSlug: first.slug }} size="lg" pendingText="Starting…">
                Start this path free <ArrowRight />
              </ActionButton>
            )}
            {started && (
              <div className="flex min-w-56 items-center gap-3">
                <Progress value={pct(doneLessons, lessons)} />
                <span className="whitespace-nowrap text-sm tabular-nums text-muted-foreground">{doneLessons}/{lessons}</span>
              </div>
            )}
          </div>
        </div>
      </section>

      <div className="mx-auto grid w-full max-w-6xl gap-10 px-4 py-12 sm:px-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <section>
          <h2 className="mb-6 text-lg font-semibold tracking-tight">Your route</h2>
          <ol className="relative flex flex-col gap-6 border-l-2 border-dashed border-border pl-8">
            {path.courses.map((c, i) => {
              const m = byCourse.get(c.id);
              const done = !!m?.enrollment.completed_at;
              const locked = c.price_paise > 0 && !m;
              return (
                <li key={c.id} className="relative">
                  <span className={cn("absolute -left-[45px] top-5 grid size-8 place-items-center rounded-full border-2 bg-background text-sm font-semibold",
                    done ? "border-success text-success" : m ? "border-primary text-primary" : "border-border text-muted-foreground")}>
                    {done ? <CheckCircle2 className="size-4" /> : i + 1}
                  </span>
                  <Link href={`/courses/${c.slug}`} className="group grid overflow-hidden rounded-xl border border-border bg-card transition-all hover:shadow-lg hover:shadow-primary/5 sm:grid-cols-[160px_minmax(0,1fr)]">
                    <CourseCover accentName={c.accent} title={c.title} className="h-28 sm:h-full" size="sm" />
                    <div className="flex flex-col gap-2 p-5">
                      <div className="flex items-start justify-between gap-3">
                        <h3 className="font-semibold tracking-tight group-hover:text-primary">{c.title}</h3>
                        {locked ? <Lock className="size-4 shrink-0 text-muted-foreground" /> : null}
                      </div>
                      <p className="text-sm text-muted-foreground">{c.subtitle}</p>
                      <div className="mt-1 flex items-center justify-between gap-4 text-sm">
                        <span className="text-muted-foreground">{c.lesson_count} lessons · {formatMinutes(c.total_minutes)}</span>
                        {m ? (
                          <span className="flex min-w-32 items-center gap-2"><Progress value={pct(m.completed, c.lesson_count)} /><span className="text-xs tabular-nums">{pct(m.completed, c.lesson_count)}%</span></span>
                        ) : <PriceTag paise={c.price_paise} />}
                      </div>
                    </div>
                  </Link>
                </li>
              );
            })}
          </ol>
        </section>
        <aside className="flex flex-col gap-6">
          <div className="rounded-2xl border border-border bg-card p-6">
            <h2 className="mb-4 font-semibold tracking-tight">Outcomes</h2>
            <ul className="flex flex-col gap-3 text-sm">
              {path.outcomes.map((o) => <li key={o} className="flex gap-2"><Check className="mt-0.5 size-4 shrink-0 text-success" />{o}</li>)}
            </ul>
          </div>
          <div className="rounded-2xl border border-border bg-card p-6 text-sm text-muted-foreground">
            <p className="mb-2 font-semibold text-foreground">About this path</p>
            {path.description}
          </div>
        </aside>
      </div>
    </>
  );
}

export default function PathPage({ params }: PageProps<"/paths/[slug]">) {
  return (
    <Suspense fallback={<div className="mx-auto w-full max-w-6xl px-4 py-12 sm:px-6"><Skeleton className="h-72" /></div>}>
      <PathContent params={params} />
    </Suspense>
  );
}
