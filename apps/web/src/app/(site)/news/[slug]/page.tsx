import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { connection } from "next/server";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { getShort, type ShortReport } from "@/lib/news";

export async function generateMetadata({ params }: PageProps<"/news/[slug]">): Promise<Metadata> {
  const s = await getShort((await params).slug);
  if (!s) return { title: "Not found", robots: { index: false } };
  return {
    title: s.headline, description: s.summary.slice(0, 160), alternates: { canonical: `/news/${s.slug}` },
    openGraph: { type: "article", title: s.headline, description: s.summary.slice(0, 200), publishedTime: s.published_at },
  };
}

const SECTIONS: Array<[keyof ShortReport, string]> = [
  ["executive_summary", "In short"], ["how_it_works", "How it works"], ["benchmarks_and_limits", "Benchmarks and limits"], ["try_it", "Try it"],
];

async function Short({ params }: { params: PageProps<"/news/[slug]">["params"] }) {
  await connection();
  const s = await getShort((await params).slug);
  if (!s) notFound();
  const report = (s.report ?? {}) as ShortReport;
  return (
    <article className="flex flex-col gap-6">
      <div className="flex flex-wrap gap-2">{s.tags.map((t) => <Badge key={t} variant="outline">{t}</Badge>)}</div>
      <h1 className="text-3xl font-semibold leading-tight tracking-tight">{s.headline}</h1>
      <p className="text-lg leading-relaxed">{s.summary}</p>
      {s.takeaway && <p className="rounded-xl bg-primary/5 px-4 py-3"><span className="font-medium text-primary">Takeaway:</span> {s.takeaway}</p>}
      {SECTIONS.filter(([k]) => report[k]).map(([k, label]) => (
        <section key={k} className="flex flex-col gap-1.5">
          <h2 className="text-lg font-semibold tracking-tight">{label}</h2>
          <p className="leading-relaxed text-muted-foreground">{report[k]}</p>
        </section>
      ))}
      <a href={s.source_url} target="_blank" rel="noopener noreferrer nofollow" className="text-sm text-primary underline-offset-4 hover:underline">Read the source: {s.source_title ?? s.source_url}</a>
    </article>
  );
}

export default function ShortPage({ params }: PageProps<"/news/[slug]">) {
  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-12 sm:px-6">
      <Link href="/news" className="mb-8 inline-block text-sm text-muted-foreground hover:text-foreground">← All AI Shorts</Link>
      <Suspense fallback={<Skeleton className="h-96" />}>
        <Short params={params} />
      </Suspense>
    </div>
  );
}
