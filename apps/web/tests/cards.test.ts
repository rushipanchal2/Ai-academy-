import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CardDeck, CourseManifest, ExamQuestionsSpec, QuizSpec, cardDeckJsonSchema, parseCardDeck } from "@academy/shared/cards";
import { nucleus, softmax } from "@/lib/cards/sampling";
import { buildCourseSql, courseDirs, loadCourse, seedPathFor, stableUuid } from "../../../content/build-seed.mjs";

const dirs = courseDirs();

describe("authored course content", () => {
  it("has at least one course", () => expect(dirs.length).toBeGreaterThan(0));
  for (const dir of dirs) {
    const name = path.basename(dir);
    const manifest = CourseManifest.parse(JSON.parse(fs.readFileSync(path.join(dir, "course.json"), "utf8")));
    for (const m of manifest.modules) for (const l of m.lessons) {
      it(`${name}/${l.slug} matches the ${l.kind} schema`, () => {
        const raw = JSON.parse(fs.readFileSync(path.join(dir, "lessons", `${l.slug}.json`), "utf8"));
        const r = (l.kind === "cards" ? CardDeck : QuizSpec).safeParse(raw);
        expect(r.success, r.success ? "" : JSON.stringify(r.error.issues, null, 2)).toBe(true);
      });
    }
    for (const e of manifest.exams) {
      it(`${name}/exams/${e.slug} matches the exam schema`, () => {
        const raw = JSON.parse(fs.readFileSync(path.join(dir, "exams", `${e.slug}.json`), "utf8"));
        const r = ExamQuestionsSpec.safeParse(raw);
        expect(r.success, r.success ? "" : JSON.stringify(r.error.issues, null, 2)).toBe(true);
      });
    }
    it(`${name}: committed seed is up to date (run \`pnpm content:seed\`)`, () => {
      expect(fs.readFileSync(seedPathFor(dir), "utf8")).toBe(buildCourseSql(loadCourse(dir)));
    });
  }
});

describe("card deck schema", () => {
  const base = { version: 1, cards: [{ id: "a", title: "A", body: "x" }, { id: "b", title: "B", body: "y" }] };
  it("accepts a minimal deck", () => expect(parseCardDeck(base)).not.toBeNull());
  it("rejects duplicate card ids", () => expect(parseCardDeck({ ...base, cards: [base.cards[0], base.cards[0]] })).toBeNull());
  it("rejects a card with nothing to show", () => expect(parseCardDeck({ ...base, cards: [{ id: "a", title: "A" }, base.cards[1]] })).toBeNull());
  it("rejects unknown visual types and icons", () => {
    expect(parseCardDeck({ ...base, cards: [{ ...base.cards[0], visual: { type: "html", html: "<script>" } }, base.cards[1]] })).toBeNull();
    const flow = { type: "flow", nodes: [{ id: "x", label: "X", icon: "rocket-launcher" }, { id: "y", label: "Y" }] };
    expect(parseCardDeck({ ...base, cards: [{ ...base.cards[0], visual: flow }, base.cards[1]] })).toBeNull();
  });
  it("rejects a flow loop to a missing node and a check whose answer isn't an option", () => {
    const flow = { type: "flow", nodes: [{ id: "x", label: "X" }, { id: "y", label: "Y" }], loop: { from: "y", to: "z" } };
    const check = { type: "check", question: "Q", options: [{ id: "a", text: "1" }, { id: "b", text: "2" }], answer: "c", explain: "E" };
    expect(parseCardDeck({ ...base, cards: [{ ...base.cards[0], visual: flow }, base.cards[1]] })).toBeNull();
    expect(parseCardDeck({ ...base, cards: [{ ...base.cards[0], visual: check }, base.cards[1]] })).toBeNull();
  });
  it("rejects a stack that overflows its budget", () => {
    const stack = { type: "stack", total: 10, segments: [{ label: "a", value: 8 }, { label: "b", value: 5 }] };
    expect(parseCardDeck({ ...base, cards: [{ ...base.cards[0], visual: stack }, base.cards[1]] })).toBeNull();
  });
  it("exports a JSON Schema for LLM structured output", () => {
    const s = cardDeckJsonSchema() as { type?: string; properties?: Record<string, unknown> };
    expect(s.type).toBe("object");
    expect(s.properties).toHaveProperty("cards");
  });
  it("quiz spec requires single-answer questions to have one key", () => {
    const q = { key: "q", prompt: "P", options: [{ id: "a", text: "1" }, { id: "b", text: "2" }], correct: ["a", "b"], explanation: "E" };
    expect(QuizSpec.safeParse({ version: 1, questions: [q, { ...q, key: "r" }, { ...q, key: "s" }] }).success).toBe(false);
  });
});

describe("seed generator", () => {
  it("makes stable RFC 4122 v5 ids", () => {
    expect(stableUuid("x")).toBe(stableUuid("x"));
    expect(stableUuid("x")).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});

describe("sampling maths", () => {
  it("softmax sums to 1 and T=0 is greedy", () => {
    const p = softmax([2, 1, 0], 1);
    expect(p.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 10);
    expect(softmax([2, 5, 1], 0)).toEqual([0, 1, 0]);
  });
  it("higher temperature flattens the distribution", () => {
    expect(softmax([3, 1], 2)[0]).toBeLessThan(softmax([3, 1], 0.5)[0]);
  });
  it("top-p keeps the smallest nucleus", () => {
    expect([...nucleus([0.6, 0.3, 0.1], 0.85)].sort()).toEqual([0, 1]);
    expect(nucleus([0.6, 0.3, 0.1], 0.5).size).toBe(1);
    expect(nucleus([0.6, 0.3, 0.1], 1).size).toBe(3);
  });
});
