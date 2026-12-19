import { quotaDay, type Catalog, type Target } from "./catalog.js";
import { Breakers, estimateTokens, Quotas } from "./state.js";
import type { HubStore } from "./store.js";
import { callChat, callEmbed, type ChatRequest, type Fetch, type UpstreamResult, type Usage } from "./upstream.js";

export type RouteCtx = {
  sensitive: boolean;       // strip every provider that may train on prompts
  allowEvalTerms: boolean;  // allow evaluation-only free terms (NVIDIA, Cohere trial)
  allowPaid: boolean;       // false once the key's monthly budget is spent (or budget = 0): free/local routes only
  signal?: AbortSignal;
};

export type Attempt = { target: string; status: number; ms: number; error?: string };
export type RouteOk = { ok: true; target: Target; result: Extract<UpstreamResult, { ok: true }>; attempts: Attempt[]; fallback: boolean; est: number; startedAt: number };
export type RouteErr = { ok: false; status: number; error: string; retryAfterSec?: number; attempts: Attempt[] };
export type RouteResult = RouteOk | RouteErr;

export type RouterOpts = {
  fetch?: Fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** Extra tries on the same target for 5xx/network errors before moving on. 429 never retries in place. */
  retries?: number;
  backoffMs?: number;
};

const RETRYABLE = new Set([500, 502, 503, 504]);
/** Request-shaped errors: another provider may accept it (context size, unsupported param), but don't trip breakers. */
const REQUEST_ERRORS = new Set([400, 404, 413, 422]);

export const costUsd = (t: Target, u: Usage) =>
  t.priceUsdPerM ? (u.prompt_tokens * t.priceUsdPerM.in + u.completion_tokens * t.priceUsdPerM.out) / 1_000_000 : 0;

const requestChars = (req: ChatRequest) => JSON.stringify(req.messages ?? "").length;
const maxOut = (req: ChatRequest) => Math.min(req.max_completion_tokens ?? req.max_tokens ?? 1024, 32_000);

export class Router {
  readonly breakers = new Breakers();
  readonly quotas = new Quotas();
  private fetchImpl: Fetch;
  private now: () => number;
  private sleep: (ms: number) => Promise<void>;
  private retries: number;
  private backoffMs: number;

  constructor(readonly catalog: Catalog, private store: HubStore, opts: RouterOpts = {}) {
    this.fetchImpl = opts.fetch ?? fetch;
    this.now = opts.now ?? Date.now;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.retries = opts.retries ?? 1;
    this.backoffMs = opts.backoffMs ?? 500;
  }

  /** Reload durable state (startup + periodic refresh). */
  async hydrate() {
    this.breakers.hydrate(await this.store.loadRouteState());
    const rows = await this.store.loadQuota();
    const tzOf = (key: string) => {
      const [kind, rest] = key.split(":", 2) as [string, string];
      const id = rest.split("@", 1)[0]!;
      const p = kind === "provider" ? this.catalog.providers.get(id) : this.catalog.targets.get(id)?.providerRef;
      return p?.resetTz ?? "UTC";
    };
    this.quotas.hydrate(
      rows.map((r) => ({
        key: r.deployment_id.startsWith("provider:") ? r.deployment_id : `model:${r.deployment_id}`,
        day: r.day, requests: Number(r.requests), tokens: Number(r.tokens), lifeRequests: Number(r.life_requests), lifeTokens: Number(r.life_tokens),
      })),
      tzOf, this.now());
  }

  /** Candidates after policy filters, in try order. Also returns why others were skipped (observability). */
  plan(aliasName: string, ctx: RouteCtx, est: number) {
    const alias = this.catalog.aliases.get(aliasName);
    if (!alias) return { alias, order: [] as Target[], skipped: [] as Array<{ target: string; reason: string }> };
    const now = this.now();
    const skipped: Array<{ target: string; reason: string }> = [];
    const scored: Array<{ t: Target; room: number; half: boolean; standby: boolean }> = [];
    // Models whose primary accounts are out of quota or rate limited: their standby accounts must not take over
    // (standby is failover for broken keys/outages, not a way to stack free quotas across accounts).
    const quotaBlocked = new Set<string>();
    const all = this.catalog.chain(aliasName);
    for (const t of all) {
      if (t.account.mode === "standby") continue;
      const b = this.breakers.get(t.id);
      const limited = b.state === "open" && b.cooldownUntil > now && b.rateLimited;
      if (limited || this.quotas.headroom(t, est, now) < 0) quotaBlocked.add(t.modelId);
    }
    for (const t of all) {
      const p = t.providerRef;
      if (ctx.sensitive && p.trainsOnData) { skipped.push({ target: t.id, reason: "trains_on_data" }); continue; }
      if (!ctx.allowEvalTerms && p.terms === "evaluation") { skipped.push({ target: t.id, reason: "evaluation_terms" }); continue; }
      if (!ctx.allowPaid && p.billing === "paid") { skipped.push({ target: t.id, reason: "budget" }); continue; }
      const standby = t.account.mode === "standby";
      if (standby && quotaBlocked.has(t.modelId)) { skipped.push({ target: t.id, reason: "standby_not_for_quota" }); continue; }
      if (!this.breakers.available(t.id, now)) { skipped.push({ target: t.id, reason: "circuit_open" }); continue; }
      const room = this.quotas.headroom(t, est, now);
      if (room < 0) { skipped.push({ target: t.id, reason: "quota" }); continue; }
      scored.push({ t, room, half: this.breakers.get(t.id).state === "half_open", standby });
    }
    // Headroom quartiles (capped so unlimited targets, e.g. local, don't outrank fresh free quotas); priority decides inside one.
    const bucket = (r: number) => Math.min(3, Math.floor(r * 4));
    // Standby accounts go last: they only serve when every primary route has failed.
    scored.sort((a, b) =>
      Number(a.standby) - Number(b.standby) ||
      Number(a.half) - Number(b.half) ||
      (alias.strategy === "headroom" ? bucket(b.room) - bucket(a.room) : 0) ||
      a.t.priority - b.t.priority);
    return { alias, order: scored.map((s) => s.t), skipped };
  }

  private record(t: Target, ok: boolean, status: number, ms: number, tokens: number, cooldownSec?: number, error?: string) {
    const day = quotaDay(t.providerRef.resetTz, new Date(this.now()));
    const hasProviderPool = !!(t.providerRef.limits || t.providerRef.grant);
    this.store.recordOutcome({ targetId: t.id, providerKey: hasProviderPool ? t.poolKey : undefined, ok, status, latencyMs: ms, tokens, day, cooldownSec, error })
      .catch((e) => console.error(JSON.stringify({ level: "error", msg: "record_outcome", err: String(e) })));
  }

  /** Call when a streamed response finishes (usage only known at the end). */
  settleStream(r: RouteOk, usage: Usage) {
    const ms = this.now() - r.startedAt;
    this.breakers.success(r.target.id, ms, this.now());
    this.quotas.settle(r.target, r.est, usage.prompt_tokens + usage.completion_tokens, this.now());
    this.record(r.target, true, 200, ms, usage.prompt_tokens + usage.completion_tokens);
  }

  async chat(aliasName: string, req: ChatRequest, ctx: RouteCtx): Promise<RouteResult> {
    return this.run(aliasName, ctx, estimateTokens(requestChars(req), maxOut(req)), (t, signal) => callChat(this.catalog, t, req, signal, this.fetchImpl), !!req.stream);
  }

  async embed(aliasName: string, input: unknown, ctx: RouteCtx): Promise<RouteResult> {
    return this.run(aliasName, ctx, estimateTokens(JSON.stringify(input).length, 0), (t, signal) => callEmbed(this.catalog, t, input, signal, this.fetchImpl), false);
  }

  /** Probe path: one specific model, no alias policy (operator-only, via /internal). */
  async chatTarget(targetId: string, req: ChatRequest): Promise<RouteResult> {
    const t = this.catalog.target(targetId);
    if (!t) return { ok: false, status: 404, error: `unknown or unconfigured target ${targetId}`, attempts: [] };
    return this.execute([t], 30_000, estimateTokens(requestChars(req), maxOut(req)), (x, s) => callChat(this.catalog, x, req, s, this.fetchImpl), false, {
      sensitive: false, allowEvalTerms: true, allowPaid: true }, 0);
  }

  private async run(aliasName: string, ctx: RouteCtx, est: number, call: (t: Target, s: AbortSignal) => Promise<UpstreamResult>, streaming: boolean): Promise<RouteResult> {
    const { alias, order, skipped } = this.plan(aliasName, ctx, est);
    if (!alias) return { ok: false, status: 404, error: `unknown alias ${aliasName}`, attempts: [] };
    if (order.length === 0) {
      const cooling = this.catalog.chain(aliasName).map((t) => this.breakers.get(t.id).cooldownUntil).filter((c) => c > this.now());
      const retryAfterSec = cooling.length ? Math.ceil((Math.min(...cooling) - this.now()) / 1000) : 60;
      const why = skipped.length ? skipped.map((s) => `${s.target}:${s.reason}`).join(", ") : "no provider configured (set its API key env var)";
      return { ok: false, status: 503, error: `no healthy route for ${aliasName} (${why})`, retryAfterSec, attempts: [] };
    }
    return this.execute(order, alias.timeoutMs, est, call, streaming, ctx, this.retries);
  }

  private async execute(order: Target[], timeoutMs: number, est: number, call: (t: Target, s: AbortSignal) => Promise<UpstreamResult>,
    streaming: boolean, ctx: RouteCtx, retries: number): Promise<RouteResult> {
    const attempts: Attempt[] = [];
    let last: RouteErr = { ok: false, status: 503, error: "all routes failed", attempts };
    for (const [i, t] of order.entries()) {
      for (let tryNo = 0; tryNo <= retries; tryNo++) {
        // Re-check quota right before dispatch: concurrent requests may have used it since plan().
        if (this.quotas.headroom(t, est, this.now()) < 0) break;
        this.quotas.reserve(t, est, this.now());
        const started = this.now();
        let r: UpstreamResult;
        const signals = [AbortSignal.timeout(timeoutMs), ...(ctx.signal ? [ctx.signal] : [])];
        try {
          r = await call(t, AbortSignal.any(signals));
        } catch (e) {
          if (ctx.signal?.aborted) return { ok: false, status: 499, error: "client closed request", attempts };
          const timeout = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
          r = { ok: false, status: timeout ? 504 : 502, error: timeout ? `timeout after ${timeoutMs}ms` : `network: ${String(e).slice(0, 200)}` };
        }
        const ms = this.now() - started;
        attempts.push({ target: t.id, status: r.status, ms, ...(r.ok ? {} : { error: r.error.slice(0, 200) }) });
        if (r.ok) {
          const ok: RouteOk = { ok: true, target: t, result: r, attempts, fallback: i > 0 || attempts.length > 1, est, startedAt: started };
          if (!streaming && "usage" in r) {
            const tokens = r.usage.prompt_tokens + r.usage.completion_tokens;
            this.breakers.success(t.id, ms, this.now());
            this.quotas.settle(t, est, tokens || est, this.now());
            this.record(t, true, r.status, ms, tokens || est);
          }
          return ok;
        }
        last = { ok: false, status: r.status, error: r.error, retryAfterSec: r.retryAfterSec, attempts };
        if (r.status === 429) {
          const cd = this.breakers.failure(t.id, 429, r.retryAfterSec, this.now());
          if ((r.retryAfterSec ?? 0) > 3600 || /quota|per day|daily|RPD/i.test(r.error)) this.quotas.exhaustDay(t, this.now());
          this.record(t, false, 429, ms, 0, cd, r.error);
          break; // fail over immediately (NFR-02: < 2 s switchover)
        }
        if (REQUEST_ERRORS.has(r.status)) break; // try the next provider, no breaker penalty
        const cd = this.breakers.failure(t.id, r.status, undefined, this.now());
        this.record(t, false, r.status, ms, 0, cd, r.error);
        if (!RETRYABLE.has(r.status) || cd !== undefined || tryNo === retries) break;
        await this.sleep(this.backoffMs * 2 ** tryNo);
      }
    }
    // Upstream auth/config errors are our problem, not the client's.
    if ([401, 403].includes(last.status)) last = { ...last, status: 502, error: `upstream auth failed: ${last.error}` };
    return last;
  }
}
