import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { AccountService } from "../src/accounts.js";
import { createApp } from "../src/app.js";
import { KeyStore } from "../src/keystore.js";
import { Router } from "../src/router.js";
import { completion, fakeFetch, MemStore, testCatalog } from "./helpers.js";

const AGENT = "s".repeat(40);
const mk = () => randomBytes(32).toString("base64");
const ctx = { sensitive: false, allowEvalTerms: false, allowPaid: false };
const stored = (provider: string, label: string, mode: "primary" | "standby", key = `${label}-secret-key`) =>
  ({ provider, id: `id-${label}`, label, mode, source: "store" as const, key, vars: {} });

describe("key store", () => {
  it("round-trips and binds ciphertext to its row", () => {
    const ks = new KeyStore(mk());
    const blob = ks.seal("row-1", "gemini", { key: "dummy-secret-value", vars: {} });
    expect(blob.includes(Buffer.from("dummy-secret-value"))).toBe(false);
    expect(ks.open("row-1", "gemini", blob)).toEqual({ key: "dummy-secret-value", vars: {} });
    expect(() => ks.open("row-2", "gemini", blob)).toThrow();
    expect(() => ks.open("row-1", "groq", blob)).toThrow();
    const tampered = Buffer.from(blob);
    tampered[tampered.length - 1]! ^= 1;
    expect(() => ks.open("row-1", "gemini", tampered)).toThrow();
    expect(() => new KeyStore(randomBytes(16).toString("base64"))).toThrow(/32 bytes/);
    expect(() => new KeyStore(mk()).open("row-1", "gemini", blob)).toThrow();
  });
});

describe("accounts in routing", () => {
  it("expands each model per account with its own ids, keys and quota pools", () => {
    const cat = testCatalog();
    cat.setStoredAccounts([stored("freea", "work", "primary"), stored("unset", "gmail-2", "standby")]);
    const ts = cat.chain("tier-free");
    expect(ts.map((t) => t.id)).toEqual(["unset/m6@gmail-2", "freea/m1", "freea/m1@work", "freeb/m2", "evalp/m3", "paid/m4", "local/m5"]);
    expect(ts.find((t) => t.id === "freea/m1@work")!.account.mode).toBe("standby");
    const work = cat.target("freea/m1@work")!;
    expect(cat.apiKey(work)).toBe("work-secret-key");
    expect(cat.apiKey(cat.target("freea/m1")!)).toBe("a");
    expect(work.poolKey).toBe("provider:freea@work");
    expect(cat.providerAvailable(cat.providers.get("unset")!)).toBe(true);
  });

  it("allows one primary per provider: extra primaries are demoted to standby", () => {
    const cat = testCatalog();
    cat.setStoredAccounts([stored("freea", "work", "primary"), stored("freeb", "x", "primary")]);
    expect(cat.target("freea/m1@work")!.account.mode).toBe("standby"); // env key is the primary
    const noEnv = testCatalog({ ...process.env, A_KEY: undefined } as NodeJS.ProcessEnv);
    noEnv.setStoredAccounts([stored("freea", "a1", "primary"), stored("freea", "a2", "primary")]);
    expect(noEnv.chain("tier-head").filter((t) => t.providerId === "freea").map((t) => `${t.id}:${t.account.mode}`))
      .toEqual(["freea/m1@a1:primary", "freea/m1@a2:standby"]);
  });

  it("keeps per-account quota counters separate", () => {
    const store = new MemStore();
    const router = new Router(testCatalog(), store);
    router.catalog.setStoredAccounts([stored("freeb", "second", "standby")]);
    const env = router.catalog.target("freeb/m2")!;
    const second = router.catalog.target("freeb/m2@second")!;
    for (let i = 0; i < 4; i++) router.quotas.reserve(env, 10);
    expect(router.quotas.headroom(env, 10)).toBe(-1);
    expect(router.quotas.headroom(second, 10)).toBeGreaterThan(0);
  });

  it("uses standby only after primaries fail for non-quota reasons", async () => {
    const ff = fakeFetch({ "a.test": [{ status: 500 }], "b.test": [{ status: 200, body: completion("from b") }] });
    const router = new Router(testCatalog(), new MemStore(), { fetch: ff.fetch, sleep: async () => {}, retries: 0 });
    router.catalog.setStoredAccounts([stored("freea", "spare", "standby")]);
    // Standby sorts after every primary target of the alias.
    expect(router.plan("tier-head", ctx, 10).order.map((t) => t.id)).toEqual(["freeb/m2", "freea/m1", "freea/m1@spare"]);

    // Primary keeps erroring (3 x 5xx opens its breaker): standby may now serve freea traffic.
    for (let i = 0; i < 3; i++) router.breakers.failure("freea/m1", 500);
    expect(router.plan("tier-head", ctx, 10).order.map((t) => t.id)).toContain("freea/m1@spare");

    // Rate limited / out of quota is not a failure standby may cover.
    router.breakers.success("freea/m1", 10);
    router.breakers.failure("freea/m1", 429, 3600);
    const p = router.plan("tier-head", ctx, 10);
    expect(p.order.map((t) => t.id)).not.toContain("freea/m1@spare");
    expect(p.skipped).toContainEqual({ target: "freea/m1@spare", reason: "standby_not_for_quota" });
  });

  it("sends the account's own key upstream", async () => {
    const ff = fakeFetch({ "a.test": [{ status: 200, body: completion("ok") }] });
    const router = new Router(testCatalog({ ...process.env, A_KEY: undefined } as NodeJS.ProcessEnv), new MemStore(), { fetch: ff.fetch });
    router.catalog.setStoredAccounts([stored("freea", "work", "primary", "work-key-123456")]);
    const r = await router.chat("tier-head", { model: "tier-head", messages: [{ role: "user", content: "hi" }] }, ctx);
    expect(r.ok && r.target.id).toBe("freea/m1@work");
    expect(ff.calls[0]!.headers.authorization).toBe("Bearer work-key-123456");
  });
});

function setup(script: Parameters<typeof fakeFetch>[0], withStore = true) {
  const store = new MemStore();
  const ff = fakeFetch(script);
  const router = new Router(testCatalog(), store, { fetch: ff.fetch, sleep: async () => {} });
  const accounts = new AccountService(router.catalog, store, [new KeyStore(mk())], ff.fetch);
  const app = createApp({ router, store, agentSecret: AGENT, cacheTtlSec: 60, retentionDays: 14, accounts: withStore ? accounts : undefined });
  const call = (method: string, path: string, body?: unknown) =>
    app.request(path, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { authorization: `Bearer ${AGENT}` } });
  return { app, store, router, calls: ff.calls, call };
}

describe("account endpoints", () => {
  const KEY = "dummy-key-abcdefghijklmnop1234";

  it("needs the agent secret and a configured key store", async () => {
    const { app } = setup({});
    expect((await app.request("/internal/accounts")).status).toBe(401);
    const off = setup({}, false);
    expect(await (await off.call("GET", "/internal/accounts")).json()).toEqual({ enabled: false, accounts: [] });
    expect((await off.call("POST", "/internal/accounts", { provider: "freea", label: "x", key: KEY })).status).toBe(503);
  });

  it("verifies, encrypts and never returns the key", async () => {
    const { call, store, router, calls } = setup({ "a.test": [{ status: 200, body: completion("OK") }] });
    const res = await call("POST", "/internal/accounts", { provider: "freea", label: "Gmail-2", key: KEY, mode: "standby" });
    expect(res.status).toBe(201);
    const text = await res.text();
    expect(text).not.toContain(KEY);
    const body = JSON.parse(text) as { account: { label: string; keyHint: string; lastVerifiedAt: string | null }; verify: { ok: boolean } };
    expect(body.account).toMatchObject({ label: "gmail-2", keyHint: "1234" });
    expect(body.verify.ok).toBe(true);
    expect(calls[0]!.headers.authorization).toBe(`Bearer ${KEY}`);
    const row = [...store.creds.values()][0]!;
    expect(row.secret_enc.includes(Buffer.from(KEY))).toBe(false);
    expect(router.catalog.target("freea/m1@gmail-2")).toBeDefined();
    const list = await (await call("GET", "/internal/accounts")).text();
    expect(list).not.toContain(KEY);
    expect((await call("POST", "/internal/accounts", { provider: "freea", label: "gmail-2", key: KEY })).status).toBe(409);
  });

  it("rejects keys the provider refuses and bad input", async () => {
    const { call, store } = setup({ "a.test": [{ status: 401, body: { error: "invalid api key" } }] });
    const r = await call("POST", "/internal/accounts", { provider: "freea", label: "bad", key: KEY });
    expect(r.status).toBe(422);
    expect(store.creds.size).toBe(0);
    expect((await call("POST", "/internal/accounts", { provider: "freea", label: "me@gmail.com", key: KEY })).status).toBe(400);
    expect((await call("POST", "/internal/accounts", { provider: "freea", label: "env", key: KEY })).status).toBe(400);
    expect((await call("POST", "/internal/accounts", { provider: "nope", label: "x", key: KEY })).status).toBe(404);
    expect((await call("POST", "/internal/accounts", { provider: "freea", label: "x", key: KEY, vars: { EVIL: "1" } })).status).toBe(422);
  });

  it("rotates, disables, re-verifies and removes", async () => {
    const { call, store, router } = setup({ "a.test": [{ status: 200, body: completion("OK") }] });
    // freea already has an env key = its primary, so a second primary is refused.
    expect((await call("POST", "/internal/accounts", { provider: "freea", label: "work", key: KEY, mode: "primary" })).status).toBe(409);
    const created = (await (await call("POST", "/internal/accounts", { provider: "freea", label: "work", key: KEY })).json()) as { account: { id: string } };
    const id = created.account.id;
    expect((await call("PATCH", `/internal/accounts/${id}`, { mode: "primary" })).status).toBe(409);
    expect((await call("DELETE", `/internal/accounts/${id}`)).status).toBe(409);

    const rotated = await call("PATCH", `/internal/accounts/${id}`, { key: "dummy-key-newnewnewnew9999" });
    expect(((await rotated.json()) as { account: { keyHint: string } }).account.keyHint).toBe("9999");
    expect(router.catalog.apiKey(router.catalog.target("freea/m1@work")!)).toBe("dummy-key-newnewnewnew9999");

    expect((await call("PATCH", `/internal/accounts/${id}`, { status: "disabled" })).status).toBe(200);
    expect(router.catalog.target("freea/m1@work")).toBeUndefined();
    expect((await call("DELETE", `/internal/accounts/${id}`)).status).toBe(204);
    expect(store.creds.size).toBe(0);
    expect(store.actions.map((a) => a.action)).toEqual(["account.create", "account.update", "account.update", "account.remove"]);
  });

  it("marks an account invalid when the provider rejects it on re-verify", async () => {
    const { call, store, router } = setup({ "a.test": [{ status: 200, body: completion("OK") }, { status: 403, body: { error: "revoked" } }] });
    const { account } = (await (await call("POST", "/internal/accounts", { provider: "freea", label: "work", key: KEY })).json()) as { account: { id: string } };
    const v = (await (await call("POST", `/internal/accounts/${account.id}/verify`)).json()) as { ok: boolean };
    expect(v.ok).toBe(false);
    expect(store.creds.get(account.id)!.status).toBe("invalid");
    expect(router.catalog.target("freea/m1@work")).toBeUndefined();
  });
});
