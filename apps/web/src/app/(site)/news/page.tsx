import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { connection } from "next/server";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { getShorts } from "@/lib/news";

export const metadata: Metadata = { title: "AI Shorts", description: "AI research and releases in 60 seconds, for engineers. Every short links its source." };

const when = (s: string) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" }).format(new Date(s));

async function List() {
  await connection();
  const shorts = await getShorts();
  if (shorts.length === 0) return <p className="text-muted-foreground">The first shorts land here soon.</p>;
  return (
    <div className="grid gap-5 md:grid-cols-2">
      {shorts.map((s) => (
        <article key={s.id} className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-5 shadow-sm">
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span>{when(s.published_at)}</span>
            {s.tags.slice(0, 3).map((t) => <Badge key={t} variant="outline">{t}</Badge>)}
          </div>
          <h2 className="text-lg font-semibold leading-snug tracking-tight"><Link href={`/news/${s.slug}`} className="hover:underline">{s.headline}</Link></h2>
          <p className="text-sm leading-relaxed">{s.summary}</p>
          {s.takeaway && <p className="rounded-lg bg-primary/5 px-3 py-2 text-sm"><span className="font-medium text-primary">Takeaway:</span> {s.takeaway}</p>}
          <a href={s.source_url} target="_blank" rel="noopener noreferrer nofollow" className="mt-auto text-xs text-muted-foreground underline-offset-4 hover:underline">Source: {s.source_title ?? new URL(s.source_url).hostname}</a>
        </article>
      ))}
    </div>
  );
}

export default function NewsPage() {
  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-12 sm:px-6">
      <div className="mb-10">
        <h1 className="text-3xl font-semibold tracking-tight">AI Shorts</h1>
        <p className="mt-1 text-muted-foreground">Papers, model releases and lab posts, summarised in 60 seconds. Drafted by our agents, checked against the source, reviewed before publishing.</p>
      </div>
      <Suspense fallback={<div className="grid gap-5 md:grid-cols-2"><Skeleton className="h-56" /><Skeleton className="h-56" /></div>}>
        <List />
      </Suspense>
    </div>
  );
}
