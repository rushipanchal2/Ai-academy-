"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Circle, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { idleState } from "@/lib/action-state";
import { recordLessonView, setLessonComplete } from "@/app/learn/actions";

const fd = (o: Record<string, string | number | undefined>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) if (v !== undefined) f.set(k, String(v));
  return f;
};

/** Records "last viewed" once per lesson mount (drives Continue learning). */
export function ViewTracker({ lessonId, enabled }: { lessonId: string; enabled: boolean }) {
  useEffect(() => {
    if (enabled) void recordLessonView(idleState, fd({ lessonId }));
  }, [lessonId, enabled]);
  return null;
}

/** ← / → keyboard navigation between lessons (ignored while typing). */
export function KeyNav({ prev, next }: { prev?: string; next?: string }) {
  const router = useRouter();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.defaultPrevented) return; // e.g. a card deck consumed the key
      if (e.metaKey || e.ctrlKey || e.altKey || t.closest("input, textarea, select, [contenteditable], iframe")) return;
      if (e.key === "ArrowLeft" && prev) router.push(prev);
      if (e.key === "ArrowRight" && next) router.push(next);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [prev, next, router]);
  return null;
}

/** `enrollCourseId`: learner isn't enrolled yet; completing also enrolls them (free courses only). */
export function CompleteButton({ lessonId, completed, nextHref, enrollCourseId }: { lessonId: string; completed: boolean; nextHref?: string; enrollCourseId?: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const run = (value: boolean, advance: boolean) =>
    start(async () => {
      setError(null);
      const r = await setLessonComplete(idleState, fd({ lessonId, completed: String(value), courseId: value ? enrollCourseId : undefined }));
      if (r.status === "error") return setError(r.message);
      if (advance && nextHref) router.push(nextHref);
    });

  return (
    <div className="flex flex-col items-end gap-1">
      {completed ? (
        <div className="flex gap-2">
          <Button variant="ghost" size="sm" disabled={pending} onClick={() => run(false, false)} className="text-success hover:text-success">
            {pending ? <Loader2 className="animate-spin" /> : <CheckCircle2 />} Completed
          </Button>
          {nextHref && <Button onClick={() => router.push(nextHref)}>Next lesson →</Button>}
        </div>
      ) : (
        <Button disabled={pending} onClick={() => run(true, true)}>
          {pending ? <Loader2 className="animate-spin" /> : <Circle />}
          {nextHref ? "Complete & continue" : "Mark complete"}
        </Button>
      )}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
  );
}

/**
 * YouTube via the privacy-enhanced nocookie domain, or a direct file URL with resume support.
 * Mux / Bunny / Cloudflare Stream plug in here later (signed playback URLs from a route handler).
 */
export function VideoPlayer({ provider, refId, title, lessonId, resumeAt, track }: {
  provider: string; refId: string; title: string; lessonId: string; resumeAt: number | null; track: boolean;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const last = useRef(0);
  if (provider === "youtube") {
    const src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(refId)}?rel=0&modestbranding=1${resumeAt ? `&start=${resumeAt}` : ""}`;
    return (
      <div className="aspect-video w-full overflow-hidden rounded-xl border border-border bg-black shadow-lg">
        <iframe src={src} title={title} className="size-full" loading="lazy"
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
          referrerPolicy="strict-origin-when-cross-origin" allowFullScreen />
      </div>
    );
  }
  return (
    <video ref={ref} controls preload="metadata" className="aspect-video w-full rounded-xl border border-border bg-black shadow-lg" src={refId}
      onLoadedMetadata={() => { if (resumeAt && ref.current) ref.current.currentTime = resumeAt; }}
      onTimeUpdate={() => {
        const t = Math.floor(ref.current?.currentTime ?? 0);
        if (track && Math.abs(t - last.current) >= 15) {
          last.current = t;
          void recordLessonView(idleState, fd({ lessonId, position: t }));
        }
      }} />
  );
}
