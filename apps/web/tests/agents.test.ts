import { describe, expect, it } from "vitest";
import { decideSchema, planInput, planSchema, settingsSchema } from "@/lib/validation/agents";

describe("agents validation", () => {
  it("builds hub-shaped inputs from the plan form", () => {
    const p = planSchema.parse({ kind: "quiz", course: "C", lesson: "Sampling", objectives: "temperature\n\n top-p ", level: "advanced", count: "20", targetLessonId: "" });
    expect(p.targetLessonId).toBeUndefined();
    expect(planInput(p)).toEqual({ topic: "Sampling", objectives: ["temperature", "top-p"], count: 8, difficulty: "hard" });
    const d = planSchema.parse({ kind: "card_deck", course: "C", lesson: "KV cache", objectives: "a", count: "10" });
    expect(planInput(d)).toEqual({ course: "C", lesson: "KV cache", objectives: ["a"], level: "beginner", cardCount: 10 });
  });
  it("rejects bad decisions and out-of-range settings", () => {
    expect(decideSchema.safeParse({ id: "x", decision: "approve" }).success).toBe(false);
    expect(decideSchema.safeParse({ id: "7f9c1b0e-2a7b-4c1e-9d2a-6c3e1f0a9b11", decision: "publish" }).success).toBe(false);
    expect(settingsSchema.safeParse({ newsGate: "auto", newsDailyCap: "20", newsAutoMinScore: "0.2", contentDailyCap: "5" }).success).toBe(false);
    expect(settingsSchema.parse({ newsGate: "review", newsDailyCap: "20", newsAutoMinScore: "0.8", contentDailyCap: "5", paused: "on" }).paused).toBe(true);
  });
});
