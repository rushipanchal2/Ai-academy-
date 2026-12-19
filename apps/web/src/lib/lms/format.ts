import type { CourseLevel, LessonKind } from "@/lib/database.types";

export const LEVEL_LABEL: Record<CourseLevel, string> = { beginner: "Beginner", intermediate: "Intermediate", advanced: "Advanced" };
export const KIND_LABEL: Record<LessonKind, string> = { video: "Video", article: "Reading", quiz: "Quiz", lab: "Hands-on lab", cards: "Visual cards" };

export function formatMinutes(min: number): string {
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

export function pct(done: number, total: number): number {
  return total > 0 ? Math.round((done / total) * 100) : 0;
}

/** Static class strings per accent so Tailwind can see them. */
export const ACCENT: Record<string, { cover: string; soft: string; text: string; ring: string; bar: string }> = {
  indigo:  { cover: "from-indigo-600 via-indigo-500 to-sky-500",    soft: "bg-indigo-500/10", text: "text-indigo-600 dark:text-indigo-300",  ring: "ring-indigo-500/30",  bar: "bg-indigo-500" },
  violet:  { cover: "from-violet-700 via-fuchsia-600 to-pink-500",  soft: "bg-violet-500/10", text: "text-violet-600 dark:text-violet-300",  ring: "ring-violet-500/30",  bar: "bg-violet-500" },
  emerald: { cover: "from-emerald-600 via-teal-500 to-cyan-500",    soft: "bg-emerald-500/10", text: "text-emerald-600 dark:text-emerald-300", ring: "ring-emerald-500/30", bar: "bg-emerald-500" },
  amber:   { cover: "from-amber-500 via-orange-500 to-rose-500",    soft: "bg-amber-500/10", text: "text-amber-600 dark:text-amber-300",    ring: "ring-amber-500/30",   bar: "bg-amber-500" },
  rose:    { cover: "from-rose-600 via-pink-500 to-orange-400",     soft: "bg-rose-500/10", text: "text-rose-600 dark:text-rose-300",      ring: "ring-rose-500/30",    bar: "bg-rose-500" },
  sky:     { cover: "from-sky-600 via-cyan-500 to-emerald-400",     soft: "bg-sky-500/10", text: "text-sky-600 dark:text-sky-300",        ring: "ring-sky-500/30",     bar: "bg-sky-500" },
};
export const accent = (name: string) => ACCENT[name] ?? ACCENT.indigo;
