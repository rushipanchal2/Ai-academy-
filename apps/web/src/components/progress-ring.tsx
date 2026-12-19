import { cn } from "@/lib/utils";

export function ProgressRing({ value, size = 56, stroke = 6, className, children }: {
  value: number; size?: number; stroke?: number; className?: string; children?: React.ReactNode;
}) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(100, value));
  return (
    <div className={cn("relative inline-grid place-items-center", className)} style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke} className="fill-none stroke-muted" />
        <circle cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke} strokeLinecap="round"
          strokeDasharray={c} strokeDashoffset={c - (v / 100) * c}
          className="fill-none stroke-primary transition-[stroke-dashoffset] duration-700 ease-out" />
      </svg>
      <span className="absolute text-xs font-semibold tabular-nums">{children ?? `${v}%`}</span>
    </div>
  );
}
