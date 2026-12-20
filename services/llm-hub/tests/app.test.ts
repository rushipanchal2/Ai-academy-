import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { generateKey } from "../src/auth.js";
import { extractJson } from "../src/content.js";
import { Router } from "../src/router.js";
import type { VirtualKey } from "../src/store.js";
import { completion, fakeFetch, MemStore, testCatalog } from "./helpers.js";

const AGENT = "s".repeat(40);

function setup(script: Parameters<typeof fakeFetch>[0], keyOver: Partial<VirtualKey> = {}) {
  const store = new MemStore();
  const ff = fakeFetch(script);
  const router = new Router(testCatalog(), store, { fetch: ff.fetch, sleep: async () => {} });
  const { key, hash } = generateKey();
  store.keys.set(hash, {
    id: "00000000-0000-4000-8000-000000000001", project_name: "test", allowed_aliases: ["tier-free", "tier-private", "embed-x"],
    allow_sensitive: false, allow_content: true, allow_eval_terms: false, rpm_limit: 100, monthly_budget_usd: 0, status: "active", expires_at: null, ...keyOver,
  });
  const app = createApp({ router, store, agentSecret: AGENT, cacheTtlSec: 60, retentionDays: 14 });
  const call = (path: string, body?: unknown, headers: Record<string, string> = {}) =>
    app.request(path, { method: body === undefined ? "GET" : "POST", body: body === undefined ? undefined : JSON.stringify(body), headers: { authorization: `Bearer ${key}`, ...headers } });
  return { app, store, calls: ff.calls, call, key };
}

const chat = { model: "tier-free", messages: [{ role: "user", content: "hi" }] };

describe("auth and policy", () => {
  it("rejects missing, unknown and revoked keys", async () => {
    const { app, call, store } = setup({});
    expect((await app.request("/v1/models")).status).toBe(401);
    expect((await app.request("/v1/models", { headers: { authorization: "Bearer sk-omni-nope" } })).status).toBe(401);
    for (const k of store.keys.values()) k.status = "revoked";
    expect((await call("/v1/models")).status).toBe(401);
  });
  it("enforces the alias allowlist and sensitive-data permission", async () => {
    const { call } = setup({});
    expect((await call("/v1/chat/completions", { ...chat, model: "tier-head" })).status).toBe(403);
    expect((await call("/v1/chat/completions", { ...chat, model: "nope" })).status).toBe(404);
    expect((await call("/v1/chat/completions", { ...chat, model: "tier-private" })).status).toBe(403);
    expect((await call("/v1/chat/completions", chat, { "x-omnillm-data-class": "sensitive" })).status).toBe(403);
  });
  it("rate limits per key", async () => {
    const { call } = setup({ "a.test": [{ status: 200, body: completion("ok") }] }, { rpm_limit: 2 });
    expect((await call("/v1/chat/completions", chat)).status).toBe(200);
    expect((await call("/v1/chat/completions", chat)).status).toBe(200);
    const r = await call("/v1/chat/completions", chat);
    expect(r.status).toBe(429);
    expect(r.headers.get("retry-after")).toBe("60");
  });
  it("lists only the key's aliases", async () => {
    const { call } = setup({});
    const j = (await (await call("/v1/models")).json()) as { data: Array<{ id: string }> };
    expect(j.data.map((d) => d.id)).toEqual(["tier-free", "tier-private", "embed-x"]);
  });
});

describe("chat completions", () => {
  it("routes, sets observability headers and logs metadata only", async () => {
    const { call, store } = setup({ "a.test": [{ status: 429 }], "b.test": [{ status: 200, body: completion("hello") }] });
    const r = await call("/v1/chat/completions", chat);
    expect(r.status).toBe(200);
    expect(r.headers.get("x-omnillm-provider")).toBe("freeb");
    expect(r.headers.get("x-omnillm-fallback")).toBe("true");
    const log = store.logs.at(-1)!;
    expect(log).toMatchObject({ alias: "tier-free", provider: "freeb", inputTokens: 10, outputTokens: 5, wasFallback: true, attempts: 2 });
    expect(JSON.stringify(store.logs)).not.toContain("hi\""); // no prompt text
  });
  it("caches deterministic (temperature 0) public requests", async () => {
    const { call, calls } = setup({ "a.test": [{ status: 200, body: completion("cached") }] });
    const body = { ...chat, temperature: 0 };
    const r1 = await call("/v1/chat/completions", body);
    expect(r1.headers.get("x-omnillm-cache")).toBe("miss");
    const r2 = await call("/v1/chat/completions", body);
    expect(r2.headers.get("x-omnillm-cache")).toBe("hit");
    expect(((await r2.json()) as ReturnType<typeof completion>).choices[0]!.message.content).toBe("cached");
    expect(calls).toHaveLength(1);
  });
  it("never caches sensitive requests", async () => {
    const { call, calls } = setup({ "b.test": [{ status: 200, body: completion("x") }] }, { allow_sensitive: true });
    const h = { "x-omnillm-data-class": "sensitive", "x-omnillm-cache": "force" };
    await call("/v1/chat/completions", chat, h);
    await call("/v1/chat/completions", chat, h);
    expect(calls.filter((c) => c.host === "b.test")).toHaveLength(2);
  });
  it("streams SSE through and accounts usage from the final chunk", async () => {
    const sse = 'data: {"choices":[{"delta":{"content":"he"}}]}\n\ndata: {"choices":[],"usage":{"prompt_tokens":3,"completion_tokens":2}}\n\ndata: [DONE]\n\n';
    const { call, store } = setup({ "a.test": [{ status: 200, body: sse }] });
    const r = await call("/v1/chat/completions", { ...chat, stream: true });
    expect(r.headers.get("content-type")).toContain("text/event-stream");
    expect(await r.text()).toBe(sse);
    expect(store.logs.at(-1)).toMatchObject({ inputTokens: 3, outputTokens: 2, status: 200 });
  });
  it("returns OpenAI-shaped errors with Retry-After when nothing is healthy", async () => {
    const { call } = setup({ "a.test": [{ status: 429, headers: { "retry-after": "20" } }], "b.test": [{ status: 429, headers: { "retry-after": "20" } }], "local.test:11434": [{ status: 429, headers: { "retry-after": "20" } }] });
    const r = await call("/v1/chat/completions", chat);
    expect(r.status).toBe(429);
    const r2 = await call("/v1/chat/completions", chat);
    expect(r2.status).toBe(503);
    expect(Number(r2.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(((await r2.json()) as { error: { code: string } }).error.code).toBe("no_healthy_route");
  });
  it("validates bodies", async () => {
    const { call, app } = setup({});
    expect((await call("/v1/chat/completions", { model: "tier-free", messages: [] })).status).toBe(400);
    const bad = await app.request("/v1/chat/completions", { method: "POST", body: "{", headers: { authorization: "Bearer x" } });
    expect(bad.status).toBe(401);
  });
});

const deck = {
  version: 1,
  cards: [
    { id: "hook", title: "Why tokens matter", body: "Models read **tokens**, not words.", visual: { type: "tokens", tokens: [{ t: "Hello" }, { t: " world" }] }, takeaway: "Count tokens, not words." },
    { id: "cost", title: "Tokens cost money", visual: { type: "bars", unit: "₹", items: [{ label: "Short", value: 1 }, { label: "Long", value: 9 }] } },
    { id: "flow", title: "Request flow", visual: { type: "flow", nodes: [{ id: "a", label: "Prompt" }, { id: "b", label: "Model" }] } },
    { id: "check", title: "Quick check", visual: { type: "check", question: "Do models read words?", options: [{ id: "a", text: "Yes" }, { id: "b", text: "No" }], answer: "b", explain: "They read tokens." } },
  ],
};
const deckTask = { kind: "card_deck", input: { course: "LLM Foundations", lesson: "Tokens", objectives: ["Explain tokens"], cardCount: 4 } };

describe("content tasks", () => {
  it("generates a card deck that passes the shared CardDeck contract, with one repair round", async () => {
    const { call, calls, store } = setup({ "a.test": [{ status: 200, body: completion("```json\n{\"version\":1,\"cards\":[]}\n```") }, { status: 200, body: completion(JSON.stringify(deck)) }] });
    const r = await call("/v1/content/tasks", { ...deckTask, alias: "tier-free" });
    expect(r.status).toBe(201);
    const j = (await r.json()) as { status: string; output: typeof deck; attempts: number };
    expect(j.status).toBe("succeeded");
    expect(j.output.cards).toHaveLength(4);
    expect(j.attempts).toBe(2);
    const repair = calls[1]!.body.messages as Array<{ role: string; content: string }>;
    expect(repair.at(-1)!.content).toMatch(/failed validation/);
    expect(calls[0]!.body.response_format).toEqual({ type: "json_object" });
    expect(store.jobs.size).toBe(1);
  });
  it("is idempotent: the same input returns the stored job without calling a model", async () => {
    const { call, calls } = setup({ "a.test": [{ status: 200, body: completion(JSON.stringify(deck)) }] });
    expect((await call("/v1/content/tasks", { ...deckTask, alias: "tier-free" })).status).toBe(201);
    const again = await call("/v1/content/tasks", { ...deckTask, alias: "tier-free" });
    expect(again.status).toBe(200);
    expect(((await again.json()) as { reused: boolean }).reused).toBe(true);
    expect(calls).toHaveLength(1);
  });
  it("rejects invalid input and keys without content permission", async () => {
    const { call } = setup({});
    expect((await call("/v1/content/tasks", { kind: "card_deck", input: { course: "x" }, alias: "tier-free" })).status).toBe(422);
    const { call: call2 } = setup({}, { allow_content: false });
    expect((await call2("/v1/content/tasks", deckTask)).status).toBe(403);
  });
  it("confidential content must use a private alias", async () => {
    const { call } = setup({}, { allow_sensitive: true });
    expect((await call("/v1/content/tasks", { ...deckTask, alias: "tier-free", dataClass: "confidential" })).status).toBe(422);
  });
  it("records a failed job after three invalid replies", async () => {
    const { call } = setup({ "a.test": [{ status: 200, body: completion("not json") }] });
    const r = await call("/v1/content/tasks", { ...deckTask, alias: "tier-free" });
    expect(r.status).toBe(502);
    expect(((await r.json()) as { status: string; attempts: number }).attempts).toBe(3);
  });
  it("generates quiz questions in the quiz_questions shape", async () => {
    const q = { questions: [1, 2, 3].map((n) => ({ prompt: `Q${n}?`, multi: false, options: [{ id: "a", text: "x" }, { id: "b", text: "y" }], correct_option_ids: ["a"], explanation: "because" })) };
    const { call } = setup({ "a.test": [{ status: 200, body: completion(JSON.stringify(q)) }] });
    const r = await call("/v1/content/tasks", { kind: "quiz", input: { topic: "Tokens", objectives: ["count tokens"], count: 3 }, alias: "tier-free" });
    expect(r.status).toBe(201);
  });
  it("extractJson tolerates fences and think blocks", () => {
    expect(extractJson("<think>hmm {no}</think>\n```json\n{\"a\":1}\n```")).toEqual({ a: 1 });
    expect(() => extractJson("nothing")).toThrow();
  });
});

describe("internal agent endpoints", () => {
  it("require the agent secret", async () => {
    const { app } = setup({});
    expect((await app.request("/internal/state")).status).toBe(401);
    expect((await app.request("/internal/state", { headers: { authorization: `Bearer ${"x".repeat(40)}` } })).status).toBe(401);
    const ok = await app.request("/internal/state", { headers: { authorization: `Bearer ${AGENT}` } });
    expect(ok.status).toBe(200);
    const st = (await ok.json()) as { targets: Array<{ id: string; configured: boolean; breaker: { state: string } }>; aliases: Array<{ name: string; configured: number }> };
    expect(st.targets.find((t) => t.id === "unset/m6")?.configured).toBe(false);
    expect(st.targets.find((t) => t.id === "freea/m1")?.breaker.state).toBe("closed");
    expect(st.aliases.find((a) => a.name === "tier-free")?.configured).toBe(5);
  });
  it("probe checks each configured model once and records results", async () => {
    const { app, store } = setup({ "a.test": [{ status: 200, body: completion("OK") }], "b.test": [{ status: 500 }], "local.test:11434": [{ status: 200, body: completion("OK") }], "e.test": [{ status: 200, body: completion("OK") }], "p.test": [{ status: 200, body: { content: [{ type: "text", text: "OK" }] } }] });
    const r = await app.request("/internal/agent/probe", { method: "POST", headers: { authorization: `Bearer ${AGENT}` } });
    const j = (await r.json()) as { results: Array<{ target: string; ok: boolean }> };
    expect(j.results.find((x) => x.target === "freeb/m2")?.ok).toBe(false);
    expect(j.results.find((x) => x.target === "freea/m1")?.ok).toBe(true);
    expect(new Set(j.results.map((x) => x.target)).size).toBe(j.results.length);
    expect(store.actions.at(-1)).toEqual({ agent: "probe", action: "probe_run" });
  });
});
