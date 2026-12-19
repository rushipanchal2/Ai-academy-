import { BookOpenText, FlaskConical, GalleryHorizontalEnd, ListChecks, PlayCircle } from "lucide-react";
import type { LessonKind } from "@/lib/database.types";
import { cn } from "@/lib/utils";

const ICONS = { video: PlayCircle, article: BookOpenText, quiz: ListChecks, lab: FlaskConical, cards: GalleryHorizontalEnd } as const;

export function LessonIcon({ kind, className }: { kind: LessonKind; className?: string }) {
  const Icon = ICONS[kind];
  return <Icon className={cn("size-4 shrink-0", className)} aria-hidden />;
}
