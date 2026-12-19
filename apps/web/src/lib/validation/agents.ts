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

// ---------------------------------------------------------------- marketing
const CHANNELS = ["linkedin", "x", "instagram", "blog", "email"] as const;
const list = z.string().transform((s) => s.split(/[\n,]/).map((l) => l.trim()).filter(Boolean));
const channelsField = z.preprocess((v) => (typeof v === "string" ? v.split(",").filter(Boolean) : v), z.array(z.enum(CHANNELS)).min(1, "Pick at least one channel"));

export const brandSchema = z.object({
  name: z.string().trim().min(1).max(80),
  tagline: z.string().trim().max(160),
  audience: z.string().trim().min(1).max(400),
  voice: list.pipe(z.array(z.string().max(120)).max(10)),
  avoid: list.pipe(z.array(z.string().max(60)).max(60)),
  hashtags: list.pipe(z.array(z.string().regex(/^#[A-Za-z0-9_]{2,40}$/, "Hashtags look like #AIEngineering")).max(10)),
  cta_url: z.url().refine((u) => u.startsWith("https://"), "Use an https URL").or(z.literal("")),
  emoji: z.enum(["none", "sparing"]),
  marketingDailyCap: z.coerce.number().int().min(0).max(100),
  autoBriefs: z.literal("on").optional().transform((v) => v === "on"),
});

export const campaignSchema = z.object({
  name: z.string().trim().min(1, "Name it").max(120),
  goal: z.string().trim().min(1, "What should it achieve?").max(1000),
  keyMessage: z.string().trim().max(1000).optional().transform((s) => s || undefined),
  channels: channelsField,
  startsOn: z.iso.date(),
  endsOn: z.iso.date(),
  postsPerWeek: z.coerce.number().int().min(1).max(14).catch(3),
}).refine((c) => c.endsOn >= c.startsOn, { message: "End date is before the start", path: ["endsOn"] });

export const campaignStatusSchema = z.object({ id: z.uuid(), status: z.enum(["active", "paused", "done"]) });

export const briefSchema = z.object({
  kind: z.enum(["social_pack", "blog_post", "newsletter"]),
  topic: z.string().trim().min(1, "Topic is required").max(300),
  facts: z.string().trim().min(1, "Give the facts the post may use").max(20_000),
  links: list.pipe(z.array(z.url().refine((u) => u.startsWith("https://"), "https links only")).max(10)),
  channels: channelsField.optional(),
});

export const markPostedSchema = z.object({
  id: z.uuid(),
  url: z.url().refine((u) => u.startsWith("https://"), "Use the https link of the live post").optional().or(z.literal("").transform(() => undefined)),
});
