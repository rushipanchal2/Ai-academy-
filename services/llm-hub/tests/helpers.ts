import { randomUUID } from "node:crypto";
import { Catalog, parseCatalog, type CatalogFile } from "../src/catalog.js";
import type { ContentJob, CredentialPatch, CredentialRow, HubStore, NewCredential, Outcome, RequestLog, VirtualKey } from "../src/store.js";

export class MemStore implements HubStore {
  keys = new Map<string, VirtualKey>();
  logs: RequestLog[] = [];
  outcomes: Outcome[] = [];
  cache = new Map<string, unknown>();
  jobs = new Map<string, ContentJob & { idem: string }>();
  actions: Array<{ agent: string; action: string }> = [];
  spend = 0;

  async findKeyByHash(h: string) { return this.keys.get(h) ?? null; }
  async monthSpendUsd() { return this.spend; }
  async logRequest(r: RequestLog) { this.logs.push(r); }
  async recordOutcome(o: Outcome) { this.outcomes.push(o); }
  async loadRouteState() { return []; }
  async loadQuota() { return []; }
  async cacheGet(k: string) { return (this.cache.get(k) as Record<string, unknown>) ?? null; }
  async cacheSet(k: string, _a: string, r: unknown) { this.cache.set(k, r); }
  async claimJob(j: Parameters<HubStore["claimJob"]>[0]) {
    const ex = [...this.jobs.values()].find((x) => x.idem === j.idempotencyKey);
    if (ex) return { job: ex, created: false };
    const job = { id: randomUUID(), idem: j.idempotencyKey, idempotency_key: j.idempotencyKey, kind: j.kind, status: "running" as const, output: null,
      alias_used: null, deployment_id: null, attempts: 0, error: null, prompt_version: j.promptVersion, created_at: new Date(), completed_at: null };
    this.jobs.set(job.id, job);
    return { job, created: true };
  }
  async retryJob(id: string) { const j = this.jobs.get(id)!; j.status = "running"; }
  async finishJob(id: string, p: Parameters<HubStore["finishJob"]>[1]) {
    const j = this.jobs.get(id)!;
    Object.assign(j, { status: p.status, output: p.output ?? null, alias_used: p.alias ?? null, deployment_id: p.targetId ?? null, attempts: j.attempts + p.attempts, error: p.error ?? null, completed_at: new Date() });
    return j;
  }
  async getJob(id: string) { return this.jobs.get(id) ?? null; }
  async insertProbe() {}
  async agentAction(agent: string, action: string) { this.actions.push({ agent, action }); }
  async halfOpenExpired() { return []; }
  async prune() { return {}; }
  async usageSummary() { return []; }
  async ping() { return true; }

  creds = new Map<string, CredentialRow>();
  async listCredentials() { return [...this.creds.values()].sort((a, b) => a.provider_id.localeCompare(b.provider_id) || a.label.localeCompare(b.label)); }
  async insertCredential(c: NewCredential) {
    if ([...this.creds.values()].some((x) => x.provider_id === c.provider && x.label === c.label)) throw new Error("duplicate");
    this.creds.set(c.id, { id: c.id, provider_id: c.provider, label: c.label, mode: c.mode, status: "active", secret_enc: c.secretEnc, kek_id: c.kekId,
      secret_hint: c.hint, var_names: c.varNames, created_at: new Date(), updated_at: new Date(), last_verified_at: null, last_error: null });
  }
  async updateCredential(id: string, p: CredentialPatch) {
    const r = this.creds.get(id);
    if (!r) return false;
    if (p.mode) r.mode = p.mode;
    if (p.status) r.status = p.status;
    if (p.secretEnc) Object.assign(r, { secret_enc: p.secretEnc, kek_id: p.kekId, secret_hint: p.hint ?? "" });
    if (p.varNames) r.var_names = p.varNames;
    if (p.verifiedNow) r.last_verified_at = new Date();
    if (p.lastError !== undefined) r.last_error = p.lastError;
    r.updated_at = new Date();
    return true;
  }
  async removeCredential(id: string) { return this.creds.delete(id); }
}

/** Small catalog: free (trains) -> free2 (no training) -> paid -> local, plus a private alias. */
export const testCatalogFile = (): CatalogFile => parseCatalog({
  providers: {
    freea: { kind: "openai", baseUrl: "https://a.test/v1", apiKeyEnv: "A_KEY", billing: "free", trainsOnData: true },
    freeb: { kind: "openai", baseUrl: "https://b.test/v1", apiKeyEnv: "B_KEY", billing: "free", trainsOnData: false, limits: { rpd: 4 } },
    evalp: { kind: "openai", baseUrl: "https://e.test/v1", apiKeyEnv: "E_KEY", billing: "trial", trainsOnData: true, terms: "evaluation" },
    paid: { kind: "anthropic", baseUrl: "https://p.test/v1", apiKeyEnv: "P_KEY", billing: "paid", trainsOnData: false },
    local: { kind: "openai", baseUrl: "${LOCAL_URL}/v1", requiresEnv: ["LOCAL_URL"], billing: "local", trainsOnData: false },
    unset: { kind: "openai", baseUrl: "https://u.test/v1", apiKeyEnv: "UNSET_KEY", billing: "free", trainsOnData: true },
  },
  models: {
    "freea/m1": { provider: "freea", model: "m1", limits: { rpm: 100 } },
    "freeb/m2": { provider: "freeb", model: "m2" },
    "evalp/m3": { provider: "evalp", model: "m3" },
    "paid/m4": { provider: "paid", model: "claude-x", priceUsdPerM: { in: 1, out: 5 } },
    "local/m5": { provider: "local", model: "small" },
    "unset/m6": { provider: "unset", model: "m6" },
    "freeb/emb": { provider: "freeb", model: "emb", kind: "embed" },
  },
  aliases: {
    "tier-free": { dataClass: "public", strategy: "priority", timeoutMs: 5000, chain: ["unset/m6", "freea/m1", "freeb/m2", "evalp/m3", "paid/m4", "local/m5"] },
    "tier-head": { dataClass: "public", strategy: "headroom", timeoutMs: 5000, chain: ["freeb/m2", "freea/m1"] },
    "tier-private": { dataClass: "private", strategy: "priority", timeoutMs: 5000, chain: ["local/m5", "paid/m4"] },
    "embed-x": { dataClass: "public", timeoutMs: 5000, kind: "embed", chain: ["freeb/emb"] },
  },
});

export const testEnv = { A_KEY: "a", B_KEY: "b", E_KEY: "e", P_KEY: "p", LOCAL_URL: "http://local.test:11434/" } as NodeJS.ProcessEnv;
export const testCatalog = (env = testEnv) => new Catalog(testCatalogFile(), env);

export const completion = (content: string, usage = { prompt_tokens: 10, completion_tokens: 5 }) =>
  ({ id: "x", object: "chat.completion", choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }], usage });

type Reply = { status: number; body?: unknown; headers?: Record<string, string> } | Error;
/** Scripted upstream: map host -> queue of replies (last one repeats). Records every call. */
export function fakeFetch(script: Record<string, Reply[]>) {
  const calls: Array<{ host: string; url: string; body: Record<string, unknown>; headers: Record<string, string> }> = [];
  const f = (async (url: string | URL, init?: RequestInit) => {
    const u = new URL(String(url));
    calls.push({ host: u.host, url: String(url), body: JSON.parse(String(init?.body ?? "{}")), headers: init?.headers as Record<string, string> });
    const q = script[u.host] ?? [{ status: 500, body: { error: "unscripted" } }];
    const r = q.length > 1 ? q.shift()! : q[0]!;
    if (r instanceof Error) throw r;
    return new Response(typeof r.body === "string" ? r.body : JSON.stringify(r.body ?? {}), { status: r.status, headers: { "content-type": "application/json", ...(r.headers ?? {}) } });
  }) as typeof fetch;
  return { fetch: f, calls };
}
