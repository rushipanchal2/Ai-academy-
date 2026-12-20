import Link from "next/link";
import { Suspense } from "react";
import { connection } from "next/server";
import { ArrowRight, Award, CalendarClock, Code2, Sparkles } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { CourseCard } from "@/components/lms/course-card";
import { PathCard } from "@/components/lms/path-card";
import { getCatalog } from "@/lib/lms/catalog";
import { jsonLd, organizationLd, SITE_NAME, siteUrl } from "@/lib/seo/site";

const FEATURES = [
  { icon: Code2, title: "Labs, not lectures", body: "Every module ships a runnable notebook on free Colab or Kaggle GPUs." },
  { icon: CalendarClock, title: "Live on weekends", body: "Saturday and Sunday live sessions with the instructor, recorded for replay." },
  { icon: Sparkles, title: "Instant feedback", body: "Auto-graded checkpoints with explanations. Retake until it sticks." },
  { icon: Award, title: "Verifiable certificates", body: "QR-verifiable certificates tied to your graded work, with Open Badges credentials." },
];

async function Catalog() {
  await connection();
  const { paths, courses } = await getCatalog();
  return (
    <>
      <section className="mx-auto w-full max-w-6xl px-4 py-16 sm:px-6">
        <div className="mb-8 flex items-end justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-primary">Learning path</p>
            <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">Start with a guided path</h2>
          </div>
        </div>
        <div className="grid gap-6">
          {paths.map((p) => <PathCard key={p.id} path={p} />)}
        </div>
      </section>
      <section className="mx-auto w-full max-w-6xl px-4 pb-16 sm:px-6">
        <div className="mb-8 flex items-end justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-primary">Courses</p>
            <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">Or pick a course</h2>
          </div>
          <Link href="/courses" className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline">
            All courses <ArrowRight className="size-4" />
          </Link>
        </div>
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {courses.map((c) => <CourseCard key={c.id} course={c} />)}
        </div>
      </section>
    </>
  );
}

function CatalogSkeleton() {
  return (
    <div className="mx-auto grid w-full max-w-6xl gap-6 px-4 py-16 sm:px-6">
      <Skeleton className="h-64" />
      <div className="grid gap-6 sm:grid-cols-3"><Skeleton className="h-72" /><Skeleton className="h-72" /><Skeleton className="h-72" /></div>
    </div>
  );
}

const SITE_LD = {
  "@context": "https://schema.org",
  "@graph": [organizationLd(), { "@type": "WebSite", "@id": siteUrl("/#site"), name: SITE_NAME, url: siteUrl("/"), inLanguage: "en-IN", publisher: { "@id": siteUrl("/#org") } }],
};

export default function Home() {
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={jsonLd(SITE_LD)} />
      <section className="relative isolate overflow-hidden">
        <div className="bg-grid absolute inset-0 -z-10" />
        <div className="absolute left-1/2 top-0 -z-10 h-[420px] w-[820px] -translate-x-1/2 rounded-full bg-gradient-to-r from-indigo-500/25 via-violet-500/20 to-fuchsia-500/25 blur-3xl" />
        <div className="mx-auto flex w-full max-w-6xl flex-col items-start gap-6 px-4 pb-20 pt-20 sm:px-6 sm:pt-28">
          <span className="animate-fade-up inline-flex items-center gap-2 rounded-full border border-border bg-background/70 px-3 py-1 text-xs font-medium text-muted-foreground backdrop-blur">
            <span className="size-1.5 rounded-full bg-success" /> New cohort: Applied LLM Engineering
          </span>
          <h1 className="animate-fade-up max-w-3xl text-4xl font-semibold tracking-tight [animation-delay:60ms] sm:text-6xl">
            Ship production AI,{" "}
            <span className="bg-gradient-to-r from-indigo-500 via-violet-500 to-fuchsia-500 bg-clip-text text-transparent">not notebooks.</span>
          </h1>
          <p className="animate-fade-up max-w-2xl text-lg text-muted-foreground [animation-delay:120ms]">
            Hands-on courses, weekend live classes, auto-graded labs and verifiable certificates, taught by a practising AI engineer.
          </p>
          <div className="animate-fade-up flex flex-wrap gap-3 [animation-delay:180ms]">
            <Link href="/paths/applied-llm-engineering" className={buttonVariants({ size: "lg" })}>
              Start the free path <ArrowRight />
            </Link>
            <Link href="/courses" className={buttonVariants({ size: "lg", variant: "outline" })}>Browse courses</Link>
          </div>
        </div>
      </section>

      <section className="border-y border-border/60 bg-muted/30">
        <div className="mx-auto grid w-full max-w-6xl gap-6 px-4 py-10 sm:grid-cols-2 sm:px-6 lg:grid-cols-4">
          {FEATURES.map(({ icon: Icon, title, body }) => (
            <div key={title} className="flex gap-3">
              <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary"><Icon className="size-4.5" /></span>
              <div>
                <p className="font-medium">{title}</p>
                <p className="text-sm text-muted-foreground">{body}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      <Suspense fallback={<CatalogSkeleton />}>
        <Catalog />
      </Suspense>
    </>
  );
}
