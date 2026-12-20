import { z } from "zod";
import { REVEAL_POLICIES, questionDef } from "./exams.js";

/**
 * Card-deck lesson contract (lesson kind `cards`, stored in lesson_content.cards).
 *
 * Producers (humans, the LLM hub) emit DATA only: no HTML/SVG/markup, no URLs to fetch.
 * The web app owns rendering: each `visual.type` maps to a fixed React/SVG component.
 * Every deck is validated with `CardDeck.safeParse` before it is written (seed tests, hub
 * publish gate) and again when rendered, so an invalid deck is never shown half-broken.
 *
 * Text fields are plain text with a tiny inline subset: **bold** and `code`.
 */

const id = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "kebab-case id").max(48);
const text = (max: number) => z.string().trim().min(1).max(max);

/** Allowlisted icon names (mapped to lucide icons by the renderer). */
export const CARD_ICONS = [
  "brain", "text", "hash", "database", "search", "file", "files", "scissors", "layers", "filter",
  "sparkles", "shield", "check", "x", "alert", "code", "braces", "user", "bot", "server",
  "zap", "clock", "coins", "gauge", "target", "book", "link", "refresh", "flask", "message",
] as const;
export const CardIcon = z.enum(CARD_ICONS);

export const CARD_TONES = ["indigo", "violet", "emerald", "amber", "rose", "sky"] as const;
export const CardTone = z.enum(CARD_TONES);

// ------------------------------------------------------------------ visuals

/** A sentence split into tokens: coloured chips, staggered in. */
export const TokensVisual = z.object({
  type: z.literal("tokens"),
  tokens: z.array(z.object({ t: z.string().min(1).max(24), id: z.number().int().nonnegative().optional() })).min(1).max(40),
  caption: text(160).optional(),
});

/** Horizontal bars that grow in. Good for costs, sizes, latencies. */
export const BarsVisual = z.object({
  type: z.literal("bars"),
  unit: z.string().max(16).optional(),
  items: z.array(z.object({ label: text(40), value: z.number().nonnegative(), note: text(40).optional(), highlight: z.boolean().optional() })).min(2).max(8),
  caption: text(160).optional(),
});

/** Next-token distribution from logits, with an interactive temperature slider. */
export const SamplingVisual = z.object({
  type: z.literal("sampling"),
  context: text(120),
  candidates: z.array(z.object({ token: z.string().min(1).max(20), logit: z.number().min(-20).max(20) })).min(3).max(8),
  temperature: z.number().min(0).max(2).default(1),
  topP: z.number().gt(0).max(1).optional(),
});

/** Left-to-right pipeline (or top-to-bottom on mobile) with animated connectors. */
export const FlowVisual = z.object({
  type: z.literal("flow"),
  nodes: z.array(z.object({ id, label: text(32), detail: text(80).optional(), icon: CardIcon.optional() })).min(2).max(6),
  loop: z.object({ from: id, to: id, label: text(60).optional() }).optional(),
  caption: text(160).optional(),
}).refine((v) => !v.loop || (v.nodes.some((n) => n.id === v.loop!.from) && v.nodes.some((n) => n.id === v.loop!.to)),
  { message: "loop must reference node ids", path: ["loop"] });

const compareSide = z.object({
  title: text(40),
  tone: z.enum(["good", "bad", "neutral"]).default("neutral"),
  items: z.array(text(120)).min(1).max(6),
});
/** Two columns, e.g. bad vs good prompt. */
export const CompareVisual = z.object({ type: z.literal("compare"), left: compareSide, right: compareSide });

/** 1-4 big numbers that count up. */
export const StatsVisual = z.object({
  type: z.literal("stats"),
  items: z.array(z.object({ value: z.number(), prefix: z.string().max(4).optional(), suffix: z.string().max(8).optional(), label: text(48) })).min(1).max(4),
});

/** One stacked bar that must fit a budget, e.g. a context window. */
export const StackVisual = z.object({
  type: z.literal("stack"),
  total: z.number().positive(),
  unit: z.string().max(16).optional(),
  segments: z.array(z.object({ label: text(32), value: z.number().positive(), tone: CardTone.optional() })).min(1).max(7),
  caption: text(160).optional(),
}).refine((v) => v.segments.reduce((s, x) => s + x.value, 0) <= v.total, { message: "segments exceed total", path: ["segments"] });

/** Code with optional highlighted lines (1-based). */
export const CodeVisual = z.object({
  type: z.literal("code"),
  lang: z.enum(["python", "ts", "json", "text", "bash", "sql"]),
  code: z.string().min(1).max(1200).refine((s) => s.split("\n").length <= 24, "max 24 lines"),
  highlight: z.array(z.number().int().positive()).max(12).optional(),
  caption: text(160).optional(),
});

/** Numbered steps revealed one after another. */
export const StepsVisual = z.object({
  type: z.literal("steps"),
  items: z.array(z.object({ title: text(48), detail: text(140).optional(), icon: CardIcon.optional() })).min(2).max(6),
});

/** Ungraded inline knowledge check (graded checkpoints stay in quiz lessons). */
export const CheckVisual = z.object({
  type: z.literal("check"),
  question: text(200),
  options: z.array(z.object({ id: z.string().regex(/^[a-h]$/), text: text(120) })).min(2).max(5),
  answer: z.string().regex(/^[a-h]$/),
  explain: text(300),
}).refine((v) => v.options.some((o) => o.id === v.answer), { message: "answer must be an option id", path: ["answer"] })
  .refine((v) => new Set(v.options.map((o) => o.id)).size === v.options.length, { message: "duplicate option ids", path: ["options"] });

export const Visual = z.discriminatedUnion("type", [
  TokensVisual, BarsVisual, SamplingVisual, FlowVisual, CompareVisual, StatsVisual, StackVisual, CodeVisual, StepsVisual, CheckVisual,
]);
export type Visual = z.infer<typeof Visual>;
export type VisualType = Visual["type"];

// ------------------------------------------------------------------ cards

export const Card = z.object({
  id,
  eyebrow: text(40).optional(),
  title: text(90),
  /** Main copy, <= ~90 words. Blank line = new paragraph. */
  body: text(600).optional(),
  bullets: z.array(text(140)).min(1).max(5).optional(),
  visual: Visual.optional(),
  /** One-line "remember this". */
  takeaway: text(160).optional(),
  tone: CardTone.optional(),
}).refine((c) => c.body || c.bullets || c.visual, { message: "card needs body, bullets or visual" });
export type Card = z.infer<typeof Card>;

export const CARD_DECK_VERSION = 1 as const;

export const CardDeck = z.object({
  version: z.literal(CARD_DECK_VERSION),
  cards: z.array(Card).min(2).max(24),
}).refine((d) => new Set(d.cards.map((c) => c.id)).size === d.cards.length, { message: "duplicate card ids", path: ["cards"] });
export type CardDeck = z.infer<typeof CardDeck>;
export type CardDeckInput = z.input<typeof CardDeck>;

/** Parse untrusted deck JSON; returns null instead of throwing (renderer path). */
export function parseCardDeck(input: unknown): CardDeck | null {
  const r = CardDeck.safeParse(input);
  return r.success ? r.data : null;
}

/** JSON Schema for producers that are not TypeScript (LLM structured output, Python agents). */
export function cardDeckJsonSchema() {
  return z.toJSONSchema(CardDeck, { io: "input", unrepresentable: "any" });
}

// ------------------------------------------------------------------ graded quizzes + course manifest
// Quizzes keep using public.quiz_questions (server-graded by submit_quiz). This is the authoring shape.

export const QuizQuestionSpec = z.object({
  key: id,
  prompt: text(2000),
  multi: z.boolean().default(false),
  options: z.array(z.object({ id: z.string().regex(/^[a-h]$/), text: text(300) })).min(2).max(8),
  correct: z.array(z.string().regex(/^[a-h]$/)).min(1),
  explanation: text(2000),
}).refine((q) => q.correct.every((c) => q.options.some((o) => o.id === c)), { message: "correct ids must be option ids", path: ["correct"] })
  .refine((q) => q.multi || q.correct.length === 1, { message: "single-answer question needs exactly one correct id", path: ["correct"] })
  .refine((q) => new Set(q.options.map((o) => o.id)).size === q.options.length, { message: "duplicate option ids", path: ["options"] });
export type QuizQuestionSpec = z.infer<typeof QuizQuestionSpec>;

export const QuizSpec = z.object({ version: z.literal(1), questions: z.array(QuizQuestionSpec).min(3).max(20) })
  .refine((q) => new Set(q.questions.map((x) => x.key)).size === q.questions.length, { message: "duplicate question keys" });
export type QuizSpec = z.infer<typeof QuizSpec>;

const LessonSpec = z.object({
  slug: id,
  title: text(160),
  kind: z.enum(["cards", "quiz"]),
  minutes: z.number().int().min(1).max(120),
  preview: z.boolean().default(false),
  passPct: z.number().int().min(1).max(100).default(70),
});

// ------------------------------------------------------------------ exams + launch coupons (authoring shapes)
// Exams compile to exams.exams/exams.questions (Phase 4 engine; certificate eligibility needs every published exam
// passed). Questions are keyed so ids stay stable across edits; never delete a question learners have answered:
// the seed refuses (FK from exams.answers) rather than silently dropping graded work.

export const ExamQuestionSpec = z.intersection(z.object({ key: id }), questionDef);
export type ExamQuestionSpec = z.infer<typeof ExamQuestionSpec>;

/** content/courses/<slug>/exams/<exam-slug>.json */
export const ExamQuestionsSpec = z.object({ version: z.literal(1), questions: z.array(ExamQuestionSpec).min(1).max(60) })
  .refine((q) => new Set(q.questions.map((x) => x.key)).size === q.questions.length, { message: "duplicate question keys" });
export type ExamQuestionsSpec = z.infer<typeof ExamQuestionsSpec>;

const ExamEntry = z.object({
  slug: id,
  title: text(160),
  description: z.string().trim().max(20000).optional(),
  /** null/absent = untimed take-home (projects); minutes otherwise. */
  durationMinutes: z.number().int().min(1).max(600).nullable().default(null),
  passPct: z.number().int().min(0).max(100).default(60),
  maxAttempts: z.number().int().min(1).max(50).nullable().default(null),
  shuffleQuestions: z.boolean().default(true),
  shuffleOptions: z.boolean().default(true),
  reveal: z.enum(REVEAL_POLICIES).exclude(["after_close"]).default("after_submit"),
});

/** Seeded once (insert-if-absent by code): admins own it afterwards in Admin → Billing. */
const CouponEntry = z.object({
  code: z.string().regex(/^[A-Z0-9][A-Z0-9_-]{2,31}$/),
  description: text(200),
  percentOff: z.number().int().min(1).max(100).optional(),
  amountOffPaise: z.number().int().positive().optional(),
  maxRedemptions: z.number().int().positive().nullable().default(null),
  perUserLimit: z.number().int().positive().default(1),
  endsAt: z.iso.datetime({ offset: true }).nullable().default(null),
}).refine((c) => (c.percentOff === undefined) !== (c.amountOffPaise === undefined), { message: "set exactly one of percentOff, amountOffPaise" });

/** content/courses/<slug>/course.json; lesson payloads live in lessons/<lesson-slug>.json. */
export const CourseManifest = z.object({
  slug: id,
  title: text(120),
  subtitle: text(200),
  description: text(8000),
  level: z.enum(["beginner", "intermediate", "advanced"]),
  accent: CardTone,
  tags: z.array(text(40)).max(8),
  outcomes: z.array(text(200)).max(8),
  instructor: text(120),
  pricePaise: z.number().int().min(0),
  modules: z.array(z.object({ title: text(160), summary: text(1000), lessons: z.array(LessonSpec).min(1).max(20) })).min(1).max(20),
  exams: z.array(ExamEntry).max(20).default([]),
  coupons: z.array(CouponEntry).max(5).default([]),
}).refine((c) => { const s = c.modules.flatMap((m) => m.lessons.map((l) => l.slug)); return new Set(s).size === s.length; },
  { message: "duplicate lesson slugs" })
  .refine((c) => new Set(c.exams.map((e) => e.slug)).size === c.exams.length, { message: "duplicate exam slugs" })
  .refine((c) => c.coupons.every((k) => k.amountOffPaise === undefined || k.amountOffPaise < c.pricePaise),
    { message: "a flat coupon must leave a positive price (use percentOff: 100 for free access)" });
export type CourseManifest = z.infer<typeof CourseManifest>;
