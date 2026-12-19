import type { Hub, ContentResult, ChatOutcome } from "../src/hub.js";
import type { Deps } from "../src/runner.js";
import type { Brief, BriefInsert, Campaign, NewsItem, NewsRow, Plan, PublishedShort, ReviewInsert, Settings, Short, Source, Store } from "../src/store.js";
import type { ChatMessage } from "../src/hub.js";

export const defaultSettings: Settings = { paused: false, newsGate: "review", newsDailyCap: 20, contentDailyCap: 10, digestEnabled: true, brand: { name: "AI Academy", avoid: ["game-changer"], hashtags: ["#LLM"], cta_url: "https://academy.test" }, marketingDailyCap: 12, autoBriefs: true };

export class FakeStore implements Store {
  settingsV: Settings = { ...defaultSettings };
  runs: Array<{ id: number; pipeline: string; status: string; stats?: Record<string, unknown>; error?: string }> = [];
  sources: Source[] = [];
  sourceMarks: Array<{ id: string; status: number; error: string | null }> = [];
  news: Array<NewsItem & { status: string; note?: string }> = [];
  reviews: Array<ReviewInsert & { id: string; status: string }> = [];
  plans: Array<Plan & { status: string; last_error?: string }> = [];
  shorts: Short[] = [];
  reviewsToday = 0;

  async settings() { return this.settingsV; }
  async startRun(pipeline: string) { const id = this.runs.length + 1; this.runs.push({ id, pipeline, status: "running" }); return id; }
  async finishRun(id: number, status: string, stats: Record<string, unknown>, error?: string) { Object.assign(this.runs[id - 1]!, { status, stats, error }); }
  async recentFailures(pipeline: string, n: number) { return this.runs.filter((r) => r.pipeline === pipeline && r.status !== "running").slice(-n).filter((r) => r.status === "failed").length; }
  async enabledSources() { return this.sources; }
  async markSource(id: string, status: number, error: string | null) { this.sourceMarks.push({ id, status, error }); }
  async insertNews(rows: NewsRow[]) {
    let inserted = 0, duplicates = 0;
    for (const r of rows) {
      if (this.news.some((n) => n.url_hash === r.url_hash)) continue;
      const dup = this.news.some((n) => n.title_key === r.title_key);
      this.news.push({ ...r, id: `n${this.news.length + 1}`, status: dup ? "skipped" : "new" });
      inserted++; if (dup) duplicates++;
    }
    return { inserted, duplicates };
  }
  async claimNews(limit: number, minScore: number) {
    const picked = this.news.filter((n) => n.status === "new" && n.score >= minScore).sort((a, b) => b.score - a.score).slice(0, limit);
    picked.forEach((n) => (n.status = "queued"));
    return picked;
  }
  async setNewsStatus(id: string, status: string, note?: string) { Object.assign(this.news.find((n) => n.id === id)!, { status, note }); }
  async countReviewsToday() { return this.reviewsToday; }
  async insertReview(r: ReviewInsert) {
    if (this.reviews.some((x) => x.idempotencyKey === r.idempotencyKey)) return null;
    const id = `r${this.reviews.length + 1}`;
    this.reviews.push({ ...r, id, status: "pending" });
    return id;
  }
  async autoPublish(id: string) {
    const r = this.reviews.find((x) => x.id === id)!;
    if (this.settingsV.newsGate === "auto" && r.checks.passed === true && Number(r.checks.score) >= 0.8) r.status = "published";
    return r.status;
  }
  async claimPlans(limit: number) {
    const picked = this.plans.filter((p) => p.status === "pending").slice(0, limit);
    picked.forEach((p) => { p.status = "generating"; p.attempts++; });
    return picked.map((p) => ({ ...p }));
  }
  async finishPlan(id: string, status: string, error?: string) { Object.assign(this.plans.find((p) => p.id === id)!, { status, last_error: error }); }
  async shortsSince() { return this.shorts; }
  async pendingReviews() { return this.reviews.filter((r) => r.status === "pending").length; }
  async housekeeping() { return { plansRequeued: 0, newsRequeued: 0, runsPruned: 0, newsPruned: 0 }; }
  async ping() { return true; }
  publishedShorts: PublishedShort[] = [];
  campaigns: Campaign[] = [];
  briefs: Array<BriefInsert & { id: string; status: string; attempts: number; last_error?: string }> = [];
  slots = new Map<string, number[]>();
  async shortsWithoutBrief(_h: number, limit: number) { return this.publishedShorts.filter((s) => !this.briefs.some((b) => b.sourceRef === `short:${s.id}`)).slice(0, limit); }
  async activeCampaigns() { return this.campaigns; }
  async insertBrief(b: BriefInsert) {
    if (this.briefs.some((x) => x.sourceRef === b.sourceRef)) return false;
    this.briefs.push({ ...b, id: `b${this.briefs.length + 1}`, status: "pending", attempts: 0 });
    return true;
  }
  async claimBriefs(limit: number): Promise<Brief[]> {
    const picked = this.briefs.filter((b) => b.status === "pending").slice(0, limit);
    picked.forEach((b) => { b.status = "generating"; b.attempts++; });
    return picked.map((b) => ({ id: b.id, kind: b.kind, topic: b.topic, input: b.input, channels: b.channels, campaign_id: b.campaignId, attempts: b.attempts }));
  }
  async finishBrief(id: string, status: string, error?: string) { Object.assign(this.briefs.find((b) => b.id === id)!, { status, last_error: error }); }
  async takenSlots(channel: string) { return this.slots.get(channel) ?? []; }
}

export class FakeHub implements Hub {
  contentCalls: Array<{ kind: string; input: unknown; key: string }> = [];
  contentQueue: ContentResult[] = [];
  chatReply: ChatOutcome = { ok: true, content: '{"score":0.9,"issues":[]}', model: "fake/critic" };
  usable: boolean | null = true;
  ready = true;
  async content(kind: string, input: unknown, key: string) {
    this.contentCalls.push({ kind, input, key });
    return this.contentQueue.shift() ?? { ok: false, retryable: true, status: 503, error: "no healthy route" };
  }
  async chat() { return this.chatReply; }
  writerQueue: ChatOutcome[] = [];
  writerCalls: ChatMessage[][] = [];
  async chatMessages(_alias: string, messages: ChatMessage[]) {
    this.writerCalls.push(messages);
    return this.writerQueue.shift() ?? { ok: false as const, retryable: true, status: 503, error: "no healthy route" };
  }
  async aliasUsable() { return this.usable; }
  async health() { return this.ready; }
}

export function makeDeps(over: Partial<Deps> = {}) {
  const store = new FakeStore();
  const hub = new FakeHub();
  const alerts: string[] = [];
  const deps: Deps = {
    store, hub,
    alert: async (t, m) => { alerts.push(`${t}: ${m}`); },
    fetchImpl: (async () => new Response("", { status: 404 })) as typeof fetch,
    cfg: { userAgent: "test", tz: "Asia/Kolkata", siteUrl: "https://academy.test" },
    ...over,
  };
  return { deps, store, hub, alerts };
}

const words = (n: number, w = "token") => Array.from({ length: n }, () => w).join(" ");
export const goodShort = (summaryExtra = "") => ({
  short: { headline: "Small model matches larger one on reasoning", summary: `${words(50)} ${summaryExtra}`.trim(), takeaway: "Try it for cheap inference.", tags: ["llm", "reasoning"] },
  report: { executive_summary: "e", how_it_works: "h", benchmarks_and_limits: "No benchmark given in the source.", try_it: "t" },
});
