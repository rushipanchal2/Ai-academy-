"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowRight, CheckCircle2, CircleCheck, CircleX, RotateCcw, XCircle } from "lucide-react";
import type { Visual } from "@academy/shared/cards";
import { cn } from "@/lib/utils";
import { nucleus, softmax } from "@/lib/cards/sampling";
import { ICON, Inline, TONE, TONE_ORDER, stagger, tone } from "./primitives";

type V<T extends Visual["type"]> = Extract<Visual, { type: T }>;

function Caption({ text }: { text?: string }) {
  return text ? <p className="mt-3 text-center text-xs text-muted-foreground"><Inline text={text} /></p> : null;
}

const nf = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });

// ------------------------------------------------------------------ tokens
function Tokens({ v }: { v: V<"tokens"> }) {
  return (
    <figure>
      <div className="flex flex-wrap gap-1.5" role="list" aria-label={`${v.tokens.length} tokens`}>
        {v.tokens.map((tk, i) => {
          const t = TONE[TONE_ORDER[i % TONE_ORDER.length]];
          return (
            <span key={i} role="listitem" style={stagger(i)}
              className={cn("cv-pop inline-flex flex-col items-center rounded-lg px-2 py-1 ring-1 ring-inset", t.soft, t.ring)}>
              <span className={cn("whitespace-pre font-mono text-sm font-medium", t.text)}>{tk.t.replace(/ /g, "·")}</span>
              {tk.id !== undefined && <span className="font-mono text-[10px] tabular-nums text-muted-foreground">{tk.id}</span>}
            </span>
          );
        })}
      </div>
      <figcaption className="mt-3 flex items-center justify-center gap-2 text-xs text-muted-foreground">
        <span className="rounded-full bg-muted px-2 py-0.5 font-mono tabular-nums">{v.tokens.length} tokens</span>
        {v.caption && <Inline text={v.caption} />}
      </figcaption>
    </figure>
  );
}

// ------------------------------------------------------------------ bars
function Bars({ v }: { v: V<"bars"> }) {
  const max = Math.max(...v.items.map((i) => i.value)) || 1;
  return (
    <figure className="flex flex-col gap-2.5">
      {v.items.map((it, i) => (
        <div key={i} className="grid grid-cols-[minmax(5rem,9rem)_1fr_auto] items-center gap-3 text-sm">
          <span className="truncate text-muted-foreground" title={it.label}>{it.label}</span>
          <span className="h-3 overflow-hidden rounded-full bg-muted">
            <span style={{ ...stagger(i), width: `${Math.max(2, (it.value / max) * 100)}%` }}
              className={cn("cv-grow-x block h-full rounded-full", it.highlight ? "bg-gradient-to-r from-primary to-sky-500" : "bg-muted-foreground/35")} />
          </span>
          <span className={cn("text-right font-mono text-xs tabular-nums", it.highlight && "font-semibold text-foreground")}>
            {nf.format(it.value)}{v.unit ? ` ${v.unit}` : ""}{it.note && <span className="ml-1 text-muted-foreground">{it.note}</span>}
          </span>
        </div>
      ))}
      <Caption text={v.caption} />
    </figure>
  );
}

// ------------------------------------------------------------------ sampling (interactive)
function Sampling({ v }: { v: V<"sampling"> }) {
  const [t, setT] = useState(v.temperature);
  const [p, setP] = useState(v.topP ?? 1);
  const probs = useMemo(() => softmax(v.candidates.map((c) => c.logit), t), [v.candidates, t]);
  const keep = useMemo(() => nucleus(probs, p), [probs, p]);
  const keptMass = [...keep].reduce((s, i) => s + probs[i], 0);
  const presets = [0, 0.7, 1.5];
  return (
    <figure className="flex flex-col gap-4">
      <p className="rounded-lg bg-muted/60 px-3 py-2 font-mono text-sm">
        {v.context}<span className="cv-caret ml-0.5 inline-block w-2 bg-primary">&nbsp;</span>
      </p>
      <div className="flex flex-col gap-2" aria-live="polite">
        {v.candidates.map((c, i) => {
          const kept = keep.has(i);
          const pr = kept ? probs[i] / keptMass : 0;
          return (
            <div key={c.token} className={cn("grid grid-cols-[6rem_1fr_3.5rem] items-center gap-3 text-sm transition-opacity", !kept && "opacity-35")}>
              <span className="truncate font-mono">{c.token}</span>
              <span className="h-3 overflow-hidden rounded-full bg-muted">
                <span className="block h-full rounded-full bg-gradient-to-r from-violet-500 to-sky-500 transition-[width] duration-300 ease-out"
                  style={{ width: `${pr * 100}%` }} />
              </span>
              <span className="text-right font-mono text-xs tabular-nums">{(pr * 100).toFixed(pr < 0.1 ? 1 : 0)}%</span>
            </div>
          );
        })}
      </div>
      <div className="grid gap-3 rounded-xl border border-border p-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5 text-xs font-medium">
          <span className="flex justify-between">Temperature <span className="font-mono tabular-nums text-primary">{t.toFixed(2)}</span></span>
          <input type="range" min={0} max={2} step={0.05} value={t} onChange={(e) => setT(Number(e.target.value))}
            className="accent-[var(--primary)]" aria-valuetext={`temperature ${t.toFixed(2)}`} />
          <span className="flex gap-1">
            {presets.map((x) => (
              <button key={x} type="button" onClick={() => setT(x)}
                className={cn("rounded-md border border-border px-2 py-0.5 font-mono text-[11px] hover:bg-accent", t === x && "border-primary text-primary")}>{x}</button>
            ))}
          </span>
        </label>
        <label className="flex flex-col gap-1.5 text-xs font-medium">
          <span className="flex justify-between">Top-p <span className="font-mono tabular-nums text-primary">{p.toFixed(2)}</span></span>
          <input type="range" min={0.05} max={1} step={0.05} value={p} onChange={(e) => setP(Number(e.target.value))}
            className="accent-[var(--primary)]" aria-valuetext={`top p ${p.toFixed(2)}`} />
          <span className="text-[11px] font-normal text-muted-foreground">{keep.size} of {v.candidates.length} tokens can be sampled</span>
        </label>
      </div>
    </figure>
  );
}

// ------------------------------------------------------------------ flow
function Flow({ v }: { v: V<"flow"> }) {
  const loopFrom = v.loop && v.nodes.findIndex((n) => n.id === v.loop!.from);
  const loopTo = v.loop && v.nodes.findIndex((n) => n.id === v.loop!.to);
  return (
    <figure>
      <ol className="flex flex-col items-stretch gap-0 sm:flex-row sm:items-stretch">
        {v.nodes.map((n, i) => {
          const Icon = n.icon ? ICON[n.icon] : null;
          const t = TONE[TONE_ORDER[i % TONE_ORDER.length]];
          return (
            <li key={n.id} className="flex flex-col items-center sm:flex-1 sm:flex-row">
              <div style={stagger(i)} className={cn("cv-rise flex w-full items-center gap-3 rounded-xl border border-border bg-card px-3 py-2.5 text-left shadow-sm ring-1 ring-inset sm:h-full sm:flex-1 sm:flex-col sm:gap-1.5 sm:p-3 sm:text-center", t.ring)}>
                {Icon && <span className={cn("grid size-9 shrink-0 place-items-center rounded-lg", t.soft, t.text)}><Icon className="size-4.5" aria-hidden /></span>}
                <span className="flex min-w-0 flex-col gap-0.5 sm:items-center">
                  <span className="text-sm font-semibold leading-tight">{n.label}</span>
                  {n.detail && <span className="text-xs leading-snug text-muted-foreground">{n.detail}</span>}
                </span>
              </div>
              {i < v.nodes.length - 1 && (
                <span aria-hidden className="relative grid h-6 w-full place-items-center sm:h-auto sm:w-7 sm:shrink-0">
                  <span className="cv-dash-y absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 sm:hidden" />
                  <span className="cv-dash-x absolute inset-x-0 top-1/2 hidden h-0.5 -translate-y-1/2 sm:block" />
                  <ArrowDown className="relative size-3.5 rounded-full bg-background text-primary sm:hidden" />
                  <ArrowRight className="relative hidden size-3.5 rounded-full bg-background text-primary sm:block" />
                </span>
              )}
            </li>
          );
        })}
      </ol>
      {v.loop && loopFrom !== undefined && loopTo !== undefined && (
        <div className="mt-3 flex items-center justify-center gap-2 rounded-lg border border-dashed border-primary/40 bg-primary/5 px-3 py-1.5 text-xs text-primary">
          <RotateCcw className="cv-spin-slow size-3.5" aria-hidden />
          <span><strong>{v.nodes[loopFrom].label}</strong> loops back to <strong>{v.nodes[loopTo].label}</strong>{v.loop.label && <> · {v.loop.label}</>}</span>
        </div>
      )}
      <Caption text={v.caption} />
    </figure>
  );
}

// ------------------------------------------------------------------ compare
function Compare({ v }: { v: V<"compare"> }) {
  const side = (s: V<"compare">["left"], k: number) => {
    const good = s.tone === "good";
    const bad = s.tone === "bad";
    const Icon = good ? CircleCheck : bad ? CircleX : null;
    return (
      <div style={stagger(k * 2)} className={cn("cv-rise flex flex-col gap-2 rounded-xl border p-4",
        good ? "border-success/40 bg-success/5" : bad ? "border-destructive/40 bg-destructive/5" : "border-border bg-muted/30")}>
        <p className={cn("flex items-center gap-1.5 text-sm font-semibold", good && "text-success", bad && "text-destructive")}>
          {Icon && <Icon className="size-4" aria-hidden />}{s.title}
        </p>
        <ul className="flex flex-col gap-1.5 text-sm">
          {s.items.map((it, i) => (
            <li key={i} style={stagger(k * 2 + i + 1)} className="cv-rise flex gap-2 leading-snug">
              <span className={cn("mt-1.5 size-1.5 shrink-0 rounded-full", good ? "bg-success" : bad ? "bg-destructive" : "bg-muted-foreground")} />
              <span className="min-w-0 break-words"><Inline text={it} /></span>
            </li>
          ))}
        </ul>
      </div>
    );
  };
  return <figure className="grid gap-3 sm:grid-cols-2">{side(v.left, 0)}{side(v.right, 1)}</figure>;
}

// ------------------------------------------------------------------ stats (count-up)
function CountUp({ value, active }: { value: number; active: boolean }) {
  const [n, setN] = useState(active ? 0 : value);
  const done = useRef(false);
  useEffect(() => {
    if (!active || done.current) return;
    const duration = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 900;
    const t0 = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const k = duration ? Math.min(1, (now - t0) / duration) : 1;
      setN(value * (1 - Math.pow(1 - k, 3)));
      if (k < 1) raf = requestAnimationFrame(tick);
      else done.current = true;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [active, value]);
  const decimals = Number.isInteger(value) ? 0 : (String(value).split(".")[1]?.length ?? 1);
  return <>{new Intl.NumberFormat("en-IN", { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(n)}</>;
}

function Stats({ v, active }: { v: V<"stats">; active: boolean }) {
  return (
    <figure className={cn("grid gap-3", v.items.length === 1 ? "grid-cols-1" : v.items.length === 3 ? "grid-cols-1 sm:grid-cols-3" : "grid-cols-2")}>
      {v.items.map((s, i) => {
        const t = TONE[TONE_ORDER[i % TONE_ORDER.length]];
        return (
          <div key={i} style={stagger(i)} className={cn("cv-rise relative overflow-hidden rounded-xl border border-border p-4")}>
            <span aria-hidden className={cn("absolute inset-x-0 top-0 h-1", t.fill)} />
            <p className={cn("font-mono text-3xl font-bold tabular-nums tracking-tight sm:text-4xl", t.text)}>
              {s.prefix}<CountUp value={s.value} active={active} />{s.suffix}
            </p>
            <p className="mt-1 text-xs leading-snug text-muted-foreground"><Inline text={s.label} /></p>
          </div>
        );
      })}
    </figure>
  );
}

// ------------------------------------------------------------------ stack (budget bar)
function Stack({ v }: { v: V<"stack"> }) {
  const used = v.segments.reduce((s, x) => s + x.value, 0);
  const free = v.total - used;
  return (
    <figure>
      <div className="flex h-10 w-full overflow-hidden rounded-xl border border-border bg-muted" role="img"
        aria-label={`${v.segments.map((s) => `${s.label} ${s.value}`).join(", ")}; ${free} free of ${v.total}`}>
        {v.segments.map((s, i) => (
          <span key={i} style={{ ...stagger(i), width: `${(s.value / v.total) * 100}%` }}
            className={cn("cv-grow-x h-full border-r border-background/60", tone(s.tone, TONE_ORDER[i % TONE_ORDER.length]).fill)} />
        ))}
        {free > 0 && <span className="cv-hatch h-full flex-1" />}
      </div>
      <ul className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs sm:grid-cols-3">
        {v.segments.map((s, i) => (
          <li key={i} className="flex items-center gap-2">
            <span className={cn("size-2.5 shrink-0 rounded-sm", tone(s.tone, TONE_ORDER[i % TONE_ORDER.length]).fill)} />
            <span className="min-w-0 flex-1 truncate">{s.label}</span>
            <span className="font-mono tabular-nums text-muted-foreground">{nf.format(s.value)}</span>
          </li>
        ))}
        {free > 0 && (
          <li className="flex items-center gap-2">
            <span className="cv-hatch size-2.5 shrink-0 rounded-sm border border-border" />
            <span className="flex-1">Free</span><span className="font-mono tabular-nums text-muted-foreground">{nf.format(free)}</span>
          </li>
        )}
      </ul>
      <p className="mt-2 text-right font-mono text-[11px] text-muted-foreground">{nf.format(used)} / {nf.format(v.total)}{v.unit ? ` ${v.unit}` : ""} used</p>
      <Caption text={v.caption} />
    </figure>
  );
}

// ------------------------------------------------------------------ code
const KW = /\b(def|return|import|from|for|in|if|else|elif|class|try|except|raise|with|as|const|let|function|await|async|export|type|interface|new|select|where|order|by|limit|and|or|not|None|True|False|null|true|false)\b/;
function highlightLine(line: string, lang: string) {
  if (lang === "text") return [line];
  const re = /("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|#.*$|\/\/.*$|--.*$|\b\d+(?:\.\d+)?\b|\b[A-Za-z_]\w*\b)/g;
  const out: React.ReactNode[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) {
    const s = m[0];
    if (m.index > last) out.push(line.slice(last, m.index));
    const isComment = (lang === "python" || lang === "bash") ? s.startsWith("#") : lang === "sql" ? s.startsWith("--") : s.startsWith("//");
    const cls = isComment ? "hljs-comment" : /^["']/.test(s) ? "hljs-string" : /^\d/.test(s) ? "hljs-number" : KW.test(s) && s.match(KW)![0] === s ? "hljs-keyword" : null;
    out.push(cls ? <span key={m.index} className={cls}>{s}</span> : s);
    last = m.index + s.length;
  }
  if (last < line.length) out.push(line.slice(last));
  return out;
}

function Code({ v }: { v: V<"code"> }) {
  const hl = new Set(v.highlight ?? []);
  const lines = v.code.replace(/\n$/, "").split("\n");
  return (
    <figure>
      <div className="overflow-hidden rounded-xl border border-border bg-[oklch(0.2_0.02_270)] text-[oklch(0.93_0.01_270)] shadow-inner">
        <div className="flex items-center gap-1.5 border-b border-white/10 px-3 py-2">
          <span className="size-2.5 rounded-full bg-rose-400/80" /><span className="size-2.5 rounded-full bg-amber-400/80" /><span className="size-2.5 rounded-full bg-emerald-400/80" />
          <span className="ml-auto font-mono text-[10px] uppercase tracking-wider text-white/50">{v.lang}</span>
        </div>
        <pre className="overflow-x-auto py-2 font-mono text-[12.5px] leading-6"><code>
          {lines.map((ln, i) => (
            <div key={i} style={hl.has(i + 1) ? stagger(i) : undefined}
              className={cn("grid grid-cols-[2.5rem_1fr] pr-4", hl.has(i + 1) && "cv-hl bg-sky-400/12 shadow-[inset_3px_0_0] shadow-sky-400")}>
              <span className="select-none pr-3 text-right text-white/30">{i + 1}</span>
              <span className="whitespace-pre">{highlightLine(ln, v.lang)}{ln === "" && " "}</span>
            </div>
          ))}
        </code></pre>
      </div>
      <Caption text={v.caption} />
    </figure>
  );
}

// ------------------------------------------------------------------ steps
function Steps({ v }: { v: V<"steps"> }) {
  return (
    <ol className="relative flex flex-col gap-3">
      <span aria-hidden className="cv-grow-y absolute bottom-4 left-[15px] top-4 w-0.5 bg-gradient-to-b from-primary via-sky-500 to-emerald-500" />
      {v.items.map((s, i) => {
        const Icon = s.icon ? ICON[s.icon] : null;
        return (
          <li key={i} style={stagger(i)} className="cv-rise relative flex gap-3">
            <span className="z-10 grid size-8 shrink-0 place-items-center rounded-full border-2 border-primary bg-background font-mono text-xs font-bold text-primary">
              {Icon ? <Icon className="size-3.5" aria-hidden /> : i + 1}
            </span>
            <div className="min-w-0 pt-1">
              <p className="text-sm font-semibold leading-tight"><Inline text={s.title} /></p>
              {s.detail && <p className="mt-0.5 text-sm leading-snug text-muted-foreground"><Inline text={s.detail} /></p>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

// ------------------------------------------------------------------ check (ungraded)
function Check({ v }: { v: V<"check"> }) {
  const [pick, setPick] = useState<string | null>(null);
  const right = pick === v.answer;
  return (
    <fieldset className="flex flex-col gap-2 rounded-xl border border-primary/30 bg-primary/5 p-4">
      <legend className="sr-only">Quick check</legend>
      <p className="text-sm font-medium"><Inline text={v.question} /></p>
      <div className="flex flex-col gap-1.5">
        {v.options.map((o) => {
          const chosen = pick === o.id;
          const isAns = o.id === v.answer;
          return (
            <button key={o.id} type="button" onClick={() => setPick(o.id)} aria-pressed={chosen}
              className={cn("flex items-start gap-2 rounded-lg border bg-background px-3 py-2 text-left text-sm transition-colors hover:border-primary/60",
                pick && isAns && "border-success bg-success/10", chosen && !isAns && "border-destructive bg-destructive/10", !pick && "border-border", pick && !chosen && !isAns && "border-border opacity-70")}>
              <span className="mt-0.5 font-mono text-xs uppercase text-muted-foreground">{o.id}</span>
              <span className="flex-1"><Inline text={o.text} /></span>
              {pick && isAns && <CheckCircle2 className="size-4 shrink-0 text-success" aria-label="Correct answer" />}
              {chosen && !isAns && <XCircle className="size-4 shrink-0 text-destructive" aria-label="Your answer" />}
            </button>
          );
        })}
      </div>
      <div aria-live="polite">
        {pick && (
          <p className={cn("animate-fade-up rounded-lg px-3 py-2 text-sm", right ? "bg-success/10" : "bg-muted")}>
            <strong className={right ? "text-success" : "text-destructive"}>{right ? "Correct. " : "Not quite. "}</strong><Inline text={v.explain} />
          </p>
        )}
      </div>
    </fieldset>
  );
}

export function VisualBlock({ v, active }: { v: Visual; active: boolean }) {
  switch (v.type) {
    case "tokens": return <Tokens v={v} />;
    case "bars": return <Bars v={v} />;
    case "sampling": return <Sampling v={v} />;
    case "flow": return <Flow v={v} />;
    case "compare": return <Compare v={v} />;
    case "stats": return <Stats v={v} active={active} />;
    case "stack": return <Stack v={v} />;
    case "code": return <Code v={v} />;
    case "steps": return <Steps v={v} />;
    case "check": return <Check v={v} />;
  }
}
