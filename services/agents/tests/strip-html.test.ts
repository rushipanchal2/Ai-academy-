import { describe, expect, it } from "vitest";
import { stripHtml } from "../src/feeds.js";

describe("stripHtml hardening", () => {
  it("removes script/style blocks with sloppy end tags", () => {
    expect(stripHtml("a<script>x()</script >b")).toBe("a b");
    expect(stripHtml("a<STYLE type=x>p{}</style foo>b")).toBe("a b");
  });
  it("decodes entities once (no double unescaping)", () => {
    expect(stripHtml("&amp;lt;b&amp;gt; &lt;i&gt; &quot;q&quot; &#39;s&#39;")).toBe("&lt;b&gt; <i> \"q\" 's'");
  });
});
