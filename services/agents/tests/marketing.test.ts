import { describe, expect, it } from "vitest";
import { blogIssues, Brand, brandIssues, isoWeek, nextSlot } from "../src/marketing.js";
import { draftMarketing, planMarketing } from "../src/pipelines/marketing.js";
import { makeDeps } from "./fakes.js";

const brand = Brand.parse({ avoid: ["game-changer", "10x"], cta_url: "https://academy.test" });
const longText = (w = "Practical") => Array.from({ length: 60 }, () => w).join(" ");

describe("brand checks", () => {
  it("flags banned phrases, emoji, foreign links and invented numbers", () => {
    const issues = brandIssues("This game-changer 🚀 gives 37% gains, see https://evil.example/x and https://academy.test/news", brand, "gains of 12%", ["https://academy.test"]);
    expect(issues).toEqual([
      'banned phrase: "game-changer"', "emoji used (brand says none)", "links not from the brief: https://evil.example/x", "numbers not in the brief: 37",
    ]);
    expect(brandIssues("A plain, useful post about 12% gains.", brand, "gains of 12%", [])).toEqual([]);
  });
  it("checks blog structure", () => {
    const md = `Intro.\n\n## Why\n${longText()}`;
    expect(blogIssues({ title: "RAG evaluation for engineers", slug: "rag-eval", meta_description: "x".repeat(100), keywords: ["rag evaluation"], markdown: md })).toContain("blog is 63 words (450-1700)");
  });
});

describe("calendar", () => {
  it("picks the next free IST slot for a channel", () => {
    const fri = Date.parse("2026-12-18T04:00:00Z"); // Fri 09:30 IST
    const first = nextSlot("linkedin", fri, new Set());
    expect(first.toISOString()).toBe("2026-12-22T04:00:00.000Z"); // Tue 09:30 IST
    expect(nextSlot("linkedin", fri, new Set([first.getTime()])).toISOString()).toBe("2026-12-23T04:00:00.000Z");
    expect(isoWeek(fri)).toBe("2026-W51");
  });
});

describe("planMarketing", () => {
  it("briefs fresh shorts once and spreads campaign posts", async () => {
    const { deps, store } = makeDeps({ now: () => Date.parse("2026-12-19T03:00:00Z") }); // Saturday IST
    store.publishedShorts = [{ id: "s1", headline: "H1", summary: "S", takeaway: "T", tags: [], source_url: "https://arxiv.org/abs/1", slug: "h1", published_at: new Date() }];
    store.campaigns = [{ id: "c1", name: "Free course launch", goal: "Enrol 500 learners", key_message: "Free, card-based", channels: ["linkedin", "instagram", "email"], posts_per_week: 3, briefs_this_week: 1 }];
    expect((await planMarketing(deps, store.settingsV)).stats.created).toBe(2);
    expect((await planMarketing(deps, store.settingsV)).stats.created).toBe(0);
    expect(store.briefs.map((b) => [b.kind, b.channels.join(",")])).toEqual([["social_pack", "linkedin,x"], ["social_pack", "linkedin,instagram"]]);
    expect(store.briefs[0]!.input.links).toEqual(["https://academy.test/news/h1", "https://arxiv.org/abs/1"]);
  });
});

describe("draftMarketing", () => {
  const pack = {
    linkedin: { text: `Most RAG demos skip evaluation. ${longText()} What do you measure today?`, hashtags: ["#LLM"] },
    x: { posts: ["Most RAG demos skip evaluation.", "Here is a 3-step check."] },
  };

  it("drafts one review item per channel with a calendar slot", async () => {
    const { deps, store, hub } = makeDeps({ now: () => Date.parse("2026-12-18T04:00:00Z") });
    await store.insertBrief({ kind: "social_pack", topic: "RAG evaluation", channels: ["linkedin", "x"], campaignId: null, sourceRef: "short:s1", input: { facts: "RAG evaluation in 3 steps", links: [] } });
    hub.writerQueue = [{ ok: true, content: JSON.stringify(pack), model: "groq/x" }];
    const out = await draftMarketing(deps, store.settingsV);
    expect(out.stats).toMatchObject({ drafts: 2, failed: 0 });
    expect(store.reviews.map((r) => [r.kind, r.channel, r.idempotencyKey])).toEqual([["social_post", "linkedin", "mkt:b1:1:linkedin"], ["social_post", "x", "mkt:b1:1:x"]]);
    expect(store.reviews[0]!.scheduledFor?.toISOString()).toBe("2026-12-22T04:00:00.000Z");
    expect(String(store.reviews[1]!.payload.text)).toContain("1/ Most RAG");
    expect(store.briefs[0]!.status).toBe("drafted");
  });

  it("repairs once with the exact issues, then flags what is still wrong", async () => {
    const { deps, store, hub } = makeDeps();
    await store.insertBrief({ kind: "social_pack", topic: "T", channels: ["linkedin"], campaignId: null, sourceRef: "x:1", input: { facts: "f" } });
    const bad = { linkedin: { text: `This game-changer ${longText()}`, hashtags: [] } };
    hub.writerQueue = [{ ok: true, content: JSON.stringify(bad), model: "m" }, { ok: true, content: JSON.stringify(bad), model: "m" }];
    await draftMarketing(deps, store.settingsV);
    expect(hub.writerCalls[1]!.at(-1)!.content).toContain('banned phrase: "game-changer"');
    expect(store.reviews[0]!.checks).toMatchObject({ passed: false });
  });

  it("stops on quota and requeues the brief", async () => {
    const { deps, store } = makeDeps();
    await store.insertBrief({ kind: "newsletter", topic: "T", channels: ["email"], campaignId: null, sourceRef: "x:2", input: {} });
    const out = await draftMarketing(deps, store.settingsV);
    expect(out.stats.stop).toContain("503");
    expect(store.briefs[0]!.status).toBe("pending");
  });
});
