import { quotaDay, type Grant, type Limits, type Target } from "./catalog.js";

/**
 * In-process routing state: circuit breakers + quota counters. The database is the durable copy
 * (route_state, quota_usage); this mirror makes routing decisions without a DB round trip (NFR: <25 ms overhead).
 * Single-writer assumption: one hub replica per database. A second replica would only over-count less precisely
 * (counters are re-hydrated from the DB every refresh), never leak data.
 */

export type CircuitState = "closed" | "open" | "half_open";
export type Breaker = { state: CircuitState; failures: number; cooldownUntil: number; ewmaMs: number | null; lastSuccessAt: number | null; rateLimited?: boolean };

export const BREAKER_THRESHOLD = 3;
export const BREAKER_COOLDOWN_SEC = 120;
export const RATE_LIMIT_COOLDOWN_SEC = 60;

export class Breakers {
  private m = new Map<string, Breaker>();

  get(id: string): Breaker {
    let b = this.m.get(id);
    if (!b) this.m.set(id, (b = { state: "closed", failures: 0, cooldownUntil: 0, ewmaMs: null, lastSuccessAt: null }));
    return b;
  }

  /** Usable now? Open circuits past their cooldown become half_open (one trial request). */
  available(id: string, now = Date.now()): boolean {
    const b = this.get(id);
    if (b.state === "open" && b.cooldownUntil <= now) b.state = "half_open";
    return b.state !== "open";
  }

  success(id: string, latencyMs: number, now = Date.now()) {
    const b = this.get(id);
    Object.assign(b, { state: "closed", failures: 0, cooldownUntil: 0, lastSuccessAt: now, rateLimited: false });
    b.ewmaMs = b.ewmaMs === null ? latencyMs : Math.round(0.3 * latencyMs + 0.7 * b.ewmaMs);
  }

  /** Mirrors llm_hub.record_route_outcome. Returns the cooldown applied (seconds), if any. */
  failure(id: string, status: number, retryAfterSec?: number, now = Date.now()): number | undefined {
    const b = this.get(id);
    b.failures++;
    let cooldown: number | undefined;
    if (status === 429) cooldown = Math.min(Math.max(retryAfterSec ?? RATE_LIMIT_COOLDOWN_SEC, 1), 86_400);
    else if (b.failures >= BREAKER_THRESHOLD || b.state === "half_open") cooldown = BREAKER_COOLDOWN_SEC;
    if (cooldown !== undefined) Object.assign(b, { state: "open", cooldownUntil: now + cooldown * 1000, rateLimited: status === 429 });
    return cooldown;
  }

  hydrate(rows: Array<{ deployment_id: string; circuit_state: CircuitState; consecutive_failures: number; cooldown_until: Date | null; ewma_latency_ms: number | null; last_success_at: Date | null }>) {
    for (const r of rows) {
      this.m.set(r.deployment_id, {
        state: r.circuit_state, failures: r.consecutive_failures, cooldownUntil: r.cooldown_until?.getTime() ?? 0,
        ewmaMs: r.ewma_latency_ms, lastSuccessAt: r.last_success_at?.getTime() ?? null,
      });
    }
  }

  snapshot() {
    return Object.fromEntries(this.m);
  }
}

type Counter = { minute: Array<{ t: number; tokens: number }>; day: string; dayRequests: number; dayTokens: number; lifeRequests: number; lifeTokens: number };

/** Rough token estimate before the call (chars/4 + output budget). Corrected with real usage afterwards. */
export const estimateTokens = (chars: number, maxOut: number) => Math.ceil(chars / 4) + maxOut;

export class Quotas {
  private m = new Map<string, Counter>();

  private counter(key: string, tz: string, now: number): Counter {
    const day = quotaDay(tz, new Date(now));
    let c = this.m.get(key);
    if (!c) this.m.set(key, (c = { minute: [], day, dayRequests: 0, dayTokens: 0, lifeRequests: 0, lifeTokens: 0 }));
    if (c.day !== day) Object.assign(c, { day, dayRequests: 0, dayTokens: 0 });
    c.minute = c.minute.filter((e) => now - e.t < 60_000);
    return c;
  }

  /** Fraction of the tightest remaining allowance after this request, or -1 if it would exceed one (skip target). */
  private room(c: Counter, l: Limits | undefined, g: Grant | undefined, est: number): number {
    let room = 1;
    const check = (used: number, limit: number | undefined) => {
      if (!limit) return;
      room = Math.min(room, (limit - used) / limit);
    };
    if (l) {
      check(c.minute.length + 1, l.rpm);
      check(c.minute.reduce((s, e) => s + e.tokens, 0) + est, l.tpm);
      check(c.dayRequests + 1, l.rpd);
      check(c.dayTokens + est, l.tpd);
    }
    if (g) {
      check(c.lifeRequests + 1, g.requests);
      check(c.lifeTokens + est, g.tokens);
    }
    return room < 0 ? -1 : room;
  }

  /** Headroom across the model's own limits and the account's provider-wide pool (e.g. OpenRouter's 50 RPD across :free).
   * Each account (env key or key-store account) has its own counters: limits are per account upstream. */
  headroom(t: Target, est: number, now = Date.now()): number {
    const p = t.providerRef;
    const a = this.room(this.counter(`model:${t.id}`, p.resetTz, now), t.limits, t.grant, est);
    const b = this.room(this.counter(t.poolKey, p.resetTz, now), p.limits, p.grant, est);
    return a < 0 || b < 0 ? -1 : Math.min(a, b);
  }

  /** Count a dispatched request against minute/day windows (upstream counts attempts, including 429s, against RPM). */
  reserve(t: Target, est: number, now = Date.now()) {
    for (const key of [`model:${t.id}`, t.poolKey]) {
      const c = this.counter(key, t.providerRef.resetTz, now);
      c.minute.push({ t: now, tokens: est });
      c.dayRequests++;
      c.lifeRequests++;
    }
  }

  /** Replace the estimate with real usage once known. */
  settle(t: Target, est: number, actual: number, now = Date.now()) {
    for (const key of [`model:${t.id}`, t.poolKey]) {
      const c = this.counter(key, t.providerRef.resetTz, now);
      const last = [...c.minute].reverse().find((e) => e.tokens === est);
      if (last) last.tokens = actual;
      c.dayTokens += actual;
      c.lifeTokens += actual;
    }
  }

  /** Mark a model's daily allowance as spent (upstream said 429 with a long Retry-After or a quota error). */
  exhaustDay(t: Target, now = Date.now()) {
    const c = this.counter(`model:${t.id}`, t.providerRef.resetTz, now);
    if (t.limits?.rpd) c.dayRequests = Math.max(c.dayRequests, t.limits.rpd);
  }

  /** Load durable counters (today's per-key rows and lifetime sums). Never lowers in-process counts. */
  hydrate(rows: Array<{ key: string; day: string; requests: number; tokens: number; lifeRequests: number; lifeTokens: number }>, tzOf: (key: string) => string, now = Date.now()) {
    for (const r of rows) {
      const c = this.counter(r.key, tzOf(r.key), now);
      if (r.day === c.day) {
        c.dayRequests = Math.max(c.dayRequests, r.requests);
        c.dayTokens = Math.max(c.dayTokens, r.tokens);
      }
      c.lifeRequests = Math.max(c.lifeRequests, r.lifeRequests);
      c.lifeTokens = Math.max(c.lifeTokens, r.lifeTokens);
    }
  }

  snapshot() {
    return Object.fromEntries([...this.m].map(([k, c]) => [k, { day: c.day, dayRequests: c.dayRequests, dayTokens: c.dayTokens, rpmUsed: c.minute.length, lifeTokens: c.lifeTokens, lifeRequests: c.lifeRequests }]));
  }
}

/** Per virtual key requests-per-minute limiter (client-facing 429). */
export class KeyLimiter {
  private m = new Map<string, number[]>();
  allow(keyId: string, rpm: number, now = Date.now()): boolean {
    const w = (this.m.get(keyId) ?? []).filter((t) => now - t < 60_000);
    if (w.length >= rpm) {
      this.m.set(keyId, w);
      return false;
    }
    w.push(now);
    this.m.set(keyId, w);
    return true;
  }
}
