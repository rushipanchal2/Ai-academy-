import pg from "pg";

/** All DB access for the worker. Runs as a member of role agents_service (insert drafts, never decide). */

export type Settings = {
  paused: boolean;
  newsGate: "off" | "review" | "auto";
  newsDailyCap: number;
  contentDailyCap: number;
  digestEnabled: boolean;
  brand: unknown;
  marketingDailyCap: number;
  autoBriefs: boolean;
};
export type BriefKind = "social_pack" | "blog_post" | "newsletter";
export type Brief = { id: string; kind: BriefKind; topic: string; input: Record<string, unknown>; channels: string[]; campaign_id: string | null; attempts: number };
export type BriefInsert = { kind: BriefKind; topic: string; input: Record<string, unknown>; channels: string[]; campaignId: string | null; sourceRef: string };
export type Campaign = { id: string; name: string; goal: string; key_message: string | null; channels: string[]; posts_per_week: number; briefs_this_week: number };
export type PublishedShort = Short & { id: string };
export type Source = { id: string; name: string; kind: "rss" | "hf_daily_papers"; url: string; source_type: string; max_items: number };
export type NewsRow = { source_id: string; url: string; url_hash: string; title: string; title_key: string; abstract: string; source_type: string; published_at: Date | null; score: number };
export type NewsItem = NewsRow & { id: string };
export type Plan = { id: string; kind: "card_deck" | "quiz"; title: string; input: Record<string, unknown>; target_lesson_id: string | null; attempts: number };
export type ReviewInsert = {
  kind: "card_deck" | "quiz" | "short_card" | "newsletter" | "social_post" | "blog_post";
  title: string; payload: Record<string, unknown>; origin: "content_plan" | "news" | "digest" | "marketing";
  originId: string | null; checks: Record<string, unknown>; model: string | null; idempotencyKey: string;
  channel?: string | null; scheduledFor?: Date | null;
};
export type Short = { headline: string; summary: string; takeaway: string | null; tags: string[]; source_url: string; slug: string; published_at: Date };

export interface Store {
  settings(): Promise<Settings>;
  startRun(pipeline: string, jobId: string | null): Promise<number>;
  finishRun(id: number, status: "succeeded" | "failed" | "skipped", stats: Record<string, unknown>, error?: string): Promise<void>;
  recentFailures(pipeline: string, n: number): Promise<number>;
  enabledSources(): Promise<Source[]>;
  markSource(id: string, status: number, error: string | null): Promise<void>;
  insertNews(rows: NewsRow[]): Promise<{ inserted: number; duplicates: number }>;
  claimNews(limit: number, minScore: number): Promise<NewsItem[]>;
  setNewsStatus(id: string, status: "new" | "drafted" | "skipped" | "failed", note?: string): Promise<void>;
  countReviewsToday(origin: ReviewInsert["origin"], tz: string): Promise<number>;
  insertReview(r: ReviewInsert): Promise<string | null>;
  autoPublish(id: string): Promise<string>;
  claimPlans(limit: number): Promise<Plan[]>;
  finishPlan(id: string, status: "drafted" | "failed" | "pending", error?: string): Promise<void>;
  shortsSince(hours: number): Promise<Short[]>;
  pendingReviews(): Promise<number>;
  housekeeping(startup: boolean): Promise<Record<string, number>>;
  ping(): Promise<boolean>;
  // marketing
  shortsWithoutBrief(hours: number, limit: number): Promise<PublishedShort[]>;
  activeCampaigns(weekStartIso: string): Promise<Campaign[]>;
  insertBrief(b: BriefInsert): Promise<boolean>;
  claimBriefs(limit: number): Promise<Brief[]>;
  finishBrief(id: string, status: "drafted" | "failed" | "pending", error?: string): Promise<void>;
  takenSlots(channel: string): Promise<number[]>;
}

const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);

export class PgStore implements Store {
  constructor(private pool: pg.Pool) {}

  async settings(): Promise<Settings> {
    const { rows } = await this.pool.query<{ key: string; value: unknown }>("select key, value from public.agent_settings");
    const m = new Map(rows.map((r) => [r.key, r.value]));
    const gate = m.get("news.gate");
    return {
      paused: m.get("pipelines.paused") === true,
      newsGate: gate === "off" || gate === "auto" ? gate : "review",
      newsDailyCap: num(m.get("news.daily_cap"), 20),
      contentDailyCap: num(m.get("content.daily_cap"), 10),
      digestEnabled: m.get("digest.enabled") !== false,
      brand: m.get("brand.profile") ?? {},
      marketingDailyCap: num(m.get("marketing.daily_cap"), 12),
      autoBriefs: m.get("marketing.auto_briefs") !== false,
    };
  }

  async startRun(pipeline: string, jobId: string | null) {
    const { rows } = await this.pool.query<{ id: string }>("insert into public.agent_runs (pipeline, job_id) values ($1, $2) returning id", [pipeline, jobId]);
    return Number(rows[0]!.id);
  }

  async finishRun(id: number, status: string, stats: Record<string, unknown>, error?: string) {
    await this.pool.query("update public.agent_runs set status = $2, stats = $3, error = $4, finished_at = now() where id = $1",
      [id, status, JSON.stringify(stats), error?.slice(0, 2000) ?? null]);
  }

  async recentFailures(pipeline: string, n: number) {
    const { rows } = await this.pool.query<{ c: number }>(
      "select count(*)::int as c from (select status from public.agent_runs where pipeline = $1 and status <> 'running' order by started_at desc limit $2) t where status = 'failed'",
      [pipeline, n]);
    return rows[0]?.c ?? 0;
  }

  async enabledSources() {
    const { rows } = await this.pool.query<Source>("select id, name, kind, url, source_type, max_items from public.agent_sources where enabled order by name");
    return rows;
  }

  async markSource(id: string, status: number, error: string | null) {
    await this.pool.query("update public.agent_sources set last_fetched_at = now(), last_status = $2, last_error = $3 where id = $1", [id, status, error?.slice(0, 500) ?? null]);
  }

  async insertNews(rows: NewsRow[]) {
    let inserted = 0;
    let duplicates = 0;
    for (const r of rows) {
      // A different URL with a title seen in the last 14 days is stored as skipped (never drafted twice).
      const res = await this.pool.query<{ status: string }>(
        `insert into public.news_items (source_id, url, url_hash, title, title_key, abstract, source_type, published_at, score, status, note)
         select $1, $2, $3, $4, $5, $6, $7, $8, $9,
                case when exists (select 1 from public.news_items where title_key = $5 and created_at > now() - interval '14 days') then 'skipped' else 'new' end,
                case when exists (select 1 from public.news_items where title_key = $5 and created_at > now() - interval '14 days') then 'duplicate title' end
         on conflict (url_hash) do nothing
         returning status`,
        [r.source_id, r.url, r.url_hash, r.title.slice(0, 500), r.title_key, r.abstract.slice(0, 30_000), r.source_type, r.published_at, r.score]);
      if (res.rowCount) {
        inserted++;
        if (res.rows[0]?.status === "skipped") duplicates++;
      }
    }
    return { inserted, duplicates };
  }

  async claimNews(limit: number, minScore: number) {
    const { rows } = await this.pool.query<NewsItem>(
      `update public.news_items set status = 'queued'
        where id in (select id from public.news_items
                      where status = 'new' and score >= $2 and created_at > now() - interval '3 days'
                      order by score desc, created_at desc limit $1 for update skip locked)
        returning id, source_id, url, url_hash, title, title_key, abstract, source_type, published_at, score::float8 as score`,
      [limit, minScore]);
    return rows;
  }

  async setNewsStatus(id: string, status: string, note?: string) {
    await this.pool.query("update public.news_items set status = $2, note = $3 where id = $1", [id, status, note?.slice(0, 500) ?? null]);
  }

  async countReviewsToday(origin: string, tz: string) {
    const { rows } = await this.pool.query<{ c: number }>(
      "select count(*)::int as c from public.review_items where origin = $1 and created_at >= (date_trunc('day', now() at time zone $2) at time zone $2)",
      [origin, tz]);
    return rows[0]?.c ?? 0;
  }

  async insertReview(r: ReviewInsert) {
    const { rows } = await this.pool.query<{ id: string }>(
      `insert into public.review_items (kind, title, payload, origin, origin_id, checks, model, idempotency_key, channel, scheduled_for)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) on conflict (idempotency_key) do nothing returning id`,
      [r.kind, r.title.slice(0, 300), JSON.stringify(r.payload), r.origin, r.originId, JSON.stringify(r.checks), r.model, r.idempotencyKey, r.channel ?? null, r.scheduledFor ?? null]);
    return rows[0]?.id ?? null;
  }

  async autoPublish(id: string) {
    const { rows } = await this.pool.query<{ s: string }>("select public.agents_auto_publish($1) as s", [id]);
    return rows[0]?.s ?? "pending";
  }

  async claimPlans(limit: number) {
    const { rows } = await this.pool.query<Plan>(
      `update public.content_plans set status = 'generating', attempts = attempts + 1
        where id in (select id from public.content_plans where status = 'pending' order by created_at limit $1 for update skip locked)
        returning id, kind, title, input, target_lesson_id, attempts`,
      [limit]);
    return rows;
  }

  async finishPlan(id: string, status: string, error?: string) {
    await this.pool.query("update public.content_plans set status = $2, last_error = $3 where id = $1", [id, status, error?.slice(0, 2000) ?? null]);
  }

  async shortsSince(hours: number) {
    const { rows } = await this.pool.query<Short>(
      "select headline, summary, takeaway, tags, source_url, slug, published_at from public.ai_shorts where published_at > now() - make_interval(hours => $1) order by published_at desc limit 20",
      [hours]);
    return rows;
  }

  async pendingReviews() {
    const { rows } = await this.pool.query<{ c: number }>("select count(*)::int as c from public.review_items where status = 'pending'");
    return rows[0]?.c ?? 0;
  }

  /** Recover work stranded by a crash, and keep the free 500 MB database small. */
  async housekeeping(startup: boolean) {
    const q = async (sql: string) => (await this.pool.query(sql)).rowCount ?? 0;
    return {
      plansRequeued: await q("update public.content_plans set status = 'pending' where status = 'generating' and updated_at < now() - interval '30 minutes'"),
      briefsRequeued: await q("update public.marketing_briefs set status = 'pending' where status = 'generating' and updated_at < now() - interval '30 minutes'"),
      // Single worker replica: anything still "queued" at startup was stranded by the previous process.
      newsRequeued: startup ? await q("update public.news_items set status = 'new' where status = 'queued'") : 0,
      runsPruned: await q("delete from public.agent_runs where started_at < now() - interval '30 days'"),
      newsPruned: await q("delete from public.news_items where status in ('skipped', 'failed', 'new') and created_at < now() - interval '45 days'"),
    };
  }

  async ping() {
    return this.pool.query("select 1").then(() => true, () => false);
  }

  async shortsWithoutBrief(hours: number, limit: number) {
    const { rows } = await this.pool.query<PublishedShort>(
      `select s.id, s.headline, s.summary, s.takeaway, s.tags, s.source_url, s.slug, s.published_at from public.ai_shorts s
        where s.published_at > now() - make_interval(hours => $1)
          and not exists (select 1 from public.marketing_briefs b where b.source_ref = 'short:' || s.id::text)
        order by s.published_at desc limit $2`, [hours, limit]);
    return rows;
  }

  async activeCampaigns(weekStartIso: string) {
    const { rows } = await this.pool.query<Campaign>(
      `select c.id, c.name, c.goal, c.key_message, c.channels, c.posts_per_week,
              (select count(*)::int from public.marketing_briefs b where b.campaign_id = c.id and b.created_at >= $1::timestamptz) as briefs_this_week
         from public.marketing_campaigns c
        where c.status = 'active' and current_date between c.starts_on and c.ends_on
        order by c.created_at`, [weekStartIso]);
    return rows;
  }

  async insertBrief(b: BriefInsert) {
    const r = await this.pool.query(
      `insert into public.marketing_briefs (kind, topic, input, channels, campaign_id, source_ref) values ($1, $2, $3, $4, $5, $6)
       on conflict (source_ref) do nothing`,
      [b.kind, b.topic.slice(0, 300), JSON.stringify(b.input), b.channels, b.campaignId, b.sourceRef]);
    return (r.rowCount ?? 0) > 0;
  }

  async claimBriefs(limit: number) {
    const { rows } = await this.pool.query<Brief>(
      `update public.marketing_briefs set status = 'generating', attempts = attempts + 1
        where id in (select id from public.marketing_briefs where status = 'pending' order by created_at limit $1 for update skip locked)
        returning id, kind, topic, input, channels, campaign_id, attempts`, [limit]);
    return rows;
  }

  async finishBrief(id: string, status: string, error?: string) {
    await this.pool.query("update public.marketing_briefs set status = $2, last_error = $3 where id = $1", [id, status, error?.slice(0, 2000) ?? null]);
  }

  async takenSlots(channel: string) {
    const { rows } = await this.pool.query<{ t: Date }>(
      "select scheduled_for as t from public.review_items where channel = $1 and scheduled_for > now() and status in ('pending', 'approved', 'published')", [channel]);
    return rows.map((r) => r.t.getTime());
  }
}
