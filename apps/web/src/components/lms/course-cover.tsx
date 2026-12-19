import { Brain, Database, Network, Route } from "lucide-react";
import { accent } from "@/lib/lms/format";
import { cn } from "@/lib/utils";

const ICONS = { indigo: Brain, emerald: Database, violet: Route, amber: Network, rose: Brain, sky: Network } as const;

/** Generated cover art: no image hosting needed, consistent in both themes. */
export function CourseCover({ accentName, title, className, size = "md", label }: {
  accentName: string; title: string; className?: string; size?: "sm" | "md" | "lg"; label?: string;
}) {
  const a = accent(accentName);
  const Icon = ICONS[accentName as keyof typeof ICONS] ?? Brain;
  return (
    <div className={cn("relative isolate overflow-hidden bg-gradient-to-br text-white", a.cover, className)} aria-hidden>
      <div className="cover-pattern absolute inset-0 -z-10 opacity-70" />
      <div className="absolute -right-8 -top-10 size-40 rounded-full bg-white/15 blur-2xl" />
      <div className="absolute -bottom-12 -left-6 size-36 rounded-full bg-black/15 blur-2xl" />
      <Icon className={cn("absolute right-4 bottom-4 text-white/80", size === "lg" ? "size-20" : size === "md" ? "size-12" : "size-8")} strokeWidth={1.4} />
      {label && <span className="absolute left-4 top-4 rounded-full bg-white/20 px-2.5 py-0.5 text-xs font-medium backdrop-blur">{label}</span>}
      <span className="sr-only">{title}</span>
    </div>
  );
}
