"use server";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { action } from "@/lib/action";
import { HubError, hubChat, hubContentTask, hubProbe, type ChatResult, type ContentJob } from "@/lib/llm-hub";
import { contentSchema, playgroundSchema } from "@/lib/validation/llm-hub";

const fail = (e: unknown) => ({ status: "error" as const, message: e instanceof HubError ? e.message : "Something went wrong calling the hub" });

export const runPlayground = action({ schema: playgroundSchema, roles: ["admin"] }, async (input) => {
  try {
    const r: ChatResult = await hubChat(input);
    return { status: "ok", data: r };
  } catch (e) {
    return fail(e);
  }
});

export const runContentTask = action({ schema: contentSchema, roles: ["admin"] }, async (i) => {
  const input = i.kind === "card_deck"
    ? { course: i.course, lesson: i.lesson, objectives: i.objectives, level: i.level, cardCount: i.count, sourceNotes: i.sourceNotes }
    : { topic: i.lesson, objectives: i.objectives, count: Math.min(i.count, 15), difficulty: i.level === "beginner" ? "easy" : i.level === "advanced" ? "hard" : "medium", sourceNotes: i.sourceNotes };
  try {
    // "fresh" = new idempotency key, so the same input is regenerated instead of returning the stored draft.
    const r: { job: ContentJob; ms: number } = await hubContentTask({ kind: i.kind, input, alias: i.alias, idempotencyKey: i.fresh ? `admin:${randomUUID()}` : undefined });
    return { status: "ok", data: r };
  } catch (e) {
    return fail(e);
  }
});

export const runProbe = action({ schema: z.object({}), roles: ["admin"] }, async () => {
  try {
    const n = await hubProbe();
    revalidatePath("/admin/llm-hub");
    return { status: "ok", message: `Probed ${n} models` };
  } catch (e) {
    return fail(e);
  }
});
