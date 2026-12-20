import { describe, expect, it } from "vitest";
import { combine, critic, quizDeterministic, shortDeterministic, ungroundedNumbers } from "../src/review.js";
import { FakeHub, goodShort } from "./fakes.js";

describe("deterministic checks", () => {
  it("flags numbers that are not in the source", () => {
    expect(ungroundedNumbers("Keeps 92% accuracy at 1,000 tokens, 37x faster in 2026", "kept 92% with 1000 tokens")).toEqual(["37"]);
  });
  it("passes a well-formed grounded short and rejects a short one", () => {
    expect(shortDeterministic(goodShort(), "source")).toEqual([]);
    const bad = goodShort();
    bad.short.summary = "too short";
    expect(shortDeterministic(bad, "")).toContain("summary is 2 words (40-95)");
  });
  it("checks quiz answer keys", () => {
    const q = { questions: [{ prompt: "p", multi: false, options: [{ id: "a", text: "x" }, { id: "b", text: "y" }], correct_option_ids: ["a", "b"], explanation: "e" }] };
    expect(quizDeterministic(q, 2)).toEqual(["expected 2 questions, got 1", "q1: single-answer with 2 correct ids"]);
  });
});

describe("critic", () => {
  it("parses a score and never throws on bad replies", async () => {
    const hub = new FakeHub();
    expect(await critic(hub, "t", "d")).toMatchObject({ score: 0.9, issues: [] });
    hub.chatReply = { ok: true, content: "I think it is fine", model: "m" };
    expect(await critic(hub, "t", "d")).toMatchObject({ score: null });
    hub.chatReply = { ok: false, retryable: true, status: 429, error: "quota" };
    expect((await critic(hub, "t", "d")).issues[0]).toContain("critic unavailable");
  });
  it("passed needs clean deterministic checks AND a critic score", () => {
    expect(combine([], { score: 0.4, issues: ["x"], model: "m" }).passed).toBe(true);
    expect(combine(["bad"], { score: 1, issues: [], model: "m" }).passed).toBe(false);
    expect(combine([], { score: null, issues: [], model: null }).passed).toBe(false);
  });
});
