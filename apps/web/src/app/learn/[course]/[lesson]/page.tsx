import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ArrowLeft, ArrowRight, CheckCircle2, ChevronDown, ExternalLink, Lock, Menu } from "lucide-react";
import { ActionButton } from "@/components/action-form";
import { Logo } from "@/components/brand";
import { ThemeToggle } from "@/components/theme";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Markdown } from "@/components/markdown";
import { LessonIcon } from "@/components/lms/lesson-icon";
import { CompleteButton, KeyNav, VideoPlayer, ViewTracker } from "@/components/lms/player-client";
import { QuizRunner } from "@/components/lms/quiz-runner";
import { CardDeck } from "@/components/cards/card-deck";
import { parseCardDeck } from "@academy/shared/cards";
import { requireUser } from "@/lib/auth/dal";
import { getCourse, lessonOrder, type CourseDetail } from "@/lib/lms/catalog";
import { getCourseProgress, getLessonPayload } from "@/lib/lms/learner";
import { KIND_LABEL, formatMinutes, pct } from "@/lib/lms/format";
import { cn, formatINR } from "@/lib/utils";
import { enrollCourse } from "@/app/learn/actions";

type Params = PageProps<"/learn/[course]/[lesson]">["params"];

export async function generateMetadata({ params }: PageProps<"/learn/[course]/[lesson]">): Promise<Metadata> {
  const { course: cs, lesson: ls } = await params;
  const course = await getCourse(cs);
  const lesson = course && lessonOrder(course).find((l) => l.slug === ls);
  return { title: lesson ? `${lesson.title} · ${course.title}` : "Lesson", robots: { index: false } };
}

function Sidebar({ course, currentId, completed, enrolled }: { course: CourseDetail; currentId: string; completed: Set<string>; enrolled: boolean }) {
  const total = course.lesson_count;
  const coursePct = pct(completed.size, total);
  return (
    <nav aria-label="Course content" className="flex flex-col gap-5">
      {enrolled && (
        <div className="rounded-xl border border-border bg-card p-3">
          <div className="mb-2 flex items-baseline justify-between text-sm">
            <span className="font-medium">{coursePct === 100 ? "Course complete" : "Your progress"}</span>
            <span className="text-xs tabular-nums text-muted-foreground">{completed.size}/{total} · {coursePct}%</span>
          </div>
          <Progress value={coursePct} label="Course progress" barClassName={coursePct === 100 ? "bg-success" : undefined} />
        </div>
      )}
      {course.modules.map((m, i) => {
        const done = m.lessons.filter((l) => completed.has(l.id)).length;
        return (
        <div key={m.id}>
          <div className="mb-1.5 flex items-center gap-2 px-2">
            <p className="min-w-0 flex-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">{i + 1}. {m.title}</p>
            {enrolled && <span className={cn("text-[11px] tabular-nums", done === m.lessons.length ? "text-success" : "text-muted-foreground")}>{done}/{m.lessons.length}</span>}
          </div>
          {enrolled && <Progress value={pct(done, m.lessons.length)} label={`${m.title} progress`} className="mx-2 mb-2 h-1 w-auto" barClassName={done === m.lessons.length ? "bg-success" : undefined} />}
          <ol className="flex flex-col gap-0.5">
            {m.lessons.map((l) => {
              const active = l.id === currentId;
              const done = completed.has(l.id);
              return (
                <li key={l.id}>
                  <Link href={`/learn/${course.slug}/${l.slug}`} aria-current={active ? "page" : undefined}
                    className={cn("flex items-center gap-2.5 rounded-lg px-2 py-2 text-sm transition-colors",
                      active ? "bg-primary/10 font-medium text-primary" : "text-muted-foreground hover:bg-accent hover:text-foreground")}>
                    {done ? <CheckCircle2 className="size-4 shrink-0 text-success" /> : <LessonIcon kind={l.kind} />}
                    <span className="min-w-0 flex-1 truncate">{l.title}</span>
                    {!enrolled && !l.is_preview ? <Lock className="size-3.5 opacity-60" aria-label="Locked" /> : <span className="text-xs tabular-nums opacity-70">{l.duration_minutes}m</span>}
                  </Link>
                </li>
              );
            })}
          </ol>
        </div>
        );
      })}
    </nav>
  );
}

async function Player({ params }: { params: Params }) {
  const { course: courseSlug, lesson: lessonSlug } = await params;
  await requireUser(`/learn/${courseSlug}/${lessonSlug}`);
  const course = await getCourse(courseSlug);
  if (!course) notFound();
  const order = lessonOrder(course);
  const idx = order.findIndex((l) => l.slug === lessonSlug);
  if (idx < 0) notFound();
  const lesson = order[idx];
  const prev = order[idx - 1];
  const next = order[idx + 1];
  const href = (s: string) => `/learn/${course.slug}/${s}`;

  const [prog, payload] = await Promise.all([getCourseProgress(course.id), getLessonPayload(lesson.id)]);
  const completed = new Set([...prog.progress.values()].filter((p) => p.completed_at).map((p) => p.lesson_id));
  const enrolled = !!prog.enrollment;
  const unlocked = payload.content !== null; // RLS is the source of truth for access
  const isDone = completed.has(lesson.id);
  const coursePct = pct(prog.completed, course.lesson_count);

  return (
    <div className="flex min-h-screen flex-1 flex-col">
      <ViewTracker lessonId={lesson.id} enabled={enrolled && unlocked} />
      <KeyNav prev={prev && href(prev.slug)} next={next && href(next.slug)} />

      <header className="sticky top-0 z-40 border-b border-border bg-background/85 backdrop-blur-md">
        <div className="flex h-14 items-center gap-3 px-3 sm:px-4">
          <Link href={`/courses/${course.slug}`} className={buttonVariants({ variant: "ghost", size: "icon" })} aria-label="Back to course">
            <ArrowLeft />
          </Link>
          <div className="hidden lg:block"><Logo href="/dashboard" /></div>
          <span className="hidden h-5 w-px bg-border lg:block" />
          <p className="min-w-0 flex-1 truncate text-sm font-medium">{course.title}</p>
          {enrolled && (
            <div className="hidden w-48 items-center gap-2 sm:flex" title={`${prog.completed}/${course.lesson_count} lessons complete`}>
              <Progress value={coursePct} />
              <span className="text-xs tabular-nums text-muted-foreground">{coursePct}%</span>
            </div>
          )}
          <ThemeToggle />
          <Link href="/dashboard" className={buttonVariants({ variant: "outline", size: "sm", className: "hidden sm:inline-flex" })}>Dashboard</Link>
        </div>
        {enrolled && <Progress value={coursePct} label="Course progress" className="h-0.5 rounded-none sm:hidden" />}
      </header>

      <div className="flex flex-1">
        <aside className="hidden w-80 shrink-0 border-r border-border lg:block">
          <div className="sticky top-14 max-h-[calc(100vh-3.5rem)] overflow-y-auto p-4">
            <Sidebar course={course} currentId={lesson.id} completed={completed} enrolled={enrolled} />
          </div>
        </aside>

        <main className="min-w-0 flex-1">
          <details className="group border-b border-border lg:hidden">
            <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-sm font-medium [&::-webkit-details-marker]:hidden">
              <Menu className="size-4" /> Course content
              <span className="ml-auto text-xs text-muted-foreground">Lesson {idx + 1} of {order.length}{enrolled && ` · ${coursePct}% done`}</span>
              <ChevronDown className="size-4 transition-transform group-open:rotate-180" />
            </summary>
            <div className="max-h-[60vh] overflow-y-auto px-2 pb-4">
              <Sidebar course={course} currentId={lesson.id} completed={completed} enrolled={enrolled} />
            </div>
          </details>

          <article key={lesson.id} className={cn("animate-fade-up mx-auto flex w-full flex-col gap-6 px-4 py-8 sm:px-8", lesson.kind === "cards" ? "max-w-4xl" : "max-w-3xl")}>
            <div className="flex flex-col gap-2">
              <p className="text-sm text-muted-foreground">{lesson.moduleTitle} · Lesson {idx + 1} of {order.length}</p>
              <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{lesson.title}</h1>
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="secondary" className="gap-1"><LessonIcon kind={lesson.kind} className="size-3" />{KIND_LABEL[lesson.kind]}</Badge>
                <Badge variant="outline">{formatMinutes(lesson.duration_minutes)}</Badge>
                {lesson.is_preview && !enrolled && <Badge>Free preview</Badge>}
                {isDone && <Badge className="bg-success/15 text-success">Completed</Badge>}
              </div>
            </div>

            {!unlocked ? (
              <div className="flex flex-col items-center gap-4 rounded-2xl border border-dashed border-border bg-muted/30 px-6 py-14 text-center">
                <span className="grid size-12 place-items-center rounded-full bg-primary/10 text-primary"><Lock className="size-5" /></span>
                <div>
                  <p className="font-semibold">This lesson is locked</p>
                  <p className="text-sm text-muted-foreground">
                    {course.price_paise === 0 ? "Enroll for free to unlock every lesson and track your progress." : `Unlock the full course for ${formatINR(course.price_paise)} + GST. Checkout arrives in Phase 3.`}
                  </p>
                </div>
                {course.price_paise === 0 ? (
                  <ActionButton action={enrollCourse} fields={{ courseId: course.id, courseSlug: course.slug, lessonSlug: lesson.slug }} pendingText="Enrolling…">Enroll for free</ActionButton>
                ) : (
                  <Button disabled>Buy now · coming soon</Button>
                )}
              </div>
            ) : (
              <>
                {payload.content?.video_provider && payload.content.video_ref && (
                  <VideoPlayer provider={payload.content.video_provider} refId={payload.content.video_ref} title={lesson.title}
                    lessonId={lesson.id} resumeAt={prog.progress.get(lesson.id)?.last_position_seconds ?? null} track={enrolled} />
                )}
                {lesson.kind === "cards" && (() => {
                  const deck = parseCardDeck(payload.content?.cards);
                  return deck ? <CardDeck key={lesson.id} deck={deck} storageKey={`deck:${lesson.id}`} />
                    : <p role="alert" className="rounded-xl border border-destructive/40 bg-destructive/5 p-4 text-sm">This card deck failed validation and can&apos;t be shown. The team has been notified.</p>;
                })()}
                {payload.content?.body_md && <Markdown>{payload.content.body_md}</Markdown>}
                {Array.isArray(payload.content?.resources) && payload.content.resources.length > 0 && (
                  <div className="rounded-xl border border-border p-4">
                    <p className="mb-2 text-sm font-semibold">Resources</p>
                    <ul className="flex flex-col gap-1.5 text-sm">
                      {(payload.content.resources as { label: string; url: string }[]).filter((r) => /^https:\/\//.test(r.url)).map((r) => (
                        <li key={r.url}>
                          <a href={r.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-primary hover:underline">
                            <ExternalLink className="size-3.5" />{r.label}
                          </a>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {lesson.kind === "quiz" && (
                  <QuizRunner key={lesson.id} lessonId={lesson.id} questions={payload.questions} passPct={lesson.pass_pct}
                    nextHref={next && href(next.slug)} enrolled={enrolled} lastAttempt={payload.lastAttempt} />
                )}
                {!enrolled && (
                  <div className="flex flex-col items-start gap-3 rounded-xl border border-primary/30 bg-primary/5 p-4 sm:flex-row sm:items-center">
                    <p className="flex-1 text-sm">
                      {course.price_paise === 0
                        ? "This course is free. Enroll (or just hit Complete) to save progress and unlock every lesson."
                        : "You are viewing a free preview. Buy the course to save progress and unlock every lesson."}
                    </p>
                    {course.price_paise === 0 && (
                      <ActionButton action={enrollCourse} fields={{ courseId: course.id, courseSlug: course.slug, lessonSlug: lesson.slug }} size="sm" pendingText="Enrolling…">Enroll free</ActionButton>
                    )}
                  </div>
                )}
              </>
            )}

            <div className="mt-4 flex items-center justify-between gap-3 border-t border-border pt-6">
              {prev ? (
                <Link href={href(prev.slug)} className={buttonVariants({ variant: "ghost" })} title="Previous (←)">
                  <ArrowLeft /> <span className="hidden max-w-48 truncate sm:inline">{prev.title}</span><span className="sm:hidden">Previous</span>
                </Link>
              ) : <span />}
              {unlocked && lesson.kind !== "quiz" && (enrolled || course.price_paise === 0) ? (
                <CompleteButton lessonId={lesson.id} completed={isDone} nextHref={next && href(next.slug)} enrollCourseId={enrolled ? undefined : course.id} />
              ) : next ? (
                <Link href={href(next.slug)} className={buttonVariants({ variant: "outline" })} title="Next (→)">
                  <span className="hidden max-w-48 truncate sm:inline">{next.title}</span><span className="sm:hidden">Next</span> <ArrowRight />
                </Link>
              ) : prog.enrollment?.completed_at ? (
                <Link href="/dashboard" className={buttonVariants()}>Course complete · back to dashboard</Link>
              ) : null}
            </div>
          </article>
        </main>
      </div>
    </div>
  );
}

function PlayerSkeleton() {
  return (
    <div className="flex flex-1 flex-col">
      <div className="h-14 border-b border-border" />
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-4 py-8">
        <Skeleton className="h-5 w-48" /><Skeleton className="h-9 w-3/4" /><Skeleton className="aspect-video w-full" />
      </div>
    </div>
  );
}

export default function LessonPage({ params }: PageProps<"/learn/[course]/[lesson]">) {
  return (
    <Suspense fallback={<PlayerSkeleton />}>
      <Player params={params} />
    </Suspense>
  );
}
