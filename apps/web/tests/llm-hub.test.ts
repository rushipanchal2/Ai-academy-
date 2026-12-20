import { describe, expect, it } from "vitest";
import { accountOpSchema, addAccountSchema, contentSchema, playgroundSchema } from "@/lib/validation/llm-hub";

describe("llm hub admin forms", () => {
  it("playground parses form data with safe defaults", () => {
    const r = playgroundSchema.parse({ alias: "tier-free", prompt: " hi ", temperature: "x", maxTokens: "99999", system: "" });
    expect(r).toEqual({ alias: "tier-free", prompt: "hi", temperature: 0.4, maxTokens: 512, system: undefined, sensitive: false });
    expect(playgroundSchema.parse({ alias: "tier-free", prompt: "a", sensitive: "on" }).sensitive).toBe(true);
    expect(playgroundSchema.safeParse({ alias: "Tier Free!", prompt: "a" }).success).toBe(false);
    expect(playgroundSchema.safeParse({ alias: "tier-free", prompt: "   " }).success).toBe(false);
  });
  it("content form splits objectives and bounds counts", () => {
    const r = contentSchema.parse({ kind: "card_deck", alias: "", course: "C", lesson: "L", objectives: "one\n\n two \n", count: "40", level: "nope" });
    expect(r.objectives).toEqual(["one", "two"]);
    expect(r.count).toBe(8);
    expect(r.level).toBe("beginner");
    expect(r.alias).toBeUndefined();
    expect(contentSchema.safeParse({ kind: "card_deck", course: "C", lesson: "L", objectives: "\n" }).success).toBe(false);
    expect(contentSchema.safeParse({ kind: "essay", course: "C", lesson: "L", objectives: "x" }).success).toBe(false);
  });
});

describe("llm hub account forms", () => {
  it("collects provider vars, normalises labels and rejects emails", () => {
    const r = addAccountSchema.parse({ provider: "cloudflare", label: " Work-2 ", key: " tok ", mode: "bogus", var_CLOUDFLARE_ACCOUNT_ID: " abc ", var_bad: "x", other: "y", "$ACTION_ID_1": "" });
    expect(r).toEqual({ provider: "cloudflare", label: "work-2", key: "tok", mode: "standby", skipVerify: false, vars: { CLOUDFLARE_ACCOUNT_ID: "abc" } });
    expect(addAccountSchema.safeParse({ provider: "gemini", label: "me@gmail.com" }).success).toBe(false);
    expect(addAccountSchema.safeParse({ provider: "gemini", label: "env" }).success).toBe(false);
    expect(accountOpSchema.safeParse({ id: "x", op: "verify" }).success).toBe(false);
    expect(accountOpSchema.safeParse({ id: "00000000-0000-4000-8000-000000000001", op: "drop" }).success).toBe(false);
  });
});
