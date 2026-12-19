import { z } from "zod";

const lines = z.string().transform((s) => s.split("\n").map((l) => l.trim()).filter(Boolean));
const checkbox = z.literal("on").optional().transform((v) => v === "on");

export const decideSchema = z.object({
  id: z.uuid(),
  decision: z.enum(["approve", "reject"]),
  note: z.string().trim().max(1000).optional().transform((s) => s || undefined),
});

/** Queued plan. The input object is built to match the hub's CardDeckInput / QuizInput (the hub validates again). */
export const planSchema = z.object({
  kind: z.enum(["card_deck", "quiz"]),
  course: z.string().trim().min(1, "Course is required").max(120),
  lesson: z.string().trim().min(1, "Lesson title is required").max(160),
  objectives: lines.pipe(z.array(z.string().max(200)).min(1, "Add at least one objective").max(8)),
  level: z.enum(["beginner", "intermediate", "advanced"]).catch("beginner"),
  count: z.coerce.number().int().min(3).max(16).catch(8),
  sourceNotes: z.string().trim().max(20_000).optional().transform((s) => s || undefined),
  targetLessonId: z.uuid().optional().or(z.literal("").transform(() => undefined)),
});

export const planInput = (p: z.output<typeof planSchema>) =>
  p.kind === "card_deck"
    ? { course: p.course, lesson: p.lesson, objectives: p.objectives, level: p.level, cardCount: p.count, ...(p.sourceNotes ? { sourceNotes: p.sourceNotes } : {}) }
    : { topic: p.lesson, objectives: p.objectives, count: Math.min(p.count, 15), difficulty: p.level === "beginner" ? "easy" : p.level === "advanced" ? "hard" : "medium", ...(p.sourceNotes ? { sourceNotes: p.sourceNotes } : {}) };

export const planStatusSchema = z.object({ id: z.uuid(), status: z.enum(["cancelled", "pending"]) });

export const settingsSchema = z.object({
  paused: checkbox,
  newsGate: z.enum(["off", "review", "auto"]),
  newsDailyCap: z.coerce.number().int().min(0).max(200),
  newsAutoMinScore: z.coerce.number().min(0.5).max(1),
  contentDailyCap: z.coerce.number().int().min(0).max(100),
  digestEnabled: checkbox,
});

export const sourceToggleSchema = z.object({ id: z.uuid(), enabled: z.enum(["true", "false"]).transform((v) => v === "true") });
