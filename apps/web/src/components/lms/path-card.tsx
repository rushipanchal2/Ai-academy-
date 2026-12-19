import Link from "next/link";
import { ArrowRight, Check } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { CourseCover } from "@/components/lms/course-cover";
import type { PathDetail } from "@/lib/lms/catalog";
import { LEVEL_LABEL, formatMinutes } from "@/lib/lms/format";

export function PathCard({ path }: { path: PathDetail }) {
  const minutes = path.courses.reduce((s, c) => s + c.total_minutes, 0);
  const lessons = path.courses.reduce((s, c) => s + c.lesson_count, 0);
  return (
    <Link href={`/paths/${path.slug}`}
      className="group grid overflow-hidden rounded-2xl border border-border bg-card shadow-xs transition-all hover:shadow-xl hover:shadow-primary/5 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <CourseCover accentName={path.accent} title={path.title} size="lg" className="min-h-48" label={`${path.courses.length} courses · ${formatMinutes(minutes)}`} />
      <div className="flex flex-col gap-4 p-6 sm:p-8">
        <div className="flex flex-wrap gap-2">
          <Badge>{LEVEL_LABEL[path.level]} → Intermediate</Badge>
          <Badge variant="secondary">{lessons} lessons</Badge>
        </div>
        <div>
          <h3 className="text-xl font-semibold tracking-tight group-hover:text-primary sm:text-2xl">{path.title}</h3>
          <p className="mt-1 text-muted-foreground">{path.subtitle}</p>
        </div>
        <ul className="grid gap-1.5 text-sm sm:grid-cols-2">
          {path.outcomes.slice(0, 4).map((o) => (
            <li key={o} className="flex gap-2"><Check className="mt-0.5 size-4 shrink-0 text-success" />{o}</li>
          ))}
        </ul>
        <span className="mt-auto inline-flex items-center gap-1 text-sm font-medium text-primary">
          View path <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
        </span>
      </div>
    </Link>
  );
}
