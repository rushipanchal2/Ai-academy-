import {
  AlertTriangle, BookOpen, Bot, Braces, Brain, Check, Clock, Code2, Coins, Database, FileText, Files, Filter, FlaskConical,
  Gauge, Hash, Layers, Link2, MessageSquare, RefreshCw, Scissors, Search, Server, Shield, Sparkles, Target, Type, User, X, Zap,
  type LucideIcon,
} from "lucide-react";
import type { CARD_ICONS, CARD_TONES } from "@academy/shared/cards";
import { Fragment } from "react";

export const ICON: Record<(typeof CARD_ICONS)[number], LucideIcon> = {
  brain: Brain, text: Type, hash: Hash, database: Database, search: Search, file: FileText, files: Files, scissors: Scissors,
  layers: Layers, filter: Filter, sparkles: Sparkles, shield: Shield, check: Check, x: X, alert: AlertTriangle, code: Code2,
  braces: Braces, user: User, bot: Bot, server: Server, zap: Zap, clock: Clock, coins: Coins, gauge: Gauge, target: Target,
  book: BookOpen, link: Link2, refresh: RefreshCw, flask: FlaskConical, message: MessageSquare,
};

type Tone = (typeof CARD_TONES)[number];
/** Static class strings per tone so Tailwind sees them. */
export const TONE: Record<Tone, { fill: string; soft: string; text: string; ring: string; glow: string }> = {
  indigo:  { fill: "bg-indigo-500",  soft: "bg-indigo-500/12",  text: "text-indigo-600 dark:text-indigo-300",   ring: "ring-indigo-500/35",  glow: "from-indigo-500/25" },
  violet:  { fill: "bg-violet-500",  soft: "bg-violet-500/12",  text: "text-violet-600 dark:text-violet-300",   ring: "ring-violet-500/35",  glow: "from-violet-500/25" },
  emerald: { fill: "bg-emerald-500", soft: "bg-emerald-500/12", text: "text-emerald-600 dark:text-emerald-300", ring: "ring-emerald-500/35", glow: "from-emerald-500/25" },
  amber:   { fill: "bg-amber-500",   soft: "bg-amber-500/12",   text: "text-amber-700 dark:text-amber-300",     ring: "ring-amber-500/35",   glow: "from-amber-500/25" },
  rose:    { fill: "bg-rose-500",    soft: "bg-rose-500/12",    text: "text-rose-600 dark:text-rose-300",       ring: "ring-rose-500/35",    glow: "from-rose-500/25" },
  sky:     { fill: "bg-sky-500",     soft: "bg-sky-500/12",     text: "text-sky-600 dark:text-sky-300",         ring: "ring-sky-500/35",     glow: "from-sky-500/25" },
};
export const TONE_ORDER: Tone[] = ["indigo", "sky", "emerald", "amber", "rose", "violet"];
export const tone = (t: Tone | undefined, fallback: Tone = "indigo") => TONE[t ?? fallback];

/** Inline subset used in card text: **bold** and `code`. Everything else is literal text (no HTML). */
export function Inline({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).filter(Boolean);
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith("**") && p.endsWith("**") && p.length > 4 ? <strong key={i} className="font-semibold text-foreground">{p.slice(2, -2)}</strong>
        : p.startsWith("`") && p.endsWith("`") && p.length > 2 ? <code key={i} className="rounded bg-muted px-1.5 py-0.5 font-mono text-[0.85em] text-foreground">{p.slice(1, -1)}</code>
        : <Fragment key={i}>{p}</Fragment>,
      )}
    </>
  );
}

/** `--i` drives stagger delays in globals.css. */
export const stagger = (i: number) => ({ "--i": i }) as React.CSSProperties;
