import type { Pool } from "pg";
import type { CircuitState } from "./state.js";

export type VirtualKey = {
  id: string;
  project_name: string;
  allowed_aliases: string[];
  allow_sensitive: boolean;
  allow_content: boolean;
  allow_eval_terms: boolean;
  rpm_limit: number;
  monthly_budget_usd: number;
  status: "active" | "revoked";
  expires_at: Date | null;
};

export type RequestLog = {
  requestId: string; keyId: string | null; endpoint: string; alias: string; dataClass: string;
  targetId?: string; provider?: string; model?: string; inputTokens: number; outputTokens: number;
  latencyMs: number; status: number; wasFallback: boolean; attempts: number; cacheHit: boolean; costUsd: number;
};

export type Outcome = { targetId: string; providerKey?: string; ok: boolean; status: number; latencyMs: number; tokens: number; day: string; cooldownSec?: number; error?: string };

export type RouteStateRow = { deployment_id: string; circuit_state: CircuitState; consecutive_failures: number; cooldown_until: Date | null; ewma_latency_ms: number | null; last_success_at: Date | null };
export type QuotaRow = { deployment_id: string; day: string; requests: number; tokens: number; life_requests: number; life_tokens: number };

export type ContentJob = {
  id: string; idempotency_key: string; kind: string; status: "running" | "succeeded" | "failed";
  output: unknown; alias_used: string | null; deployment_id: string | null; attempts: number; error: string | null;
  prompt_version: string; created_at: Date; completed_at: Date | null;
};

export type CredentialRow = {
  id: string; provider_id: string; label: string; mode: "primary" | "standby"; status: "active" | "disabled" | "invalid";
  secret_enc: Buffer; kek_id: string; secret_hint: string; var_names: string[];
  created_at: Date; updated_at: Date; last_verified_at: Date | null; last_error: string | null;
};
export type NewCredential = { id: string; provider: string; label: string; mode: "primary" | "standby"; secretEnc: Buffer; kekId: string; hint: string; varNames: string[]; createdBy: string | null };
export type CredentialPatch = Partial<{ mode: "primary" | "standby"; status: "active" | "disabled" | "invalid"; secretEnc: Buffer; kekId: string; hint: string; varNames: string[]; verifiedNow: boolean; lastError: string | null }>;

export interface HubStore {
  listCredentials(): Promise<CredentialRow[]>;
  /** Throws `duplicate` when (provider, label) exists. */
  insertCredential(c: NewCredential): Promise<void>;
  updateCredential(id: string, p: CredentialPatch): Promise<boolean>;
  removeCredential(id: string): Promise<boolean>;
  findKeyByHash(hash: string): Promise<VirtualKey | null>;
  monthSpendUsd(keyId: string): Promise<number>;
  logRequest(r: RequestLog): Promise<void>;
  recordOutcome(o: Outcome): Promise<void>;
  loadRouteState(): Promise<RouteStateRow[]>;
  loadQuota(): Promise<QuotaRow[]>;
  cacheGet(key: string): Promise<Record<string, unknown> | null>;
  cacheSet(key: string, alias: string, response: unknown, ttlSec: number): Promise<void>;
  /** Insert-or-return by idempotency key. `created` false = an existing job (any status). */
  claimJob(j: { idempotencyKey: string; keyId: string | null; kind: string; promptVersion: string; dataClass: string; input: unknown | null; inputSha256: string }): Promise<{ job: ContentJob; created: boolean }>;
  /** Re-run a failed job under the same key. */
  retryJob(id: string): Promise<void>;
  finishJob(id: string, p: { status: "succeeded" | "failed"; output?: unknown; alias?: string; targetId?: string; attempts: number; error?: string }): Promise<ContentJob>;
  getJob(id: string): Promise<ContentJob | null>;
  insertProbe(p: { targetId: string; ok: boolean; status?: number; latencyMs?: number; error?: string }): Promise<void>;
  agentAction(agent: string, action: string, detail: unknown): Promise<void>;
  halfOpenExpired(): Promise<string[]>;
  prune(days: number): Promise<unknown>;
  usageSummary(days: number): Promise<unknown>;
  ping(): Promise<boolean>;
}

const JOB_COLS = "id, idempotency_key, kind, status, output, alias_used, deployment_id, attempts, error, prompt_version, created_at, completed_at";

export class PgHubStore implements HubStore {
  constructor(private pool: Pool) {}

  async findKeyByHash(hash: string) {
    const r = await this.pool.query<VirtualKey>(
      `select id, project_name, allowed_aliases, allow_sensitive, allow_content, allow_eval_terms, rpm_limit,
              monthly_budget_usd::float8 as monthly_budget_usd, status, expires_at
         from llm_hub.virtual_keys where key_hash = $1`, [hash]);
    return r.rows[0] ?? null;
  }

  async monthSpendUsd(keyId: string) {
    const r = await this.pool.query<{ s: number }>(
      `select coalesce(sum(est_cost_usd), 0)::float8 as s from llm_hub.request_logs
        where key_id = $1 and created_at >= date_trunc('month', now())`, [keyId]);
    return r.rows[0]?.s ?? 0;
  }

  async logRequest(x: RequestLog) {
    await this.pool.query(
      `insert into llm_hub.request_logs (request_id, key_id, endpoint, alias_used, data_class, deployment_id, provider_used, model_used,
         input_tokens, output_tokens, latency_ms, status_code, was_fallback, attempts, cache_hit, est_cost_usd)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
      [x.requestId, x.keyId, x.endpoint, x.alias, x.dataClass, x.targetId ?? null, x.provider ?? null, x.model ?? null,
        x.inputTokens, x.outputTokens, x.latencyMs, x.status, x.wasFallback, x.attempts, x.cacheHit, x.costUsd]);
  }

  async recordOutcome(o: Outcome) {
    await this.pool.query(`select llm_hub.record_route_outcome($1, $2, $3, $4, $5, $6::date, $7, $8)`,
      [o.targetId, o.ok, o.status, o.latencyMs, o.tokens, o.day, o.cooldownSec ?? null, o.error ?? null]);
    if (o.providerKey && o.ok) {
      await this.pool.query(
        `insert into llm_hub.quota_usage as q (deployment_id, day, requests, tokens) values ($1, $2::date, 1, $3)
         on conflict (deployment_id, day) do update set requests = q.requests + 1, tokens = q.tokens + excluded.tokens`,
        [o.providerKey, o.day, o.tokens]);
    }
  }

  async loadRouteState() {
    return (await this.pool.query<RouteStateRow>(
      `select deployment_id, circuit_state, consecutive_failures, cooldown_until, ewma_latency_ms, last_success_at from llm_hub.route_state`)).rows;
  }

  async loadQuota() {
    return (await this.pool.query<QuotaRow>(
      `select deployment_id, to_char(max(day), 'YYYY-MM-DD') as day,
              (array_agg(requests order by day desc))[1] as requests, (array_agg(tokens order by day desc))[1]::float8 as tokens,
              sum(requests)::int as life_requests, sum(tokens)::float8 as life_tokens
         from llm_hub.quota_usage group by deployment_id`)).rows;
  }

  async cacheGet(key: string) {
    const r = await this.pool.query<{ response: Record<string, unknown> }>(
      `update llm_hub.response_cache set hits = hits + 1 where cache_key = $1 and expires_at > now() returning response`, [key]);
    return r.rows[0]?.response ?? null;
  }

  async cacheSet(key: string, alias: string, response: unknown, ttlSec: number) {
    await this.pool.query(
      `insert into llm_hub.response_cache (cache_key, alias, response, expires_at) values ($1, $2, $3, now() + make_interval(secs => $4))
       on conflict (cache_key) do update set response = excluded.response, expires_at = excluded.expires_at`,
      [key, alias, JSON.stringify(response), ttlSec]);
  }

  async claimJob(j: Parameters<HubStore["claimJob"]>[0]) {
    const ins = await this.pool.query<ContentJob>(
      `insert into llm_hub.content_jobs (idempotency_key, key_id, kind, prompt_version, data_class, input, input_sha256)
       values ($1,$2,$3,$4,$5,$6,$7) on conflict (idempotency_key) do nothing returning ${JOB_COLS}`,
      [j.idempotencyKey, j.keyId, j.kind, j.promptVersion, j.dataClass, j.input === null ? null : JSON.stringify(j.input), j.inputSha256]);
    if (ins.rows[0]) return { job: ins.rows[0], created: true };
    const ex = await this.pool.query<ContentJob>(`select ${JOB_COLS} from llm_hub.content_jobs where idempotency_key = $1`, [j.idempotencyKey]);
    return { job: ex.rows[0]!, created: false };
  }

  async retryJob(id: string) {
    await this.pool.query(`update llm_hub.content_jobs set status = 'running', error = null where id = $1 and status = 'failed'`, [id]);
  }

  async finishJob(id: string, p: Parameters<HubStore["finishJob"]>[1]) {
    const r = await this.pool.query<ContentJob>(
      `update llm_hub.content_jobs set status = $2, output = $3, alias_used = $4, deployment_id = $5, attempts = attempts + $6,
              error = $7, completed_at = now() where id = $1 returning ${JOB_COLS}`,
      [id, p.status, p.output === undefined ? null : JSON.stringify(p.output), p.alias ?? null, p.targetId ?? null, p.attempts, p.error?.slice(0, 2000) ?? null]);
    return r.rows[0]!;
  }

  async getJob(id: string) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
    return (await this.pool.query<ContentJob>(`select ${JOB_COLS} from llm_hub.content_jobs where id = $1`, [id])).rows[0] ?? null;
  }

  async insertProbe(p: Parameters<HubStore["insertProbe"]>[0]) {
    await this.pool.query(`insert into llm_hub.health_probes (deployment_id, ok, status_code, latency_ms, error) values ($1,$2,$3,$4,$5)`,
      [p.targetId, p.ok, p.status ?? null, p.latencyMs ?? null, p.error?.slice(0, 500) ?? null]);
  }

  async agentAction(agent: string, action: string, detail: unknown) {
    await this.pool.query(`insert into llm_hub.agent_actions (agent, action, detail) values ($1, $2, $3)`, [agent, action, JSON.stringify(detail ?? {})]);
  }

  async halfOpenExpired() {
    return (await this.pool.query<{ id: string }>(`select llm_hub.half_open_expired() as id`)).rows.map((r) => r.id);
  }

  async prune(days: number) {
    return (await this.pool.query<{ r: unknown }>(`select llm_hub.prune_old_telemetry($1) as r`, [days])).rows[0]?.r;
  }

  async usageSummary(days: number) {
    const r = await this.pool.query(
      `select l.alias_used as alias, l.provider_used as provider, count(*)::int as requests,
              sum(l.input_tokens)::int as input_tokens, sum(l.output_tokens)::int as output_tokens,
              round(avg(l.was_fallback::int) * 100, 1)::float8 as fallback_pct,
              round(avg(l.cache_hit::int) * 100, 1)::float8 as cache_hit_pct,
              percentile_cont(0.5) within group (order by l.latency_ms)::int as p50_ms,
              percentile_cont(0.95) within group (order by l.latency_ms)::int as p95_ms,
              sum(l.est_cost_usd)::float8 as cost_usd,
              count(*) filter (where l.status_code >= 400)::int as errors
         from llm_hub.request_logs l
        where l.created_at >= now() - make_interval(days => $1)
        group by 1, 2 order by requests desc`, [days]);
    return r.rows;
  }

  async ping() {
    return this.pool.query("select 1").then(() => true, () => false);
  }

  async listCredentials() {
    return (await this.pool.query<CredentialRow>(
      `select id, provider_id, label, mode, status, secret_enc, kek_id, secret_hint, var_names, created_at, updated_at, last_verified_at, last_error
         from llm_hub.provider_credentials order by provider_id, label`)).rows;
  }

  async insertCredential(c: NewCredential) {
    try {
      await this.pool.query(
        `insert into llm_hub.provider_credentials (id, provider_id, label, mode, secret_enc, kek_id, secret_hint, var_names, created_by)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [c.id, c.provider, c.label, c.mode, c.secretEnc, c.kekId, c.hint, c.varNames, c.createdBy]);
    } catch (e) {
      if ((e as { code?: string }).code === "23505") throw new Error("duplicate");
      throw e;
    }
  }

  async updateCredential(id: string, p: CredentialPatch) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return false;
    const sets: string[] = ["updated_at = now()"];
    const vals: unknown[] = [id];
    const add = (col: string, v: unknown) => { vals.push(v); sets.push(`${col} = $${vals.length}`); };
    if (p.mode) add("mode", p.mode);
    if (p.status) add("status", p.status);
    if (p.secretEnc) { add("secret_enc", p.secretEnc); add("kek_id", p.kekId); add("secret_hint", p.hint ?? ""); }
    if (p.varNames) add("var_names", p.varNames);
    if (p.verifiedNow) sets.push("last_verified_at = now()");
    if (p.lastError !== undefined) add("last_error", p.lastError?.slice(0, 500) ?? null);
    const r = await this.pool.query(`update llm_hub.provider_credentials set ${sets.join(", ")} where id = $1`, vals);
    return (r.rowCount ?? 0) > 0;
  }

  async removeCredential(id: string) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return false;
    const r = await this.pool.query(`DELETE FROM llm_hub.provider_credentials WHERE id = $1`, [id]);
    return (r.rowCount ?? 0) > 0;
  }
}
