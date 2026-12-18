import { describe, expect, it } from "vitest";
import { formatMinutes, pct } from "@/lib/lms/format";
import { lessonCompleteSchema, quizSubmitSchema } from "@/lib/validation/lms";
import { isProtectedPath } from "@academy/shared/rbac";

const L = "40000000-0000-4000-8000-000000000104";
const Q = "50000000-0000-4000-8000-000000010401";
const K = "22222222-2222-4222-8222-222222222222";

describe("lms validation", () => {
  it("parses quiz answers JSON", () => {
    const r = quizSubmitSchema.safeParse({ lessonId: L, idempotencyKey: K, answers: JSON.stringify({ [Q]: ["b"] }) });
    expect(r.success && r.data.answers[Q]).toEqual(["b"]);
  });
  it("rejects malformed answers", () => {
    expect(quizSubmitSchema.safeParse({ lessonId: L, idempotencyKey: K, answers: "{nope" }).success).toBe(false);
    expect(quizSubmitSchema.safeParse({ lessonId: L, idempotencyKey: K, answers: JSON.stringify({ notauuid: ["a"] }) }).success).toBe(false);
    expect(quizSubmitSchema.safeParse({ lessonId: L, idempotencyKey: K, answers: JSON.stringify({ [Q]: "a" }) }).success).toBe(false);
    expect(quizSubmitSchema.safeParse({ lessonId: L, idempotencyKey: "x", answers: "{}" }).success).toBe(false);
  });
  it("coerces completion flag", () => {
    expect(lessonCompleteSchema.parse({ lessonId: L, completed: "false" }).completed).toBe(false);
    expect(lessonCompleteSchema.safeParse({ lessonId: L, completed: "yes" }).success).toBe(false);
  });
});

describe("lms format", () => {
  it("formats durations", () => {
    expect(formatMinutes(45)).toBe("45 min");
    expect(formatMinutes(60)).toBe("1h");
    expect(formatMinutes(261)).toBe("4h 21m");
  });
  it("percent is safe on zero", () => {
    expect(pct(0, 0)).toBe(0);
    expect(pct(2, 13)).toBe(15);
  });
  it("/learn requires sign-in; catalog is public", () => {
    expect(isProtectedPath("/learn/intro-to-llm-engineering/x")).toBe(true);
    expect(isProtectedPath("/courses/intro-to-llm-engineering")).toBe(false);
    expect(isProtectedPath("/paths/applied-llm-engineering")).toBe(false);
  });
});
