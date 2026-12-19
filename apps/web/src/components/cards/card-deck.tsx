"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Lightbulb, Sparkles } from "lucide-react";
import type { Card, CardDeck as Deck } from "@academy/shared/cards";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Inline, tone } from "./primitives";
import { VisualBlock } from "./visuals";

function CardFace({ card, index, total, active }: { card: Card; index: number; total: number; active: boolean }) {
  const t = tone(card.tone);
  const paragraphs = card.body?.split(/\n{2,}/) ?? [];
  return (
    <div className="relative flex flex-col gap-4 overflow-hidden rounded-3xl border border-border bg-card p-5 shadow-[0_1px_0_0_var(--border),0_20px_50px_-30px_color-mix(in_oklch,var(--foreground)_35%,transparent)] sm:p-8">
      <span aria-hidden className={cn("pointer-events-none absolute -right-24 -top-24 size-72 rounded-full bg-gradient-to-br to-transparent blur-2xl", t.glow)} />
      <span aria-hidden className="cover-dots pointer-events-none absolute inset-0 opacity-60" />
      <header className="relative flex items-center gap-2">
        {card.eyebrow && <span className={cn("rounded-full px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider", t.soft, t.text)}>{card.eyebrow}</span>}
        <span className="ml-auto font-mono text-[11px] tabular-nums text-muted-foreground">{String(index + 1).padStart(2, "0")} / {String(total).padStart(2, "0")}</span>
      </header>
      <h2 className="cv-rise relative text-xl font-semibold leading-tight tracking-tight text-balance sm:text-2xl"><Inline text={card.title} /></h2>
      {paragraphs.length > 0 && (
        <div className="relative flex flex-col gap-2 text-[15px] leading-relaxed text-muted-foreground">
          {paragraphs.map((p, i) => <p key={i}><Inline text={p} /></p>)}
        </div>
      )}
      {card.visual && <div className="relative">{<VisualBlock v={card.visual} active={active} />}</div>}
      {card.bullets && (
        <ul className="relative flex flex-col gap-1.5 text-[15px]">
          {card.bullets.map((b, i) => (
            <li key={i} className="flex gap-2.5 leading-snug">
              <span className={cn("mt-2 size-1.5 shrink-0 rounded-full", t.fill)} />
              <span><Inline text={b} /></span>
            </li>
          ))}
        </ul>
      )}
      {card.takeaway && (
        <p className={cn("relative flex gap-2.5 rounded-xl px-4 py-3 text-sm font-medium ring-1 ring-inset", t.soft, t.ring)}>
          <Lightbulb className={cn("mt-0.5 size-4 shrink-0", t.text)} aria-hidden />
          <span><Inline text={card.takeaway} /></span>
        </p>
      )}
    </div>
  );
}

function RecapFace({ deck, total }: { deck: Deck; total: number }) {
  const items = deck.cards.filter((c) => c.takeaway);
  return (
    <div className="relative flex flex-col gap-4 overflow-hidden rounded-3xl border border-primary/40 bg-gradient-to-br from-primary/10 via-card to-sky-500/10 p-5 sm:p-8">
      <header className="flex items-center gap-2">
        <span className="rounded-full bg-primary/15 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-primary">Recap</span>
        <span className="ml-auto font-mono text-[11px] tabular-nums text-muted-foreground">{total} / {total}</span>
      </header>
      <h2 className="flex items-center gap-2 text-xl font-semibold tracking-tight sm:text-2xl"><Sparkles className="size-5 text-primary" aria-hidden />What to remember</h2>
      <ol className="flex flex-col gap-2">
        {items.map((c, i) => (
          <li key={c.id} style={{ "--i": i } as React.CSSProperties} className="cv-rise flex gap-3 rounded-xl border border-border bg-background/70 px-3 py-2.5 text-sm">
            <span className="font-mono text-xs font-bold text-primary">{String(i + 1).padStart(2, "0")}</span>
            <span><Inline text={c.takeaway!} /></span>
          </li>
        ))}
      </ol>
      <p className="text-sm text-muted-foreground">Done with this deck. Mark it complete below to save your progress.</p>
    </div>
  );
}

/** Swipeable (scroll-snap) card deck with keyboard, dots and resume-on-reload. */
export function CardDeck({ deck, storageKey }: { deck: Deck; storageKey: string }) {
  const total = deck.cards.length + 1; // + recap
  const scroller = useRef<HTMLDivElement>(null);
  const [idx, setIdx] = useState(0);
  const [seen, setSeen] = useState<Set<number>>(() => new Set([0]));

  const go = useCallback((i: number, smooth = true) => {
    const el = scroller.current;
    if (!el) return;
    const n = Math.max(0, Math.min(total - 1, i));
    const child = el.querySelector<HTMLElement>(`[data-index="${n}"]`);
    if (!child) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({ left: child.offsetLeft - (el.clientWidth - child.clientWidth) / 2, behavior: smooth && !reduce ? "smooth" : "auto" });
  }, [total]);

  // Track the visible card.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (e.isIntersecting) {
          const i = Number((e.target as HTMLElement).dataset.index);
          setIdx(i);
          setSeen((s) => (s.has(i) ? s : new Set(s).add(i)));
        }
      }
    }, { root: el, threshold: 0.6 });
    el.querySelectorAll("[data-index]").forEach((n) => io.observe(n));
    return () => io.disconnect();
  }, [total]);

  // The viewport takes the active card's natural height (no dead space under short cards).
  const [height, setHeight] = useState<number | undefined>(undefined);
  useEffect(() => {
    const child = scroller.current?.querySelector<HTMLElement>(`[data-index="${idx}"]`);
    if (!child) return;
    const ro = new ResizeObserver(() => setHeight(child.offsetHeight));
    ro.observe(child);
    return () => ro.disconnect();
  }, [idx]);

  // Resume where the learner left off (per tab).
  useEffect(() => {
    const saved = Number(sessionStorage.getItem(storageKey));
    if (saved > 0 && saved < total) go(saved, false);
  }, [go, storageKey, total]);
  useEffect(() => { sessionStorage.setItem(storageKey, String(idx)); }, [idx, storageKey]);

  // ← / → move between cards; at either end the event falls through to lesson navigation.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.metaKey || e.ctrlKey || e.altKey || t.closest("input, textarea, select, [contenteditable], iframe")) return;
      if (e.key === "ArrowRight" && idx < total - 1) { e.preventDefault(); go(idx + 1); }
      else if (e.key === "ArrowLeft" && idx > 0) { e.preventDefault(); go(idx - 1); }
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, [go, idx, total]);

  return (
    <section aria-roledescription="carousel" aria-label="Lesson cards" className="flex flex-col gap-3">
      <div className="flex items-center gap-1" role="tablist" aria-label="Choose card">
        {Array.from({ length: total }, (_, i) => (
          <button key={i} type="button" role="tab" aria-selected={i === idx} aria-label={`Card ${i + 1}${i === total - 1 ? " (recap)" : ""}`}
            onClick={() => go(i)} className="group flex h-6 flex-1 items-center">
            <span className={cn("h-1.5 w-full rounded-full transition-colors duration-300",
              i === idx ? "bg-primary" : seen.has(i) ? "bg-primary/40 group-hover:bg-primary/60" : "bg-muted group-hover:bg-muted-foreground/30")} />
          </button>
        ))}
      </div>

      <div ref={scroller} tabIndex={0} aria-live="polite"
        style={{ height }}
        className="cv-deck relative -mx-4 flex items-start snap-x snap-mandatory overflow-x-auto overflow-y-hidden overscroll-x-contain px-4 transition-[height] duration-300 ease-out focus-visible:outline-none sm:mx-0 sm:px-0">
        {deck.cards.map((c, i) => (
          <div key={c.id} data-index={i} data-seen={seen.has(i) || undefined} inert={i !== idx}
            role="group" aria-roledescription="card" aria-label={`${i + 1} of ${total}`}
            className="w-full shrink-0 snap-center snap-always px-1 py-2 sm:px-0.5">
            <CardFace card={c} index={i} total={total} active={seen.has(i)} />
          </div>
        ))}
        <div data-index={total - 1} data-seen={seen.has(total - 1) || undefined} inert={idx !== total - 1}
          role="group" aria-roledescription="card" aria-label={`${total} of ${total}`} className="w-full shrink-0 snap-center snap-always px-1 py-2 sm:px-0.5">
          <RecapFace deck={deck} total={total} />
        </div>
      </div>

      <div className="flex items-center justify-between gap-2">
        <Button variant="outline" size="sm" onClick={() => go(idx - 1)} disabled={idx === 0} aria-label="Previous card"><ChevronLeft /> Prev</Button>
        <p className="text-xs text-muted-foreground"><span className="hidden sm:inline">Use ← → or swipe · </span>{idx + 1} of {total}</p>
        <Button size="sm" onClick={() => go(idx + 1)} disabled={idx === total - 1} aria-label="Next card">Next <ChevronRight /></Button>
      </div>
    </section>
  );
}
