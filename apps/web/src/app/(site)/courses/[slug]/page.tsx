import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ArrowRight, Check, Clock, GraduationCap, Layers, PlayCircle, UserRound } from "lucide-react";
import { ActionButton } from "@/components/action-form";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { CourseCover } from "@/components/lms/course-cover";
import { Curriculum } from "@/components/lms/curriculum";
import { CourseExams } from "@/components/exams/course-exams";
import { PriceTag } from "@/components/lms/course-card";
import { getSessionUser } from "@/lib/auth/dal";
import { getCourse, lessonOrder, type CourseDetail } from "@/lib/lms/catalog";
import { getCourseProgress } from "@/lib/lms/learner";
import { LEVEL_LABEL, formatMinutes, pct } from "@/lib/lms/format";
import { formatINR } from "@/lib/utils";
import { quote } from "@academy/shared/billing";
import { enrollCourse } from "@/app/learn/actions";
import { courseLd, jsonLd } from "@/lib/seo/site";

export async function generateMetadata({ params }: PageProps<"/courses/[slug]">): Promise<Metadata> {
  const course = await getCourse((await params).slug);
  if (!course) return { title: "Course not found", robots: { index: false } };
  const description = course.subtitle ?? course.description?.slice(0, 160) ?? undefined;
  return {
    title: course.title, description,
    alternates: { canonical: `/courses/${course.slug}` },
    openGraph: { title: course.title, description, url: `/courses/${course.slug}` },
  };
}

async function EnrollPanel({ course }: { course: CourseDetail }) {
  const user = await getSessionUser();
  // Indicative (intra-state split); exact CGST/SGST vs IGST is computed at checkout from the buyer's state.
  const gst = quote({ listPaise: course.price_paise, sellerState: "00" }).totalPaise - course.price_paise;
  const firstPreview = lessonOrder(course).find((l) => l.is_preview);

  let body: React.ReactNode;
  let completedIds = new Set<string>();
  let enrolled = false;
  if (!user) {
    body = (
      <>
        <Link href={`/login?next=${encodeURIComponent(`/courses/${course.slug}`)}`} className={buttonVariants({ size: "lg", className: "w-full" })}>
          {course.price_paise === 0 ? "Sign in to start free" : "Sign in to preview"} <ArrowRight />
        </Link>
        <p className="text-center text-xs text-muted-foreground">Google or email code. No password.</p>
      </>
    );
  } else {
    const prog = await getCourseProgress(course.id);
    enrolled = !!prog.enrollment;
    completedIds = new Set([...prog.progress.values()].filter((p) => p.completed_at).map((p) => p.lesson_id));
    if (prog.enrollment) {
      const p = pct(prog.completed, course.lesson_count);
      body = (
        <>
          <div className="flex items-center justify-between text-sm">
            <span className="font-medium">{prog.enrollment.completed_at ? "Completed 🎉" : "Your progress"}</span>
            <span className="tabular-nums text-muted-foreground">{prog.completed}/{course.lesson_count} lessons</span>
          </div>
          <Progress value={p} />
          <Link href={`/learn/${course.slug}`} className={buttonVariants({ size: "lg", className: "w-full" })}>
            {prog.completed === 0 ? "Start learning" : "Continue learning"} <ArrowRight />
          </Link>
        </>
      );
    } else if (course.price_paise === 0) {
      body = (
        <ActionButton action={enrollCourse} fields={{ courseId: course.id, courseSlug: course.slug }} size="lg" buttonClassName="w-full" pendingText="Enrolling…">
          Enroll for free <ArrowRight />
        </ActionButton>
      );
    } else {
      body = (
        <>
          <dl className="grid grid-cols-2 gap-y-1 text-sm">
            <dt className="text-muted-foreground">Price</dt><dd className="text-right tabular-nums">{formatINR(course.price_paise)}</dd>
            <dt className="text-muted-foreground">GST (18%)</dt><dd className="text-right tabular-nums">{formatINR(gst)}</dd>
            <dt className="font-medium">Total</dt><dd className="text-right font-semibold tabular-nums">{formatINR(course.price_paise + gst)}</dd>
          </dl>
          <Link href={`/checkout/${course.slug}`} className={buttonVariants({ size: "lg", className: "w-full" })}>
            Buy now <ArrowRight />
          </Link>
          <p className="text-center text-xs text-muted-foreground">UPI, cards, netbanking via Razorpay · GST invoice included</p>
          {firstPreview && (
            <Link href={`/learn/${course.slug}/${firstPreview.slug}`} className={buttonVariants({ variant: "outline", className: "w-full" })}>
              <PlayCircle /> Watch free preview
            </Link>
          )}
        </>
      );
    }
  }

  return { body, completedIds, signedIn: !!user, enrolled };
}

async function CourseContent({ params }: { params: PageProps<"/courses/[slug]">["params"] }) {
  const course = await getCourse((await params).slug);
  if (!course) notFound();
  const panel = await EnrollPanel({ course });
  const enrolledOrFree = (l: { is_preview: boolean }) => panel.signedIn && (l.is_preview || course.price_paise === 0);

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={jsonLd(courseLd(course))} />
      <section className="relative isolate overflow-hidden border-b border-border/60">
        <div className="bg-grid absolute inset-0 -z-10" />
        <div className="mx-auto grid w-full max-w-6xl gap-10 px-4 py-12 sm:px-6 lg:grid-cols-[minmax(0,1fr)_360px]">
          <div className="flex flex-col gap-5">
            {course.paths[0] && (
              <Link href={`/paths/${course.paths[0].slug}`} className="w-fit text-sm font-medium text-primary hover:underline">
                Part of {course.paths[0].title}
              </Link>
            )}
            <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{course.title}</h1>
            <p className="max-w-2xl text-lg text-muted-foreground">{course.subtitle}</p>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-muted-foreground">
              <span className="inline-flex items-center gap-1.5"><GraduationCap className="size-4" />{LEVEL_LABEL[course.level]}</span>
              <span className="inline-flex items-center gap-1.5"><Layers className="size-4" />{course.module_count} modules · {course.lesson_count} lessons</span>
              <span className="inline-flex items-center gap-1.5"><Clock className="size-4" />{formatMinutes(course.total_minutes)}</span>
              {course.instructor_name && <span className="inline-flex items-center gap-1.5"><UserRound className="size-4" />{course.instructor_name}</span>}
            </div>
            <div className="flex flex-wrap gap-1.5">{course.tags.map((t) => <Badge key={t} variant="secondary">{t}</Badge>)}</div>
          </div>
          <aside className="lg:row-span-2">
            <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-lg shadow-primary/5 lg:sticky lg:top-24">
              <CourseCover accentName={course.accent} title={course.title} className="h-40" size="lg" />
              <div className="flex flex-col gap-4 p-5">
                <div className="text-2xl"><PriceTag paise={course.price_paise} /></div>
                {panel.body}
              </div>
            </div>
          </aside>
        </div>
      </section>

      <div className="mx-auto grid w-full max-w-6xl gap-10 px-4 py-12 sm:px-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="flex flex-col gap-10">
          <section className="rounded-2xl border border-border bg-card p-6">
            <h2 className="mb-4 text-lg font-semibold tracking-tight">What you will learn</h2>
            <ul className="grid gap-3 sm:grid-cols-2">
              {course.outcomes.map((o) => (
                <li key={o} className="flex gap-2 text-sm"><Check className="mt-0.5 size-4 shrink-0 text-success" />{o}</li>
              ))}
            </ul>
          </section>
          <section>
            <h2 className="mb-2 text-lg font-semibold tracking-tight">About this course</h2>
            <p className="text-muted-foreground">{course.description}</p>
          </section>
          <section>
            <div className="mb-4 flex items-end justify-between">
              <h2 className="text-lg font-semibold tracking-tight">Curriculum</h2>
              <span className="text-sm text-muted-foreground">{course.lesson_count} lessons · {formatMinutes(course.total_minutes)}</span>
            </div>
            <Curriculum course={course} completed={panel.completedIds} canOpen={enrolledOrFree} tracking={panel.enrolled} />
          </section>
          {panel.signedIn && <CourseExams courseId={course.id} />}
        </div>
      </div>
    </>
  );
}

export default function CoursePage({ params }: PageProps<"/courses/[slug]">) {
  return (
    <Suspense fallback={<div className="mx-auto w-full max-w-6xl px-4 py-12 sm:px-6"><Skeleton className="h-64" /></div>}>
      <CourseContent params={params} />
    </Suspense>
  );
}
