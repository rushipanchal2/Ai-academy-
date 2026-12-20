import { describe, expect, it } from "vitest";
import { canonicalUrl, parseFeed, parseHfDailyPapers, scoreEntry, titleKey } from "../src/feeds.js";

const ARXIV_RSS = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel><title>cs.CL updates</title>
<item><title>Tiny Reasoners: Distilling Chain-of-Thought into 1B Models</title><link>https://arxiv.org/abs/2612.01234</link>
<description>arXiv:2612.01234v1 Announce Type: new 
Abstract: We distill &lt;b&gt;reasoning&lt;/b&gt; from a 70B teacher into a 1B student &amp; keep 92% of GSM8K accuracy.</description>
<pubDate>Fri, 18 Dec 2026 00:00:00 -0500</pubDate></item>
<item><title>Old paper, new version</title><link>https://arxiv.org/abs/2401.00001</link>
<description>arXiv:2401.00001v3 Announce Type: replace Abstract: updated</description></item>
</channel></rss>`;

const ATOM = `<?xml version="1.0" encoding="utf-8"?><feed xmlns="http://www.w3.org/2005/Atom">
<entry><title>Release notes: open-weight model</title><link href="https://example.com/post?utm_source=x" rel="alternate"/>
<updated>2026-12-18T10:00:00Z</updated><summary type="html">&lt;p&gt;We release an open-weight LLM.&lt;/p&gt;</summary></entry></feed>`;

describe("parseFeed", () => {
  it("parses arXiv RSS, strips the announce prefix and HTML, drops replacements", () => {
    const e = parseFeed(ARXIV_RSS);
    expect(e).toHaveLength(1);
    expect(e[0]!.title).toBe("Tiny Reasoners: Distilling Chain-of-Thought into 1B Models");
    expect(e[0]!.abstract).toBe("We distill reasoning from a 70B teacher into a 1B student & keep 92% of GSM8K accuracy.");
    expect(e[0]!.publishedAt?.toISOString()).toBe("2026-12-18T05:00:00.000Z");
  });
  it("parses Atom with alternate links", () => {
    const e = parseFeed(ATOM);
    expect(e[0]).toMatchObject({ url: "https://example.com/post?utm_source=x", abstract: "We release an open-weight LLM." });
  });
  it("ignores garbage", () => {
    expect(parseFeed("<html><body>nope</body></html>")).toEqual([]);
  });
});

describe("parseHfDailyPapers", () => {
  it("maps to arXiv abs URLs and keeps upvotes", () => {
    const e = parseHfDailyPapers([{ paper: { id: "2612.05555", title: "A\n paper", summary: "S", upvotes: 40, publishedAt: "2026-12-18T00:00:00Z" } }, { paper: { id: "bad" } }]);
    expect(e).toEqual([{ url: "https://arxiv.org/abs/2612.05555", title: "A paper", abstract: "S", publishedAt: new Date("2026-12-18T00:00:00Z"), upvotes: 40 }]);
  });
});

describe("canonicalUrl", () => {
  it.each([
    ["https://arxiv.org/pdf/2612.01234v2", "https://arxiv.org/abs/2612.01234"],
    ["http://export.arxiv.org/abs/2612.01234v1", "https://arxiv.org/abs/2612.01234"],
    ["https://WWW.Example.com/a/?utm_source=x&id=3#frag", "https://example.com/a?id=3"],
    ["javascript:alert(1)", null],
    ["not a url", null],
  ])("%s -> %s", (a, b) => expect(canonicalUrl(a)).toBe(b));
});

describe("titleKey + scoreEntry", () => {
  it("collapses punctuation and case", () => {
    expect(titleKey("GPT-5 is here!")).toBe(titleKey("gpt 5 is  HERE"));
  });
  it("ranks a fresh, on-topic, upvoted paper above a stale off-topic post", () => {
    const now = Date.parse("2026-12-19T00:00:00Z");
    const abstract = "We study retrieval augmented generation and agents with tool use, with benchmarks on reasoning. ".repeat(3);
    const hot = scoreEntry({ url: "u", title: "Agentic RAG", abstract, publishedAt: new Date(now - 3_600_000), upvotes: 60 }, "paper", now);
    const cold = scoreEntry({ url: "u", title: "Our offsite", abstract: "We went hiking.", publishedAt: new Date(now - 30 * 86_400_000) }, "blog", now);
    expect(hot).toBeGreaterThanOrEqual(0.6);
    expect(cold).toBeLessThan(0.2);
    expect(hot).toBeLessThanOrEqual(1);
  });
});
