import { createHash } from "node:crypto";
import { XMLParser } from "fast-xml-parser";

/** Feed parsing, URL canonicalisation, dedupe keys and scoring. Pure functions: no I/O, fully unit-tested. */

export type FeedEntry = { url: string; title: string; abstract: string; publishedAt: Date | null; upvotes?: number };

const xml = new XMLParser({
  ignoreAttributes: false, attributeNamePrefix: "@", textNodeName: "#text",
  processEntities: true, htmlEntities: true,
  // Hardening: feeds are untrusted. No DOCTYPE entity expansion beyond the built-ins.
  ignoreDeclaration: true, ignorePiTags: true,
});

const text = (v: unknown): string => {
  if (v == null) return "";
  if (typeof v === "string" || typeof v === "number") return String(v);
  if (Array.isArray(v)) return text(v[0]);
  if (typeof v === "object") return text((v as Record<string, unknown>)["#text"]);
  return "";
};
const arr = <T,>(v: T | T[] | undefined): T[] => (v == null ? [] : Array.isArray(v) ? v : [v]);

const ENTITIES: Record<string, string> = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" };

/**
 * Feed HTML -> plain text (stored and fed to LLM prompts; never rendered as HTML).
 * Script/style end tags tolerate whitespace and junk (`</script >`, `</script foo>`); entities are decoded in ONE
 * pass so `&amp;lt;` becomes `&lt;`, not `<` (no double unescaping).
 */
export function stripHtml(s: string): string {
  return s
    .replace(/<(script|style)\b[\s\S]*?<\/\1\b[^>]*>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&(nbsp|amp|lt|gt|quot|#39);/g, (_, e: string) => ENTITIES[e] ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

const date = (s: string): Date | null => {
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
};

/** RSS 2.0, RSS 1.0 (RDF) and Atom. arXiv "replace" announcements (new versions of old papers) are dropped. */
export function parseFeed(body: string): FeedEntry[] {
  const doc = xml.parse(body) as Record<string, any>;
  const out: FeedEntry[] = [];
  const rssItems = arr(doc.rss?.channel?.item).concat(arr(doc["rdf:RDF"]?.item));
  for (const it of rssItems) {
    let abstract = stripHtml(text(it.description) || text(it["content:encoded"]));
    if (/Announce Type:\s*(replace|replace-cross)\b/i.test(abstract)) continue;
    abstract = abstract.replace(/^arXiv:\S+\s+Announce Type:\s*\S+\s+Abstract:\s*/i, "");
    const link = text(it.link) || text(it.guid);
    if (!link) continue;
    out.push({ url: link.trim(), title: stripHtml(text(it.title)), abstract, publishedAt: date(text(it.pubDate) || text(it["dc:date"])) });
  }
  for (const e of arr(doc.feed?.entry)) {
    const links = arr(e.link) as Array<Record<string, string>>;
    const href = (links.find((l) => !l["@rel"] || l["@rel"] === "alternate") ?? links[0])?.["@href"] ?? "";
    if (!href) continue;
    out.push({
      url: href.trim(), title: stripHtml(text(e.title)),
      abstract: stripHtml(text(e.summary) || text(e.content)),
      publishedAt: date(text(e.published) || text(e.updated)),
    });
  }
  return out;
}

/** https://huggingface.co/api/daily_papers -> entries pointing at arXiv. */
export function parseHfDailyPapers(json: unknown): FeedEntry[] {
  if (!Array.isArray(json)) return [];
  const out: FeedEntry[] = [];
  for (const row of json as Array<Record<string, any>>) {
    const p = row.paper ?? row;
    const id = typeof p.id === "string" ? p.id : "";
    if (!/^\d{4}\.\d{4,5}$/.test(id)) continue;
    out.push({
      url: `https://arxiv.org/abs/${id}`,
      title: String(p.title ?? row.title ?? "").replace(/\s+/g, " ").trim(),
      abstract: String(p.summary ?? "").replace(/\s+/g, " ").trim(),
      publishedAt: date(String(p.publishedAt ?? row.publishedAt ?? "")),
      upvotes: typeof p.upvotes === "number" ? p.upvotes : undefined,
    });
  }
  return out;
}

/** Same story, same key: lowercase host, no tracking params/fragment/trailing slash, arXiv pdf/vN -> abs. */
export function canonicalUrl(raw: string): string | null {
  let u: URL;
  try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  u.hash = "";
  u.hostname = u.hostname.toLowerCase().replace(/^www\./, "");
  for (const k of [...u.searchParams.keys()]) if (/^(utm_|ref$|source$|fbclid$|gclid$)/i.test(k)) u.searchParams.delete(k);
  if (u.hostname === "arxiv.org" || u.hostname === "export.arxiv.org") {
    u.hostname = "arxiv.org";
    u.protocol = "https:";
    const m = u.pathname.match(/^\/(?:abs|pdf|html)\/(\d{4}\.\d{4,5})(?:v\d+)?(?:\.pdf)?\/?$/);
    if (m) u.pathname = `/abs/${m[1]}`;
  }
  if (u.pathname.length > 1) u.pathname = u.pathname.replace(/\/+$/, "");
  return u.toString();
}

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/** Near-duplicate titles across sources ("GPT-5 is here" vs "GPT 5 is here!") share a key. */
export function titleKey(title: string): string {
  return title.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, " ").trim().slice(0, 200);
}

const TOPICS = [
  /\bllms?\b|large language model/, /\bagent(s|ic)?\b/, /\brag\b|retrieval/, /fine-?tun/, /inference|serving|latency/,
  /quantiz/, /open[- ](source|weight)/, /benchmark|\beval(uation)?s?\b/, /reasoning/, /tool[- ]use|function call/,
  /multimodal|vision-language|\bvlm\b/, /small language model|\bslms?\b/, /distill/, /prompt/, /context (window|length)/,
  /mixture[- ]of[- ]experts|\bmoe\b/, /safety|alignment|jailbreak/, /embedding/, /speech|\btts\b|\basr\b/, /code (generation|model)/,
];
const BASE: Record<string, number> = { paper: 0.35, release: 0.5, university_lab: 0.45, professor_post: 0.4, youtube: 0.3, blog: 0.35 };

/** Deterministic relevance score in [0, 1]. Only items above the threshold reach an LLM (saves free quota). */
export function scoreEntry(e: FeedEntry, sourceType: string, now = Date.now()): number {
  let s = BASE[sourceType] ?? 0.35;
  if (e.publishedAt) {
    const ageH = (now - e.publishedAt.getTime()) / 3_600_000;
    if (ageH <= 48) s += 0.2;
    else if (ageH <= 24 * 7) s += 0.1;
    else s -= 0.3;
  }
  const hay = `${e.title} ${e.abstract}`.toLowerCase();
  const hits = TOPICS.filter((re) => re.test(hay)).length;
  s += Math.min(hits * 0.06, 0.3);
  if (e.upvotes) s += Math.min(e.upvotes / 50, 0.3);
  if (e.abstract.length < 200) s -= 0.15; // too little to summarise faithfully
  return Math.max(0, Math.min(1, Math.round(s * 1000) / 1000));
}
