import { canonicalUrl, parseFeed, parseHfDailyPapers, scoreEntry, sha256, titleKey, type FeedEntry } from "../feeds.js";
import { combine, critic, ShortOutput, shortDeterministic } from "../review.js";
import type { Deps, Outcome } from "../runner.js";
import type { NewsRow, Settings, Source } from "../store.js";

export const NEWS_MIN_SCORE = 0.6;
const MAX_FEED_BYTES = 3_000_000;
const PER_RUN = 5;

async function fetchSource(deps: Deps, s: Source): Promise<{ status: number; entries: FeedEntry[] }> {
  const res = await deps.fetchImpl(s.url, {
    headers: { "user-agent": deps.cfg.userAgent, accept: s.kind === "hf_daily_papers" ? "application/json" : "application/rss+xml, application/atom+xml, application/xml;q=0.9, */*;q=0.5" },
    redirect: "follow",
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) return { status: res.status, entries: [] };
  const body = await res.text();
  if (body.length > MAX_FEED_BYTES) throw new Error(`feed larger than ${MAX_FEED_BYTES} bytes`);
  const entries = s.kind === "hf_daily_papers" ? parseHfDailyPapers(JSON.parse(body)) : parseFeed(body);
  return { status: res.status, entries };
}

/** Pull every enabled source, canonicalise + dedupe, score deterministically. No LLM calls here. */
export async function fetchNews(deps: Deps): Promise<Outcome> {
  const sources = await deps.store.enabledSources();
  const now = deps.now?.() ?? Date.now();
  let seen = 0, inserted = 0, duplicates = 0;
  const errors: string[] = [];
  for (const s of sources) {
    try {
      const { status, entries } = await fetchSource(deps, s);
      if (status >= 400) {
        errors.push(`${s.name}: HTTP ${status}`);
        await deps.store.markSource(s.id, status, `HTTP ${status}`);
        continue;
      }
      const rows: NewsRow[] = [];
      for (const e of entries.slice(0, s.max_items)) {
        const url = canonicalUrl(e.url);
        if (!url || !e.title) continue;
        rows.push({
          source_id: s.id, url, url_hash: sha256(url), title: e.title, title_key: titleKey(e.title), abstract: e.abstract,
          source_type: s.source_type, published_at: e.publishedAt, score: scoreEntry(e, s.source_type, now),
        });
      }
      seen += rows.length;
      const r = await deps.store.insertNews(rows);
      inserted += r.inserted;
      duplicates += r.duplicates;
      await deps.store.markSource(s.id, status, null);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      errors.push(`${s.name}: ${msg}`);
      await deps.store.markSource(s.id, 0, msg);
    }
  }
  if (sources.length > 0 && errors.length === sources.length) throw new Error(`every source failed: ${errors.slice(0, 3).join("; ")}`);
  return { status: "succeeded", stats: { sources: sources.length, seen, inserted, duplicates, errors } };
}

/** Top-scored new items -> hub short_card -> checks -> review queue (or auto-publish if the admin enabled it). */
export async function draftNews(deps: Deps, settings: Settings): Promise<Outcome> {
  if (settings.newsGate === "off") return { status: "skipped", stats: { reason: "news.gate=off" } };
  const remaining = settings.newsDailyCap - (await deps.store.countReviewsToday("news", deps.cfg.tz));
  if (remaining <= 0) return { status: "skipped", stats: { reason: "daily cap reached" } };
  if ((await deps.hub.aliasUsable("tier-content")) === false) return { status: "skipped", stats: { reason: "tier-content has no healthy route (quota/circuits)" } };

  const items = await deps.store.claimNews(Math.min(remaining, PER_RUN), NEWS_MIN_SCORE);
  let drafted = 0, published = 0, failed = 0, skipped = 0;
  let stopReason: string | null = null;
  for (const item of items) {
    if (stopReason) { await deps.store.setNewsStatus(item.id, "new"); continue; }
    if ((item.abstract ?? "").length < 200) { await deps.store.setNewsStatus(item.id, "skipped", "too little source text"); skipped++; continue; }
    const key = `short:${item.url_hash.slice(0, 40)}`;
    const r = await deps.hub.content("short_card", { sourceUrl: item.url, title: item.title.slice(0, 300), text: item.abstract.slice(0, 30_000), sourceType: item.source_type }, key);
    if (!r.ok) {
      if (r.retryable) { stopReason = `hub ${r.status}: ${r.error}`; await deps.store.setNewsStatus(item.id, "new"); }
      else { await deps.store.setNewsStatus(item.id, "failed", r.error); failed++; }
      continue;
    }
    const parsed = ShortOutput.safeParse(r.output);
    if (!parsed.success) { await deps.store.setNewsStatus(item.id, "failed", "hub output failed the short schema"); failed++; continue; }
    const o = parsed.data;
    const c = await critic(deps.hub, "Check this AI news short (headline, summary, takeaway, report) against its source. Penalise any claim, number or name not in the source.",
      JSON.stringify(o), `${item.title}\n\n${item.abstract}`);
    const checks = combine(shortDeterministic(o, `${item.title} ${item.abstract}`), c);
    const id = await deps.store.insertReview({
      kind: "short_card", title: o.short.headline, origin: "news", originId: item.id, model: r.model, idempotencyKey: key,
      payload: { ...o, sourceUrl: item.url, sourceTitle: item.title, sourceType: item.source_type, score: item.score },
      checks: { ...checks },
    });
    await deps.store.setNewsStatus(item.id, "drafted");
    drafted++;
    if (id && settings.newsGate === "auto" && (await deps.store.autoPublish(id)) === "published") published++;
  }
  return { status: "succeeded", stats: { claimed: items.length, drafted, published, failed, skipped, stopReason } };
}

const dayIn = (tz: string, d = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const dayLabel = (tz: string, d = new Date()) => new Intl.DateTimeFormat("en-IN", { timeZone: tz, day: "numeric", month: "short" }).format(d);

/** Daily digest DRAFT for the newsletter queue. Deterministic (no LLM); sending stays a human action. */
export async function buildDigest(deps: Deps, settings: Settings): Promise<Outcome> {
  if (!settings.digestEnabled) return { status: "skipped", stats: { reason: "digest.enabled=false" } };
  const shorts = await deps.store.shortsSince(24);
  if (shorts.length < 3) return { status: "skipped", stats: { reason: `only ${shorts.length} shorts in 24h` } };
  const now = new Date(deps.now?.() ?? Date.now());
  const top = shorts.slice(0, 8);
  const site = deps.cfg.siteUrl.replace(/\/+$/, "");
  const subject = `AI Shorts, ${dayLabel(deps.cfg.tz, now)}: ${top[0]!.headline}`.slice(0, 150);
  const markdown = [
    `# AI Shorts · ${dayLabel(deps.cfg.tz, now)}`,
    `${top.length} things worth knowing in AI today, in under three minutes.`,
    ...top.map((s) => `## ${s.headline}\n${s.summary}\n\n**Takeaway:** ${s.takeaway ?? ""}\n\n[Source](${s.source_url}) · [Read on AI Academy](${site}/news/${s.slug})`),
    `---\nYou get this because you subscribed to AI Shorts. Unsubscribe any time.`,
  ].join("\n\n");
  const id = await deps.store.insertReview({
    kind: "newsletter", title: subject, origin: "digest", originId: null, model: null, idempotencyKey: `digest:${dayIn(deps.cfg.tz, now)}`,
    payload: { subject, preheader: top.slice(1, 3).map((s) => s.headline).join(" · ").slice(0, 140), markdown, items: top.map((s) => s.slug), channel: "email" },
    checks: { passed: true, score: null, issues: [], critic: null, deterministic: [] },
  });
  return { status: id ? "succeeded" : "skipped", stats: id ? { items: top.length } : { reason: "digest already drafted today" } };
}
