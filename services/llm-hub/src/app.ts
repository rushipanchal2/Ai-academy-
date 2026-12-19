import { randomUUID } from "node:crypto";
import { Hono, type Context } from "hono";
import { z } from "zod";
import { AccountError, type AccountService } from "./accounts.js";
import { heal, probe } from "./agents.js";
import { bearer, KeyResolver, secretMatches, sha256 } from "./auth.js";
import { runTask, TaskRequest } from "./content.js";
import { costUsd, type RouteCtx, type RouteResult, type Router } from "./router.js";
import { KeyLimiter } from "./state.js";
import type { HubStore, VirtualKey } from "./store.js";
import type { ChatRequest, Usage } from "./upstream.js";

export type AppDeps = {
  router: Router;
  store: HubStore;
  agentSecret: string;
  cacheTtlSec: number;
  retentionDays: number;
  /** Key store for provider accounts. Absent = env keys only. */
  accounts?: AccountService;
};

const MAX_BODY = 1_000_000;

const chatBody = z.object({
  model: z.string().min(1).max(64),
  messages: z.array(z.object({ role: z.enum(["system", "user", "assistant", "tool", "developer"]), content: z.unknown() }).loose()).min(1).max(500),
  stream: z.boolean().optional(),
  temperature: z.number().min(0).max(2).optional(),
  max_tokens: z.number().int().positive().max(64_000).optional(),
  max_completion_tokens: z.number().int().positive().max(64_000).optional(),
}).loose();

const embedBody = z.object({
  model: z.string().min(1).max(64),
  input: z.union([z.string().max(100_000), z.array(z.string().max(100_000)).min(1).max(256)]),
}).loose();

type Env = { Variables: { key: VirtualKey; requestId: string } };

const oaiError = (c: Context, status: number, message: string, code: string, retryAfterSec?: number) => {
  if (retryAfterSec !== undefined) c.header("retry-after", String(retryAfterSec));
  return c.json({ error: { message, type: status >= 500 ? "server_error" : "invalid_request_error", code } }, status as 400);
};

async function readJson(c: Context): Promise<{ ok: true; json: unknown } | { ok: false; res: Response }> {
  const raw = await c.req.text();
  if (raw.length > MAX_BODY) return { ok: false, res: oaiError(c, 413, "request body too large", "payload_too_large") };
  try {
    return { ok: true, json: JSON.parse(raw) };
  } catch {
    return { ok: false, res: oaiError(c, 400, "invalid JSON", "invalid_json") };
  }
}

/** Stable cache key: alias + every generation-relevant field (not stream/user). */
export function cacheKey(alias: string, body: Record<string, unknown>): string {
  const { stream: _s, user: _u, stream_options: _o, ...rest } = body;
  const canon = (v: unknown): unknown =>
    Array.isArray(v) ? v.map(canon) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon((v as Record<string, unknown>)[k])])) : v;
  return sha256(JSON.stringify([alias, canon(rest)]));
}

export function createApp(deps: AppDeps) {
  const app = new Hono<Env>();
  const keys = new KeyResolver(deps.store);
  const limiter = new KeyLimiter();
  const spendCache = new Map<string, { usd: number; at: number }>();

  const log = (fields: Parameters<HubStore["logRequest"]>[0]) =>
    deps.store.logRequest(fields).catch((e) => console.error(JSON.stringify({ level: "error", msg: "log_request", err: String(e) })));

  async function monthSpend(keyId: string) {
    const hit = spendCache.get(keyId);
    if (hit && Date.now() - hit.at < 30_000) return hit.usd;
    const usd = await deps.store.monthSpendUsd(keyId);
    spendCache.set(keyId, { usd, at: Date.now() });
    return usd;
  }

  /** Policy for one request: alias allowlist, data class, key RPM, paid budget. */
  async function authorize(c: Context<Env>, alias: string): Promise<{ ok: true; ctx: RouteCtx; dataClass: string } | { ok: false; res: Response }> {
    const key = c.get("key");
    const a = deps.router.catalog.aliases.get(alias);
    if (!a) return { ok: false, res: oaiError(c, 404, `unknown model alias "${alias}"; call GET /v1/models`, "model_not_found") };
    if (!key.allowed_aliases.includes(alias)) return { ok: false, res: oaiError(c, 403, `key not allowed to use "${alias}"`, "alias_forbidden") };
    const header = (c.req.header("x-omnillm-data-class") ?? "").toLowerCase();
    const sensitive = header === "sensitive" || a.dataClass === "private" || a.dataClass === "local";
    if (sensitive && !key.allow_sensitive) return { ok: false, res: oaiError(c, 403, "key not allowed to send sensitive data", "sensitive_forbidden") };
    if (!limiter.allow(key.id, key.rpm_limit)) return { ok: false, res: oaiError(c, 429, "key rate limit exceeded", "rate_limited", 60) };
    const allowPaid = key.monthly_budget_usd > 0 && (await monthSpend(key.id)) < key.monthly_budget_usd;
    return { ok: true, ctx: { sensitive, allowEvalTerms: key.allow_eval_terms, allowPaid }, dataClass: sensitive ? "sensitive" : a.dataClass };
  }

  function routeHeaders(c: Context, r: Extract<RouteResult, { ok: true }>) {
    c.header("x-omnillm-provider", r.target.providerId);
    c.header("x-omnillm-model", r.target.model);
    c.header("x-omnillm-fallback", String(r.fallback));
  }

  app.use("*", async (c, next) => {
    const rid = c.req.header("x-request-id")?.slice(0, 64) ?? randomUUID();
    c.set("requestId", rid);
    c.header("x-request-id", rid);
    await next();
  });

  app.get("/health", (c) => c.json({ ok: true }));
  app.get("/ready", async (c) => ((await deps.store.ping()) ? c.json({ ok: true }) : c.json({ ok: false }, 503)));

  // ------------------------------------------------------------ virtual-key API
  app.use("/v1/*", async (c, next) => {
    const key = await keys.resolve(bearer(c.req.header("authorization")));
    if (!key) return oaiError(c, 401, "invalid or revoked API key", "invalid_api_key");
    c.set("key", key);
    await next();
  });

  app.get("/v1/models", (c) => {
    const key = c.get("key");
    const data = key.allowed_aliases.flatMap((name) => {
      const a = deps.router.catalog.aliases.get(name);
      if (!a) return [];
      return [{ id: name, object: "model", owned_by: "omnillm-hub", kind: a.kind, data_class: a.dataClass, description: a.description ?? "", configured_routes: deps.router.catalog.chain(name).length }];
    });
    return c.json({ object: "list", data });
  });

  app.post("/v1/chat/completions", async (c) => {
    const started = Date.now();
    const body = await readJson(c);
    if (!body.ok) return body.res;
    const parsed = chatBody.safeParse(body.json);
    if (!parsed.success) return oaiError(c, 400, parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "), "invalid_request");
    const req = parsed.data as ChatRequest;
    const alias = req.model;
    const auth = await authorize(c, alias);
    if (!auth.ok) return auth.res;
    const key = c.get("key");
    const base = { requestId: c.get("requestId"), keyId: key.id, endpoint: "chat", alias, dataClass: auth.dataClass };

    const cacheMode = (c.req.header("x-omnillm-cache") ?? "auto").toLowerCase();
    const cacheable = !req.stream && !auth.ctx.sensitive && cacheMode !== "off" && (cacheMode === "force" || req.temperature === 0);
    const ck = cacheable ? cacheKey(alias, body.json as Record<string, unknown>) : null;
    if (ck) {
      const hit = await deps.store.cacheGet(ck);
      if (hit) {
        c.header("x-omnillm-cache", "hit");
        log({ ...base, inputTokens: 0, outputTokens: 0, latencyMs: Date.now() - started, status: 200, wasFallback: false, attempts: 0, cacheHit: true, costUsd: 0 });
        return c.json(hit);
      }
    }

    const r = await deps.router.chat(alias, req, { ...auth.ctx, signal: c.req.raw.signal });
    if (!r.ok) {
      log({ ...base, inputTokens: 0, outputTokens: 0, latencyMs: Date.now() - started, status: r.status, wasFallback: r.attempts.length > 1, attempts: r.attempts.length, cacheHit: false, costUsd: 0 });
      return oaiError(c, r.status, r.error, r.status === 503 ? "no_healthy_route" : "upstream_error", r.retryAfterSec);
    }
    routeHeaders(c, r);
    const done = (u: Usage, status = 200) =>
      log({ ...base, targetId: r.target.id, provider: r.target.providerId, model: r.target.model, inputTokens: u.prompt_tokens, outputTokens: u.completion_tokens,
        latencyMs: Date.now() - started, status, wasFallback: r.fallback, attempts: r.attempts.length, cacheHit: false, costUsd: costUsd(r.target, u) });

    if ("stream" in r.result) {
      // Pass SSE bytes through untouched; sniff the final usage chunk for accounting.
      const usage: Usage = { prompt_tokens: 0, completion_tokens: 0 };
      const decoder = new TextDecoder();
      let buf = "";
      const sniff = new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, ctl) {
          ctl.enqueue(chunk);
          buf += decoder.decode(chunk, { stream: true });
          let nl: number;
          while ((nl = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, nl).trim();
            buf = buf.slice(nl + 1);
            if (!line.startsWith("data:") || line.includes("[DONE]") || !line.includes("usage")) continue;
            try {
              const u = JSON.parse(line.slice(5)).usage;
              if (u) Object.assign(usage, { prompt_tokens: u.prompt_tokens ?? 0, completion_tokens: u.completion_tokens ?? 0 });
            } catch { /* partial or non-JSON line */ }
          }
        },
        flush() {
          if (!usage.prompt_tokens && !usage.completion_tokens) usage.prompt_tokens = r.est;
          deps.router.settleStream(r, usage);
          done(usage);
        },
      });
      c.header("content-type", "text/event-stream");
      c.header("cache-control", "no-cache");
      return c.body(r.result.stream.pipeThrough(sniff));
    }
    const json = r.result.json;
    done(r.result.usage);
    if (ck) {
      c.header("x-omnillm-cache", "miss");
      // Awaited so an immediate identical request hits; a cache write failure never fails the request.
      await deps.store.cacheSet(ck, alias, json, deps.cacheTtlSec).catch((e) => console.error(JSON.stringify({ level: "warn", msg: "cache_set", err: String(e) })));
    }
    return c.json(json);
  });

  app.post("/v1/embeddings", async (c) => {
    const started = Date.now();
    const body = await readJson(c);
    if (!body.ok) return body.res;
    const parsed = embedBody.safeParse(body.json);
    if (!parsed.success) return oaiError(c, 400, parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "), "invalid_request");
    const alias = parsed.data.model;
    if (deps.router.catalog.aliases.get(alias)?.kind !== "embed") return oaiError(c, 400, `"${alias}" is not an embeddings alias`, "wrong_alias_kind");
    const auth = await authorize(c, alias);
    if (!auth.ok) return auth.res;
    const r = await deps.router.embed(alias, parsed.data.input, auth.ctx);
    const key = c.get("key");
    const base = { requestId: c.get("requestId"), keyId: key.id, endpoint: "embeddings", alias, dataClass: auth.dataClass, latencyMs: Date.now() - started, cacheHit: false };
    if (!r.ok) {
      log({ ...base, inputTokens: 0, outputTokens: 0, status: r.status, wasFallback: false, attempts: r.attempts.length, costUsd: 0 });
      return oaiError(c, r.status, r.error, "upstream_error", r.retryAfterSec);
    }
    routeHeaders(c, r);
    const u = "usage" in r.result ? r.result.usage : { prompt_tokens: 0, completion_tokens: 0 };
    log({ ...base, targetId: r.target.id, provider: r.target.providerId, model: r.target.model, inputTokens: u.prompt_tokens, outputTokens: 0, status: 200, wasFallback: r.fallback, attempts: r.attempts.length, costUsd: costUsd(r.target, u) });
    return c.json("json" in r.result ? r.result.json : {});
  });

  // ------------------------------------------------------------ content-creation tasks
  app.post("/v1/content/tasks", async (c) => {
    const key = c.get("key");
    if (!key.allow_content) return oaiError(c, 403, "key not allowed to run content tasks", "content_forbidden");
    const body = await readJson(c);
    if (!body.ok) return body.res;
    const parsed = TaskRequest.safeParse(body.json);
    if (!parsed.success) return c.json({ error: "invalid_request", issues: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) }, 422);
    const alias = parsed.data.alias ?? (parsed.data.dataClass === "confidential" ? "tier-private" : "tier-content");
    if (parsed.data.dataClass === "confidential" && !["private", "local"].includes(deps.router.catalog.aliases.get(alias)?.dataClass ?? "")) {
      return c.json({ error: "confidential content must use tier-private or tier-local" }, 422);
    }
    const auth = await authorize(c, alias);
    if (!auth.ok) return auth.res;
    const started = Date.now();
    const r = await runTask(deps, parsed.data, { keyId: key.id, alias, route: { ...auth.ctx, sensitive: auth.ctx.sensitive || parsed.data.dataClass === "confidential" } });
    if (r.status === "invalid") return c.json({ error: "invalid_input", issues: r.issues }, 422);
    const reused = r.status === "succeeded" && r.reused;
    log({ requestId: c.get("requestId"), keyId: key.id, endpoint: `content:${parsed.data.kind}`, alias, dataClass: auth.dataClass, targetId: r.job.deployment_id ?? undefined,
      inputTokens: 0, outputTokens: 0, latencyMs: Date.now() - started, status: r.status === "succeeded" ? 200 : r.status === "running" ? 409 : 502,
      wasFallback: false, attempts: reused ? 0 : r.job.attempts, cacheHit: reused, costUsd: 0 });
    const view = (j: typeof r.job) => ({ id: j.id, kind: j.kind, status: j.status, promptVersion: j.prompt_version, model: j.deployment_id, attempts: j.attempts, error: j.error, output: j.output, createdAt: j.created_at, completedAt: j.completed_at });
    if (r.status === "running") return c.json({ ...view(r.job), note: "already running under this idempotency key" }, 409);
    if (r.status === "failed") return c.json(view(r.job), 502);
    return c.json({ ...view(r.job), reused: r.reused }, r.reused ? 200 : 201);
  });

  app.get("/v1/content/tasks/:id", async (c) => {
    if (!c.get("key").allow_content) return oaiError(c, 403, "key not allowed to run content tasks", "content_forbidden");
    const j = await deps.store.getJob(c.req.param("id"));
    if (!j) return c.json({ error: "not_found" }, 404);
    return c.json({ id: j.id, kind: j.kind, status: j.status, promptVersion: j.prompt_version, model: j.deployment_id, attempts: j.attempts, error: j.error, output: j.output });
  });

  // ------------------------------------------------------------ operator / agents
  app.use("/internal/*", async (c, next) => {
    if (!secretMatches(deps.agentSecret, bearer(c.req.header("authorization")))) return c.json({ error: "unauthorized" }, 401);
    await next();
  });
  app.post("/internal/agent/probe", async (c) => c.json({ results: await probe(deps.router, deps.store) }));
  app.post("/internal/agent/heal", async (c) => c.json(await heal(deps.router, deps.store, deps.retentionDays)));
  app.get("/internal/usage", async (c) => c.json({ days: 7, rows: await deps.store.usageSummary(Math.min(Number(c.req.query("days") ?? 7) || 7, 90)) }));
  app.get("/internal/state", (c) => {
    const cat = deps.router.catalog;
    const quotas = deps.router.quotas.snapshot() as Record<string, { day: string; dayRequests: number; dayTokens: number; rpmUsed: number; lifeTokens: number; lifeRequests: number } | undefined>;
    // One row per model x usable account; models with no usable account still show (as unconfigured).
    const all = [...cat.targets.values()].flatMap((base) => {
      const ex = cat.expand(base);
      return ex.length ? ex : [base];
    });
    const targets = all.map((t) => {
      const b = deps.router.breakers.get(t.id);
      return {
        id: t.id, provider: t.providerId, model: t.model, kind: t.kind, configured: cat.accountUsable(t.providerRef, t.account),
        account: t.account.label, accountMode: t.account.mode,
        billing: t.providerRef.billing, trainsOnData: t.providerRef.trainsOnData, terms: t.providerRef.terms,
        limits: t.limits ?? null, grant: t.grant ?? null,
        breaker: { state: b.state, failures: b.failures, cooldownUntil: b.cooldownUntil || null, ewmaMs: b.ewmaMs, lastSuccessAt: b.lastSuccessAt },
        quota: quotas[`model:${t.id}`] ?? null,
      };
    });
    const aliases = [...cat.aliases.values()].map((a) => ({
      name: a.name, kind: a.kind, dataClass: a.dataClass, strategy: a.strategy, description: a.description ?? "", chain: a.chain,
      configured: cat.chain(a.name).length,
    }));
    return c.json({ providers: cat.envVars(), aliases, targets, keyStore: !!deps.accounts?.enabled });
  });

  // Provider accounts (key store). Keys are write-only: responses carry a 4-character hint at most.
  const accounts = () => {
    if (!deps.accounts) throw new AccountError(503, "key store disabled: set KEY_STORE_KEY on the hub");
    return deps.accounts;
  };
  const actor = (c: Context) => {
    const a = c.req.header("x-actor-id");
    return a && /^[0-9a-f-]{36}$/i.test(a) ? a : null;
  };
  const accountError = (c: Context, e: unknown) => {
    if (e instanceof AccountError) return c.json({ error: e.message }, e.status);
    if (e instanceof z.ZodError) return c.json({ error: "invalid_request", issues: e.issues.map((i) => ({ path: i.path.join("."), message: i.message })) }, 400);
    throw e;
  };
  const jsonBody = async (c: Context) => {
    const text = await c.req.text();
    if (text.length > 20_000) throw new AccountError(400, "body too large");
    try { return JSON.parse(text) as unknown; } catch { throw new AccountError(400, "invalid json"); }
  };
  app.get("/internal/accounts", async (c) => {
    if (!deps.accounts) return c.json({ enabled: false, accounts: [] });
    return c.json({ enabled: true, accounts: await deps.accounts.list() });
  });
  app.post("/internal/accounts", async (c) => {
    try { return c.json(await accounts().create(await jsonBody(c), actor(c)), 201); } catch (e) { return accountError(c, e); }
  });
  app.patch("/internal/accounts/:id", async (c) => {
    try { return c.json({ account: await accounts().update(c.req.param("id"), await jsonBody(c), actor(c)) }); } catch (e) { return accountError(c, e); }
  });
  app.delete("/internal/accounts/:id", async (c) => {
    try { await accounts().remove(c.req.param("id"), actor(c)); return c.body(null, 204); } catch (e) { return accountError(c, e); }
  });
  app.post("/internal/accounts/:id/verify", async (c) => {
    try { return c.json(await accounts().verify(c.req.param("id"))); } catch (e) { return accountError(c, e); }
  });

  app.notFound((c) => c.json({ error: "not_found" }, 404));
  app.onError((err, c) => {
    console.error(JSON.stringify({ level: "error", msg: err.message, requestId: c.get("requestId") }));
    return c.json({ error: "internal" }, 500);
  });
  return app;
}
