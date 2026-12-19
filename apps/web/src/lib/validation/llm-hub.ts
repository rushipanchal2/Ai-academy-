import { z } from "zod";

const alias = z.string().regex(/^[a-z0-9-]{2,64}$/, "Pick an alias");
const num = (min: number, max: number, d: number) => z.coerce.number().min(min).max(max).catch(d);

export const playgroundSchema = z.object({
  alias,
  system: z.string().trim().max(4000).optional().transform((s) => s || undefined),
  prompt: z.string().trim().min(1, "Write a prompt").max(20_000),
  temperature: num(0, 2, 0.4),
  maxTokens: z.coerce.number().int().min(16).max(8000).catch(512),
  sensitive: z.literal("on").optional().transform((v) => v === "on"),
});

const lines = z.string().transform((s) => s.split("\n").map((l) => l.trim()).filter(Boolean));

export const contentSchema = z.object({
  kind: z.enum(["card_deck", "quiz"]),
  alias: alias.optional().or(z.literal("").transform(() => undefined)),
  course: z.string().trim().min(1).max(120),
  lesson: z.string().trim().min(1, "Lesson title is required").max(160),
  objectives: lines.pipe(z.array(z.string().max(200)).min(1, "Add at least one objective").max(8)),
  level: z.enum(["beginner", "intermediate", "advanced"]).catch("beginner"),
  count: z.coerce.number().int().min(3).max(16).catch(8),
  sourceNotes: z.string().trim().max(20_000).optional().transform((s) => s || undefined),
  fresh: z.literal("on").optional().transform((v) => v === "on"),
});
