import { describe, expect, it } from "vitest";
import { runContent } from "../src/pipelines/content.js";
import { buildDigest, draftNews, fetchNews } from "../src/pipelines/news.js";
import { runOps } from "../src/pipelines/ops.js";
import { runLogged } from "../src/runner.js";
import { goodShort, makeDeps } from "./fakes.js";

const abstract = "We distill reasoning from a 70B teacher into a 1B student and keep most accuracy on math benchmarks. ".repeat(4);
const seedNews = (store: ReturnType<typeof makeDeps>["store"], n: number) => {
  for (let i = 0; i < n; i++) store.news.push({ id: `n${i}`, source_id: "s", url: `https://arxiv.org/abs/2612.0000${i}`, url_hash: `${i}`.padEnd(64, "a"), title: `Paper ${i}`, title_key: `paper ${i}`, abstract, source_type: "paper", published_at: null, score: 0.9 - i * 0.01, status: "new" });
};

describe("fetchNews", () => {
  it("dedupes by canonical URL and title, records per-source status", async () => {
    const feed = `<rss><channel>
      <item><title>Agents with RAG</title><link>https://arxiv.org/pdf/2612.11111v2</link><description>${abstract}</description></item>
      <item><title>Agents with RAG</title><link>https://arxiv.org/abs/2612.11111</link><description>dup url</description></item>
      <item><title>agents with rag!</title><link>https://example.com/x</link><description>dup title</description></item>
    </channel></rss>`;
    const { deps, store } = makeDeps({ fetchImpl: (async () => new Response(feed, { status: 200 })) as typeof fetch });
    store.sources = [{ id: "s1", name: "arXiv", kind: "rss", url: "https://rss.arxiv.org/rss/cs.CL", source_type: "paper", max_items: 10 }];
    const out = await fetchNews(deps);
    expect(out.stats).toMatchObject({ inserted: 2, duplicates: 1 });
    expect(store.news.map((n) => n.status)).toEqual(["new", "skipped"]);
    expect(store.sourceMarks).toEqual([{ id: "s1", status: 200, error: null }]);
  });
  it("fails the run only when every source fails", async () => {
    const { deps, store } = makeDeps();
    store.sources = [{ id: "s1", name: "x", kind: "rss", url: "https://x", source_type: "blog", max_items: 5 }];
    await expect(fetchNews(deps)).rejects.toThrow("every source failed");
  });
});

describe("draftNews", () => {
  it("drafts into the review queue and does not publish in review mode", async () => {
    const { deps, store, hub } = makeDeps();
    seedNews(store, 2);
    hub.contentQueue = [{ ok: true, output: goodShort(), model: "groq/x", jobId: "j1", reused: false }, { ok: true, output: goodShort(), model: "groq/x", jobId: "j2", reused: false }];
    const out = await draftNews(deps, store.settingsV);
    expect(out.stats).toMatchObject({ drafted: 2, published: 0 });
    expect(store.reviews[0]).toMatchObject({ kind: "short_card", origin: "news", status: "pending", checks: { passed: true, score: 0.9 } });
    expect(hub.contentCalls[0]!.key).toMatch(/^short:0a{39}$/);
  });
  it("auto-publishes only when the admin set gate=auto and checks pass", async () => {
    const { deps, store, hub } = makeDeps();
    store.settingsV.newsGate = "auto";
    seedNews(store, 2);
    hub.contentQueue = [{ ok: true, output: goodShort(), model: "m", jobId: "j", reused: false }, { ok: true, output: goodShort("costs 37 dollars"), model: "m", jobId: "j", reused: false }];
    const out = await draftNews(deps, store.settingsV);
    expect(out.stats).toMatchObject({ drafted: 2, published: 1 });
    expect(store.reviews[1]!.checks.passed).toBe(false); // "37" is not in the source
  });
  it("stops on quota exhaustion and returns items to the queue", async () => {
    const { deps, store } = makeDeps();
    seedNews(store, 3);
    const out = await draftNews(deps, store.settingsV);
    expect(out.stats.stopReason).toContain("503");
    expect(store.news.every((n) => n.status === "new")).toBe(true);
  });
  it("respects gate=off, the daily cap and a dead route", async () => {
    const { deps, store, hub } = makeDeps();
    seedNews(store, 1);
    expect((await draftNews(deps, { ...store.settingsV, newsGate: "off" })).status).toBe("skipped");
    store.reviewsToday = 20;
    expect((await draftNews(deps, store.settingsV)).stats.reason).toBe("daily cap reached");
    store.reviewsToday = 0;
    hub.usable = false;
    expect((await draftNews(deps, store.settingsV)).stats.reason).toContain("no healthy route");
    expect(hub.contentCalls).toHaveLength(0);
  });
});

describe("runContent", () => {
  const plan = (id: string, kind: "card_deck" | "quiz" = "quiz") => ({ id, kind, title: `Plan ${id}`, input: { topic: "t", objectives: ["o"], count: 1 }, target_lesson_id: null, attempts: 0, status: "pending" });
  const quiz = { questions: [{ prompt: "p", multi: false, options: [{ id: "a", text: "x" }, { id: "b", text: "y" }], correct_option_ids: ["a"], explanation: "e" }] };

  it("drafts a quiz with checks and marks the plan drafted", async () => {
    const { deps, store, hub } = makeDeps();
    store.plans = [plan("p1")];
    hub.contentQueue = [{ ok: true, output: quiz, model: "m", jobId: "j", reused: false }];
    await runContent(deps, store.settingsV);
    expect(store.plans[0]!.status).toBe("drafted");
    expect(store.reviews[0]).toMatchObject({ kind: "quiz", idempotencyKey: "plan:p1:1", checks: { passed: true }, payload: { quiz } });
  });
  it("requeues on retryable errors and alerts after the last attempt", async () => {
    const { deps, store, alerts } = makeDeps();
    store.plans = [plan("p1")];
    await runContent(deps, store.settingsV);
    expect(store.plans[0]!.status).toBe("pending");
    store.plans[0]!.attempts = 2;
    await runContent(deps, store.settingsV);
    expect(store.plans[0]!.status).toBe("failed");
    expect(alerts[0]).toContain("content draft failed");
  });
  it("flags an invalid deck instead of dropping it", async () => {
    const { deps, store, hub } = makeDeps();
    store.plans = [plan("p1", "card_deck")];
    hub.contentQueue = [{ ok: true, output: { version: 1, cards: [] }, model: "m", jobId: "j", reused: false }];
    await runContent(deps, store.settingsV);
    expect(store.reviews[0]!.checks.passed).toBe(false);
  });
});

describe("digest, ops, runner", () => {
  it("drafts one digest per day once 3 shorts exist", async () => {
    const { deps, store } = makeDeps({ now: () => Date.parse("2026-12-19T03:00:00Z") });
    expect((await buildDigest(deps, store.settingsV)).status).toBe("skipped");
    store.shorts = [1, 2, 3].map((i) => ({ headline: `H${i}`, summary: "s", takeaway: "t", tags: [], source_url: "https://x", slug: `h${i}`, published_at: new Date() }));
    expect((await buildDigest(deps, store.settingsV)).status).toBe("succeeded");
    expect((await buildDigest(deps, store.settingsV)).status).toBe("skipped");
    expect(store.reviews[0]).toMatchObject({ kind: "newsletter", idempotencyKey: "digest:2026-12-19" });
    expect(String(store.reviews[0]!.payload.markdown)).toContain("https://academy.test/news/h1");
  });
  it("ops alerts on hub outage and backlog", async () => {
    const { deps, hub, alerts } = makeDeps();
    hub.ready = false;
    await runOps(deps);
    expect(alerts[0]).toContain("LLM hub not ready");
  });
  it("runner skips when paused and pages after 3 failures", async () => {
    const { deps, store, alerts } = makeDeps();
    store.settingsV.paused = true;
    expect((await runLogged(deps, "news-draft", "j", async () => ({ status: "succeeded", stats: {} }))).stats.reason).toBe("paused");
    store.settingsV.paused = false;
    for (let i = 0; i < 3; i++) await expect(runLogged(deps, "news-fetch", "j", async () => { throw new Error("boom"); })).rejects.toThrow("boom");
    expect(alerts).toHaveLength(1);
    expect(store.runs.filter((r) => r.status === "failed")).toHaveLength(3);
  });
});
