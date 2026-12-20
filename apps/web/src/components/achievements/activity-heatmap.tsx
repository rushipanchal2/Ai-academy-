import { cn } from "@/lib/utils";

/** 12 weeks × 7 days, IST. One hue, four steps; every cell has a title for screen readers and hover. */
const STEPS = ["bg-muted", "bg-primary/25", "bg-primary/50", "bg-primary/75", "bg-primary"];
const step = (xp: number, max: number) => (xp <= 0 ? 0 : Math.min(4, 1 + Math.floor((xp / Math.max(max, 1)) * 3.999)));
const label = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });

export function ActivityHeatmap({ days }: { days: { day: string; xp: number }[] }) {
  if (days.length === 0) return null;
  const max = Math.max(...days.map((d) => d.xp));
  // Pad so columns are Monday-first weeks.
  const first = new Date(`${days[0]!.day}T00:00:00Z`);
  const pad = (first.getUTCDay() + 6) % 7;
  const cells: ({ day: string; xp: number } | null)[] = [...Array(pad).fill(null), ...days];
  const weeks: (typeof cells)[] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  const active = days.filter((d) => d.xp > 0).length;
  return (
    <figure className="flex flex-col gap-2">
      <div className="flex gap-[3px] overflow-x-auto" role="img" aria-label={`${active} active days in the last 12 weeks`}>
        {weeks.map((w, i) => (
          <div key={i} className="flex flex-col gap-[3px]">
            {w.map((c, j) => c
              ? <span key={j} title={`${label.format(new Date(`${c.day}T00:00:00Z`))}: ${c.xp} XP`} className={cn("size-3 rounded-[3px]", STEPS[step(c.xp, max)])} />
              : <span key={j} className="size-3" />)}
          </div>
        ))}
      </div>
      <figcaption className="flex items-center justify-between text-xs text-muted-foreground">
        <span>{active} active day{active === 1 ? "" : "s"} in 12 weeks</span>
        <span className="flex items-center gap-1">Less {STEPS.map((s) => <span key={s} className={cn("size-2.5 rounded-[2px]", s)} />)} More</span>
      </figcaption>
    </figure>
  );
}
