/**
 * Batch content generation against a running hub (uses only OMNILLM_BASE_URL + OMNILLM_API_KEY).
 *   pnpm --filter @academy/llm-hub content <plan.json> [outDir]
 * plan.json: { "course": "...", "lessons": [{ "slug": "tokens", "module": "...", "lesson": "...", "objectives": [...],
 *              "cardCount": 8, "sourceNotes": "...", "quiz": { "count": 5, "difficulty": "easy" } }] }
 * Writes <outDir>/<slug>.cards.json and <slug>.quiz.json. Re-running is free: the hub returns stored jobs by idempotency key.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";

const Plan = z.object({
  course: z.string(),
  lessons: z.array(z.object({
    slug: z.string().regex(/^[a-z0-9-]+$/),
    module: z.string().optional(),
    lesson: z.string(),
    objectives: z.array(z.string()).min(1),
    cardCount: z.number().int().optional(),
    level: z.enum(["beginner", "intermediate", "advanced"]).optional(),
    sourceNotes: z.string().optional(),
    quiz: z.object({ count: z.number().int(), difficulty: z.enum(["easy", "medium", "hard"]).optional() }).optional(),
  })).min(1),
});

const [planPath, outDir = "content-out"] = process.argv.slice(2);
if (!planPath) throw new Error("usage: content <plan.json> [outDir]");
const base = (process.env.OMNILLM_BASE_URL ?? "http://127.0.0.1:4000").replace(/\/+$/, "").replace(/\/v1$/, "");
const key = process.env.OMNILLM_API_KEY;
if (!key) throw new Error("set OMNILLM_API_KEY (a key created with --content)");

const plan = Plan.parse(JSON.parse(await readFile(planPath, "utf8")));
await mkdir(outDir, { recursive: true });

async function task(body: unknown) {
  const res = await fetch(`${base}/v1/content/tasks`, { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: JSON.stringify(body) });
  const json = (await res.json()) as { status?: string; output?: unknown; model?: string; error?: unknown; issues?: unknown };
  if (!res.ok) throw new Error(`${res.status}: ${JSON.stringify(json.error ?? json.issues ?? json)}`);
  return json;
}

let failed = 0;
for (const l of plan.lessons) {
  try {
    const cards = await task({ kind: "card_deck", input: { course: plan.course, module: l.module, lesson: l.lesson, objectives: l.objectives, cardCount: l.cardCount, level: l.level, sourceNotes: l.sourceNotes } });
    await writeFile(join(outDir, `${l.slug}.cards.json`), JSON.stringify(cards.output, null, 2));
    console.log(`ok   ${l.slug}.cards.json  (${cards.model})`);
    if (l.quiz) {
      const quiz = await task({ kind: "quiz", input: { topic: l.lesson, objectives: l.objectives, count: l.quiz.count, difficulty: l.quiz.difficulty, sourceNotes: l.sourceNotes } });
      await writeFile(join(outDir, `${l.slug}.quiz.json`), JSON.stringify(quiz.output, null, 2));
      console.log(`ok   ${l.slug}.quiz.json   (${quiz.model})`);
    }
  } catch (e) {
    failed++;
    console.error(`FAIL ${l.slug}: ${String(e).slice(0, 400)}`);
  }
}
process.exit(failed ? 1 : 0);
