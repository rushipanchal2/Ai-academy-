import type { z } from "zod";
import { parseJsonReply, type ChatMessage } from "../hub.js";
import {
  ANGLES, blogIssues, blogMessages, BlogPost, Brand, brandIssues, isoWeek, istWeekday, Newsletter, newsletterMessages,
  nextSlot, packIssues, SocialPack, socialMessages, type BriefInput, type Channel,
} from "../marketing.js";
import { combine, critic } from "../review.js";
import type { Deps, Outcome } from "../runner.js";
import type { Brief, ReviewInsert, Settings } from "../store.js";

const SOCIAL: Channel[] = ["linkedin", "x", "instagram"];
const PER_RUN = 3;
export const MAX_ATTEMPTS = 3;

/**
 * marketing-plan (daily): turn fresh AI shorts, the week's news and active campaigns into briefs.
 * Deterministic: no LLM. Every brief has a source_ref, so re-running a day creates nothing new.
 */
export async function planMarketing(deps: Deps, settings: Settings): Promise<Outcome> {
  const now = deps.now?.() ?? Date.now();
  const site = deps.cfg.siteUrl.replace(/\/+$/, "");
  const brand = Brand.parse(settings.brand ?? {});
  let created = 0;

  if (settings.autoBriefs) {
    for (const s of await deps.store.shortsWithoutBrief(36, 2)) {
      if (await deps.store.insertBrief({
        kind: "social_pack", topic: s.headline, channels: ["linkedin", "x"], campaignId: null, sourceRef: `short:${s.id}`,
        input: { facts: `${s.headline}\n${s.summary}\nTakeaway: ${s.takeaway ?? ""}`, links: [`${site}/news/${s.slug}`, s.source_url], angle: ANGLES[created % ANGLES.length] },
      })) created++;
    }
    // Monday: one SEO post from the week's shorts.
    if (istWeekday(now) === 1) {
      const week = await deps.store.shortsSince(24 * 7);
      if (week.length >= 3 && await deps.store.insertBrief({
        kind: "blog_post", topic: `This week in AI engineering: ${week[0]!.headline}`, channels: ["blog"], campaignId: null, sourceRef: `blog:${isoWeek(now)}`,
        input: { items: week.slice(0, 6).map((s) => ({ headline: s.headline, summary: s.summary, url: s.source_url })), facts: week.slice(0, 6).map((s) => `${s.headline}: ${s.summary}`).join("\n"), links: [`${site}/news`, ...(brand.cta_url ? [brand.cta_url] : []), ...week.slice(0, 6).map((s) => s.source_url)] },
      })) created++;
    }
  }

  // Campaigns: spread posts_per_week over the week (at most one social brief per campaign per day).
  const weekday = istWeekday(now);
  const mondayIst = new Date(now - ((weekday + 6) % 7) * 86_400_000);
  const weekStart = `${mondayIst.toISOString().slice(0, 10)}T00:00:00+05:30`;
  for (const c of await deps.store.activeCampaigns(weekStart)) {
    const links = brand.cta_url ? [brand.cta_url] : [];
    const base = { goal: c.goal, keyMessage: c.key_message ?? undefined, facts: [c.goal, c.key_message].filter(Boolean).join("\n"), links };
    const social = c.channels.filter((ch) => SOCIAL.includes(ch as Channel));
    const daysLeft = 7 - ((weekday + 6) % 7);
    const due = Math.ceil((c.posts_per_week - c.briefs_this_week) / daysLeft);
    if (social.length && due > 0) {
      if (await deps.store.insertBrief({ kind: "social_pack", topic: c.name, channels: social, campaignId: c.id, sourceRef: `campaign:${c.id}:${new Date(now).toISOString().slice(0, 10)}`, input: { ...base, angle: ANGLES[c.briefs_this_week % ANGLES.length] } })) created++;
    }
    if (c.channels.includes("blog") && weekday === 1 && await deps.store.insertBrief({ kind: "blog_post", topic: c.name, channels: ["blog"], campaignId: c.id, sourceRef: `campaign-blog:${c.id}:${isoWeek(now)}`, input: base })) created++;
    if (c.channels.includes("email") && weekday === 4 && await deps.store.insertBrief({ kind: "newsletter", topic: c.name, channels: ["email"], campaignId: c.id, sourceRef: `campaign-email:${c.id}:${isoWeek(now)}`, input: base })) created++;
  }
  return { status: "succeeded", stats: { created } };
}

type Gen<T> = { ok: true; value: T; model: string | null; issues: string[] } | { ok: false; retryable: boolean; error: string };

/** LLM call with our own Zod contract + deterministic checks and one repair turn (hub content tasks don't cover marketing). */
async function generate<S extends z.ZodType>(deps: Deps, messages: ChatMessage[], schema: S, checks: (v: z.output<S>) => string[], maxTokens: number): Promise<Gen<z.output<S>>> {
  const msgs = [...messages];
  let last: Gen<z.output<S>> = { ok: false, retryable: false, error: "no attempt" };
  for (let round = 0; round < 2; round++) {
    const r = await deps.hub.chatMessages("tier-content", msgs, maxTokens, round === 0 ? 0.6 : 0.3);
    if (!r.ok) return { ok: false, retryable: r.retryable, error: `hub ${r.status}: ${r.error}` };
    let issues: string[];
    try {
      const parsed = schema.safeParse(parseJsonReply(r.content));
      if (parsed.success) {
        issues = checks(parsed.data);
        last = { ok: true, value: parsed.data, model: r.model, issues };
        if (issues.length === 0) return last;
      } else issues = parsed.error.issues.slice(0, 10).map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`);
    } catch (e) {
      issues = [`not valid JSON: ${String(e).slice(0, 120)}`];
    }
    if (!last.ok) last = { ok: false, retryable: false, error: issues.join("; ") };
    msgs.push({ role: "assistant", content: r.content.slice(0, 20_000) }, { role: "user", content: `Fix these problems and return the full JSON object only:\n- ${issues.join("\n- ")}` });
  }
  return last; // a parsed draft with remaining issues still goes to review, flagged
}

const CHANNEL_LABEL: Record<string, string> = { linkedin: "LinkedIn", x: "X", instagram: "Instagram carousel", blog: "Blog", email: "Newsletter" };

/** marketing-draft: briefs -> tier-content drafts -> brand checks + critic -> review queue with a calendar slot. */
export async function draftMarketing(deps: Deps, settings: Settings): Promise<Outcome> {
  const remaining = settings.marketingDailyCap - (await deps.store.countReviewsToday("marketing", deps.cfg.tz));
  if (remaining <= 0) return { status: "skipped", stats: { reason: "daily cap reached" } };
  if ((await deps.hub.aliasUsable("tier-content")) === false) return { status: "skipped", stats: { reason: "tier-content has no healthy route (quota/circuits)" } };
  const brand = Brand.parse(settings.brand ?? {});
  const now = deps.now?.() ?? Date.now();
  const briefs = await deps.store.claimBriefs(Math.min(PER_RUN, Math.ceil(remaining / 3)));
  let drafts = 0, failed = 0, requeued = 0;
  let stop: string | null = null;

  for (const b of briefs) {
    if (stop) { await deps.store.finishBrief(b.id, "pending"); continue; }
    const input = b.input as BriefInput;
    const facts = [input.facts ?? "", ...(input.items ?? []).map((x) => `${x.headline} ${x.summary}`), b.topic].join("\n");
    const allowed = [...(input.links ?? []), ...(brand.cta_url ? [brand.cta_url] : [])];
    const out = await draftBrief(deps, b, brand, input, facts, allowed);
    if (!out.ok) {
      if (out.retryable) { stop = out.error; await deps.store.finishBrief(b.id, b.attempts < MAX_ATTEMPTS ? "pending" : "failed", out.error); if (b.attempts < MAX_ATTEMPTS) requeued++; else failed++; }
      else { await deps.store.finishBrief(b.id, "failed", out.error); failed++; await deps.alert("marketing draft failed", `"${b.topic}": ${out.error}`); }
      continue;
    }
    for (const item of out.items) {
      const channel = item.channel as Channel;
      const taken = new Set(await deps.store.takenSlots(channel));
      const scheduledFor = nextSlot(channel, now, taken);
      await deps.store.insertReview({ ...item, scheduledFor, idempotencyKey: `mkt:${b.id}:${b.attempts}:${channel}` });
      drafts++;
    }
    await deps.store.finishBrief(b.id, "drafted");
  }
  return { status: "succeeded", stats: { briefs: briefs.length, drafts, failed, requeued, stop } };
}

type Item = Omit<ReviewInsert, "idempotencyKey" | "scheduledFor">;

async function draftBrief(deps: Deps, b: Brief, brand: Brand, input: BriefInput, facts: string, allowed: string[]): Promise<{ ok: true; items: Item[] } | { ok: false; retryable: boolean; error: string }> {
  const base = { origin: "marketing" as const, originId: b.id };
  const meta = { briefId: b.id, topic: b.topic, campaignId: b.campaign_id };

  if (b.kind === "social_pack") {
    const channels = b.channels.filter((c) => SOCIAL.includes(c as Channel)) as Channel[];
    const g = await generate(deps, socialMessages(brand, b.topic, input, channels), SocialPack,
      (p) => [...packIssues(p, channels), ...brandIssues(JSON.stringify(p), brand, facts, allowed)], 4000);
    if (!g.ok) return g;
    const c = await critic(deps.hub, `Judge these social posts for "${brand.name}": factual accuracy against the brief, on-brand voice (${brand.voice.join("; ")}), no hype, no invented claims.`, JSON.stringify(g.value), facts);
    const checks = { ...combine(g.issues, c) };
    const items: Item[] = [];
    if (g.value.linkedin && channels.includes("linkedin")) items.push({ ...base, kind: "social_post", channel: "linkedin", title: `${CHANNEL_LABEL.linkedin}: ${b.topic}`, model: g.model, checks, payload: { ...meta, channel: "linkedin", text: `${g.value.linkedin.text}\n\n${g.value.linkedin.hashtags.join(" ")}`.trim() } });
    if (g.value.x && channels.includes("x")) items.push({ ...base, kind: "social_post", channel: "x", title: `${CHANNEL_LABEL.x}: ${b.topic}`, model: g.model, checks, payload: { ...meta, channel: "x", posts: g.value.x.posts, text: g.value.x.posts.map((p, i) => (g.value.x!.posts.length > 1 ? `${i + 1}/ ${p}` : p)).join("\n\n") } });
    if (g.value.instagram && channels.includes("instagram")) items.push({ ...base, kind: "social_post", channel: "instagram", title: `${CHANNEL_LABEL.instagram}: ${b.topic}`, model: g.model, checks, payload: { ...meta, channel: "instagram", slides: g.value.instagram.slides, caption: g.value.instagram.caption, hashtags: g.value.instagram.hashtags, text: `${g.value.instagram.slides.map((s, i) => `[${i + 1}] ${s.title}\n${s.body}`).join("\n\n")}\n\nCaption:\n${g.value.instagram.caption}\n${g.value.instagram.hashtags.join(" ")}` } });
    return items.length ? { ok: true, items } : { ok: false, retryable: false, error: "model returned no requested channel" };
  }

  if (b.kind === "blog_post") {
    const g = await generate(deps, blogMessages(brand, b.topic, input), BlogPost, (p) => [...blogIssues(p), ...brandIssues(p.markdown, brand, facts, allowed)], 6000);
    if (!g.ok) return g;
    const c = await critic(deps.hub, `Judge this SEO blog post for "${brand.name}": factual accuracy against the brief, technical correctness for engineers, on-brand voice, no hype.`, `${g.value.title}\n\n${g.value.markdown}`, facts);
    return { ok: true, items: [{ ...base, kind: "blog_post", channel: "blog", title: `${CHANNEL_LABEL.blog}: ${g.value.title}`, model: g.model, checks: { ...combine(g.issues, c) }, payload: { ...meta, channel: "blog", ...g.value, text: g.value.markdown } }] };
  }

  const g = await generate(deps, newsletterMessages(brand, b.topic, input), Newsletter, (p) => brandIssues(`${p.subject} ${p.markdown}`, brand, facts, allowed), 3000);
  if (!g.ok) return g;
  const c = await critic(deps.hub, `Judge this newsletter for "${brand.name}": accuracy against the brief, one clear CTA, on-brand voice, no hype.`, `${g.value.subject}\n\n${g.value.markdown}`, facts);
  return { ok: true, items: [{ ...base, kind: "newsletter", channel: "email", title: `${CHANNEL_LABEL.email}: ${g.value.subject}`, model: g.model, checks: { ...combine(g.issues, c) }, payload: { ...meta, channel: "email", ...g.value } }] };
}
