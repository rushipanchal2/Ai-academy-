import Link from "next/link";
import { CheckCircle2, ChevronDown, Lock } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { LessonIcon } from "@/components/lms/lesson-icon";
import type { CourseDetail } from "@/lib/lms/catalog";
import { Progress } from "@/components/ui/progress";
import { KIND_LABEL, formatMinutes, pct } from "@/lib/lms/format";
import { cn } from "@/lib/utils";

/** Course-page syllabus. `canOpen(lesson)` decides link vs locked row. */
export function Curriculum({ course, completed, canOpen, tracking = completed.size > 0 }: {
  course: CourseDetail;
  completed: Set<string>;
  canOpen: (l: { is_preview: boolean }) => boolean;
  /** Show per-module progress bars (enrolled learners). */
  tracking?: boolean;
}) {
  return (
    <div className="flex flex-col gap-3">
      {course.modules.map((m, i) => {
        const mins = m.lessons.reduce((s, l) => s + l.duration_minutes, 0);
        const done = m.lessons.filter((l) => completed.has(l.id)).length;
        return (
          <details key={m.id} open={i === 0} className="group overflow-hidden rounded-xl border border-border bg-card">
            <summary className="flex cursor-pointer list-none items-center gap-4 p-4 hover:bg-accent/40 [&::-webkit-details-marker]:hidden">
              <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary/10 text-sm font-semibold text-primary">{i + 1}</span>
              <div className="min-w-0 flex-1">
                <p className="font-medium">{m.title}</p>
                <p className="truncate text-sm text-muted-foreground">{m.summary}</p>
                {tracking && (
                  <Progress value={pct(done, m.lessons.length)} label={`${m.title} progress`} className="mt-2 h-1 max-w-xs"
                    barClassName={done === m.lessons.length ? "bg-success" : undefined} />
                )}
              </div>
              <span className="hidden text-xs text-muted-foreground sm:block">
                {tracking ? `${done}/${m.lessons.length} done · ` : `${m.lessons.length} lessons · `}{formatMinutes(mins)}
              </span>
              <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
            </summary>
            <ol className="border-t border-border">
              {m.lessons.map((l) => {
                const open = canOpen(l);
                const isDone = completed.has(l.id);
                const row = (
                  <>
                    {isDone ? <CheckCircle2 className="size-4 shrink-0 text-success" /> : <LessonIcon kind={l.kind} className="text-muted-foreground" />}
                    <span className={cn("min-w-0 flex-1 truncate text-sm", open && "group-hover/row:text-primary")}>{l.title}</span>
                    {l.is_preview && <Badge variant="outline" className="hidden sm:inline-flex">Preview</Badge>}
                    <span className="hidden w-24 text-right text-xs text-muted-foreground sm:block">{KIND_LABEL[l.kind]}</span>
                    <span className="w-14 text-right text-xs tabular-nums text-muted-foreground">{formatMinutes(l.duration_minutes)}</span>
                    {!open && <Lock className="size-3.5 shrink-0 text-muted-foreground" />}
                  </>
                );
                return (
                  <li key={l.id} className="border-b border-border/60 last:border-b-0">
                    {open ? (
                      <Link href={`/learn/${course.slug}/${l.slug}`} className="group/row flex items-center gap-3 px-4 py-3 hover:bg-accent/40">{row}</Link>
                    ) : (
                      <div className="flex items-center gap-3 px-4 py-3 opacity-80">{row}</div>
                    )}
                  </li>
                );
              })}
            </ol>
          </details>
        );
      })}
    </div>
  );
}
