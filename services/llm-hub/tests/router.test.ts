import { describe, expect, it } from "vitest";
import { Router, type RouteCtx } from "../src/router.js";
import { completion, fakeFetch, MemStore, testCatalog } from "./helpers.js";

const ctx: RouteCtx = { sensitive: false, allowEvalTerms: false, allowPaid: false };
const req = { model: "tier-free", messages: [{ role: "user" as const, content: "hi" }] };
const mk = (script: Parameters<typeof fakeFetch>[0], opts: { now?: () => number } = {}) => {
  const ff = fakeFetch(script);
  const store = new MemStore();
  const router = new Router(testCatalog(), store, { fetch: ff.fetch, sleep: async () => {}, ...opts });
  return { router, store, calls: ff.calls };
};

describe("candidate planning", () => {
  it("skips unconfigured providers, evaluation terms and paid routes by policy", () => {
    const { router } = mk({});
    const p = router.plan("tier-free", ctx, 100);
    expect(p.order.map((t) => t.id)).toEqual(["freea/m1", "freeb/m2", "local/m5"]);
    expect(p.skipped).toEqual(expect.arrayContaining([{ target: "evalp/m3", reason: "evaluation_terms" }, { target: "paid/m4", reason: "budget" }]));
    expect(router.plan("tier-free", { ...ctx, allowEvalTerms: true, allowPaid: true }, 100).order.map((t) => t.id))
      .toEqual(["freea/m1", "freeb/m2", "evalp/m3", "paid/m4", "local/m5"]);
  });
  it("sensitive requests never reach providers that train on data", () => {
    const { router } = mk({});
    const ids = router.plan("tier-free", { ...ctx, sensitive: true, allowPaid: true, allowEvalTerms: true }, 100).order.map((t) => t.id);
    expect(ids).toEqual(["freeb/m2", "paid/m4", "local/m5"]);
  });
  it("headroom strategy prefers the provider with more quota left", () => {
    const { router } = mk({});
    const [b, a] = [router.catalog.targets.get("freeb/m2")!, router.catalog.targets.get("freea/m1")!];
    expect(router.plan("tier-head", ctx, 10).order[0]!.id).toBe("freeb/m2");
    router.quotas.reserve(b, 10); // freeb pool: 1 of 4 RPD used -> 50% room after the next one
    expect(router.plan("tier-head", ctx, 10).order.map((t) => t.id)).toEqual(["freea/m1", "freeb/m2"]);
    for (let i = 0; i < 3; i++) router.quotas.reserve(b, 10); // pool exhausted
    expect(router.plan("tier-head", ctx, 10).order.map((t) => t.id)).toEqual(["freea/m1"]);
    void a;
  });
});

describe("failover", () => {
  it("fails over immediately on 429 and opens the breaker with Retry-After", async () => {
    const { router, calls, store } = mk({ "a.test": [{ status: 429, body: "slow down", headers: { "retry-after": "30" } }], "b.test": [{ status: 200, body: completion("ok") }] });
    const r = await router.chat("tier-free", req, ctx);
    expect(r.ok && r.target.id).toBe("freeb/m2");
    expect(r.ok && r.fallback).toBe(true);
    expect(calls.map((c) => c.host)).toEqual(["a.test", "b.test"]); // no in-place retry on 429
    expect(router.breakers.get("freea/m1").state).toBe("open");
    expect(store.outcomes.find((o) => o.targetId === "freea/m1")?.cooldownSec).toBe(30);
    // next request skips the cooling route without calling it
    await router.chat("tier-free", req, ctx);
    expect(calls.filter((c) => c.host === "a.test")).toHaveLength(1);
  });
  it("retries a 5xx once in place, then moves on", async () => {
    const { router, calls } = mk({ "a.test": [{ status: 502 }, { status: 503 }], "b.test": [{ status: 200, body: completion("ok") }] });
    const r = await router.chat("tier-free", req, ctx);
    expect(r.ok).toBe(true);
    expect(calls.map((c) => c.host)).toEqual(["a.test", "a.test", "b.test"]);
  });
  it("network errors count as 502 and trip the breaker after 3 consecutive failures", async () => {
    const { router } = mk({ "a.test": [new Error("ECONNRESET")], "b.test": [{ status: 200, body: completion("ok") }] });
    await router.chat("tier-free", req, ctx);
    expect(router.breakers.get("freea/m1").state).toBe("closed");
    await router.chat("tier-free", req, ctx);
    expect(router.breakers.get("freea/m1").state).toBe("open");
  });
  it("tier-private returns 503 instead of leaking to free tiers when local and paid are down", async () => {
    const { router, calls } = mk({ "local.test:11434": [new Error("ECONNREFUSED")], "p.test": [{ status: 529 }] });
    const r = await router.chat("tier-private", { ...req, model: "tier-private" }, { sensitive: true, allowEvalTerms: false, allowPaid: true });
    expect(r.ok).toBe(false);
    expect(calls.every((c) => ["local.test:11434", "p.test"].includes(c.host))).toBe(true);
  });
  it("returns 503 with Retry-After when every route is cooling down", async () => {
    const { router } = mk({});
    for (const id of ["freea/m1", "freeb/m2", "local/m5"]) router.breakers.failure(id, 429, 45);
    const r = await router.chat("tier-free", req, ctx);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.status).toBe(503);
      expect(r.retryAfterSec).toBeGreaterThan(40);
    }
  });
  it("a request-shaped 400/413 tries the next provider without tripping the breaker", async () => {
    const { router } = mk({ "a.test": [{ status: 413, body: "context too long" }], "b.test": [{ status: 200, body: completion("ok") }] });
    const r = await router.chat("tier-free", req, ctx);
    expect(r.ok && r.target.id).toBe("freeb/m2");
    expect(router.breakers.get("freea/m1").failures).toBe(0);
  });
  it("upstream auth failures surface as 502, not as a client 401", async () => {
    const { router } = mk({ "a.test": [{ status: 401 }], "b.test": [{ status: 401 }], "local.test:11434": [{ status: 401 }] });
    const r = await router.chat("tier-free", req, ctx);
    expect(!r.ok && r.status).toBe(502);
  });
});

describe("protocol adapters", () => {
  it("translates OpenAI chat to Anthropic messages and back", async () => {
    const { router, calls } = mk({ "p.test": [{ status: 200, body: { id: "msg_1", content: [{ type: "text", text: "{\"a\":1}" }], stop_reason: "end_turn", usage: { input_tokens: 7, output_tokens: 3 } } }] });
    const r = await router.chatTarget("paid/m4", { model: "x", messages: [{ role: "system", content: "be brief" }, { role: "user", content: "hi" }], response_format: { type: "json_object" }, max_tokens: 50 });
    expect(r.ok).toBe(true);
    const sent = calls[0]!;
    expect(sent.url).toBe("https://p.test/v1/messages");
    expect(sent.headers["x-api-key"]).toBe("p");
    expect(sent.body.system).toContain("be brief");
    expect(sent.body.system).toContain("JSON");
    expect(sent.body.messages).toEqual([{ role: "user", content: "hi" }]);
    if (r.ok && "json" in r.result) {
      expect((r.result.json.choices as Array<{ message: { content: string } }>)[0]!.message.content).toBe("{\"a\":1}");
      expect(r.result.usage).toEqual({ prompt_tokens: 7, completion_tokens: 3 });
    }
  });
  it("drops unknown params and swaps the alias for the provider model id", async () => {
    const { router, calls } = mk({ "a.test": [{ status: 200, body: completion("ok") }] });
    await router.chat("tier-free", { ...req, temperature: 0.1, weird_param: 1 }, ctx);
    expect(calls[0]!.body).toEqual({ model: "m1", messages: req.messages, temperature: 0.1 });
    expect(calls[0]!.headers.authorization).toBe("Bearer a");
  });
});
