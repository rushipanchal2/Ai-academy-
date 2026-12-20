"use server";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { action } from "@/lib/action";
import {
  HubError, hubAddAccount, hubChat, hubContentTask, hubProbe, hubRemoveAccount, hubUpdateAccount, hubVerifyAccount,
  type ChatResult, type ContentJob,
} from "@/lib/llm-hub";
import { accountOpSchema, addAccountSchema, contentSchema, playgroundSchema, rotateKeySchema } from "@/lib/validation/llm-hub";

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

// Provider accounts: admin only, each call tagged with the acting admin's id (hub writes it to agent_actions).
export const addAccount = action({ schema: addAccountSchema, roles: ["admin"] }, async (input, user) => {
  try {
    const r = await hubAddAccount(input, user!.id);
    revalidatePath("/admin/llm-hub");
    const v = r.verify ? ` Verified on ${r.verify.model}: ${r.verify.detail}.` : " Saved without verifying.";
    return { status: "ok", message: `Added ${r.account.provider} account "${r.account.label}" as ${r.account.mode}.${v}` };
  } catch (e) {
    return fail(e);
  }
});

export const accountOp = action({ schema: accountOpSchema, roles: ["admin"] }, async ({ id, op }, user) => {
  try {
    let message: string;
    if (op === "verify") {
      const v = await hubVerifyAccount(id);
      message = v.ok ? `Key works (${v.detail}).` : `Check failed: ${v.detail}.`;
    } else if (op === "remove") {
      await hubRemoveAccount(id, user!.id);
      message = "Account removed.";
    } else {
      const body = op === "primary" || op === "standby" ? { mode: op } : { status: op === "disable" ? "disabled" as const : "active" as const };
      const a = await hubUpdateAccount(id, body, user!.id);
      message = `${a.label}: ${a.mode}, ${a.status}.`;
    }
    revalidatePath("/admin/llm-hub");
    return { status: "ok", message };
  } catch (e) {
    return fail(e);
  }
});

export const rotateKey = action({ schema: rotateKeySchema, roles: ["admin"] }, async ({ id, key }, user) => {
  try {
    const a = await hubUpdateAccount(id, { key }, user!.id);
    revalidatePath("/admin/llm-hub");
    return { status: "ok", message: `Key replaced (ends ${a.keyHint || "…"}). Run Verify to test it.` };
  } catch (e) {
    return fail(e);
  }
});
