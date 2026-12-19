import "server-only";
import { z } from "zod";

/**
 * Server-only client for services/llm-hub (BFF pattern). The browser never sees the hub URL or keys:
 * admin pages call server actions, which call the hub with a scoped virtual key (/v1) and the agent
 * secret (/internal, health only). Unset env = the admin page shows setup steps instead.
 */
const hubEnv = z.object({
  LLM_HUB_URL: z.url().optional(),
  LLM_HUB_API_KEY: z.string().startsWith("sk-omni-").optional(),
  LLM_HUB_AGENT_SECRET: z.string().min(32).optional(),
});

function env() {
  const e = hubEnv.safeParse({
    LLM_HUB_URL: process.env.LLM_HUB_URL || undefined,
    LLM_HUB_API_KEY: process.env.LLM_HUB_API_KEY || undefined,
    LLM_HUB_AGENT_SECRET: process.env.LLM_HUB_AGENT_SECRET || undefined,
  });
  return e.success ? e.data : {};
}

export function hubConfig() {
  const e = env();
  return { url: !!e.LLM_HUB_URL, key: !!e.LLM_HUB_API_KEY, agent: !!e.LLM_HUB_AGENT_SECRET, ready: !!(e.LLM_HUB_URL && e.LLM_HUB_API_KEY) };
}

export class HubError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function call(path: string, init: { method?: "GET" | "POST" | "PATCH" | "DELETE"; body?: unknown; auth: "key" | "agent"; timeoutMs?: number; actor?: string }) {
  const e = env();
  const secret = init.auth === "key" ? e.LLM_HUB_API_KEY : e.LLM_HUB_AGENT_SECRET;
  if (!e.LLM_HUB_URL || !secret) throw new HubError(init.auth === "key" ? "LLM_HUB_URL / LLM_HUB_API_KEY not set" : "LLM_HUB_AGENT_SECRET not set", 0);
  const started = Date.now();
  let res: Response;
  try {
    res = await fetch(`${e.LLM_HUB_URL.replace(/\/+$/, "")}${path}`, {
      method: init.method ?? "GET",
      headers: { authorization: `Bearer ${secret}`, "content-type": "application/json", ...(init.actor ? { "x-actor-id": init.actor } : {}) },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(init.timeoutMs ?? 15_000),
      cache: "no-store",
    });
  } catch (err) {
    const timeout = err instanceof Error && err.name === "TimeoutError";
    throw new HubError(timeout ? "Hub timed out" : "Hub unreachable (is it running, and is LLM_HUB_URL reachable from this server?)", 0);
  }
  const text = await res.text();
  let json: unknown = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* non-JSON error page */ }
  return { res, json, ms: Date.now() - started };
}

const errMsg = (json: unknown, status: number) => {
  const j = json as { error?: { message?: string } | string; issues?: Array<string | { path?: string; message?: string }> } | null;
  if (j?.issues?.length) return j.issues.map((i) => (typeof i === "string" ? i : `${i.path ? `${i.path}: ` : ""}${i.message ?? ""}`)).join("; ");
  if (typeof j?.error === "string") return j.error;
  return j?.error?.message ?? `HTTP ${status}`;
};

export type ChatResult = {
  content: string; provider: string | null; model: string | null; fallback: boolean; cache: string | null;
  latencyMs: number; promptTokens: number; completionTokens: number; requestId: string | null;
};

export async function hubChat(input: { alias: string; system?: string; prompt: string; temperature: number; maxTokens: number; sensitive: boolean }): Promise<ChatResult> {
  const messages = [...(input.system ? [{ role: "system", content: input.system }] : []), { role: "user", content: input.prompt }];
  const e = env();
  if (!e.LLM_HUB_URL || !e.LLM_HUB_API_KEY) throw new HubError("LLM_HUB_URL / LLM_HUB_API_KEY not set", 0);
  const started = Date.now();
  let res: Response;
  try {
    res = await fetch(`${e.LLM_HUB_URL.replace(/\/+$/, "")}/v1/chat/completions`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${e.LLM_HUB_API_KEY}`, "content-type": "application/json",
        ...(input.sensitive ? { "x-omnillm-data-class": "sensitive" } : {}),
      },
      body: JSON.stringify({ model: input.alias, messages, temperature: input.temperature, max_tokens: input.maxTokens }),
      signal: AbortSignal.timeout(100_000),
      cache: "no-store",
    });
  } catch {
    throw new HubError("Hub unreachable (is it running, and is LLM_HUB_URL reachable from this server?)", 0);
  }
  const json = (await res.json().catch(() => null)) as { choices?: Array<{ message?: { content?: string } }>; usage?: { prompt_tokens?: number; completion_tokens?: number } } | null;
  if (!res.ok) throw new HubError(errMsg(json, res.status), res.status);
  return {
    content: json?.choices?.[0]?.message?.content ?? "",
    provider: res.headers.get("x-omnillm-provider"), model: res.headers.get("x-omnillm-model"),
    fallback: res.headers.get("x-omnillm-fallback") === "true", cache: res.headers.get("x-omnillm-cache"),
    latencyMs: Date.now() - started, promptTokens: json?.usage?.prompt_tokens ?? 0, completionTokens: json?.usage?.completion_tokens ?? 0,
    requestId: res.headers.get("x-request-id"),
  };
}

export type HubModel = { id: string; kind: string; data_class: string; description: string; configured_routes: number };
export async function hubModels(): Promise<HubModel[]> {
  const { res, json } = await call("/v1/models", { auth: "key" });
  if (!res.ok) throw new HubError(errMsg(json, res.status), res.status);
  return (json as { data: HubModel[] }).data;
}

export type HubTarget = {
  id: string; provider: string; model: string; kind: string; configured: boolean; account?: string; accountMode?: string; billing: string; trainsOnData: boolean; terms: string;
  limits: { rpm?: number; rpd?: number; tpm?: number; tpd?: number } | null; grant: { tokens?: number; requests?: number } | null;
  breaker: { state: "closed" | "open" | "half_open"; failures: number; cooldownUntil: number | null; ewmaMs: number | null; lastSuccessAt: number | null };
  quota: { day: string; dayRequests: number; dayTokens: number; rpmUsed: number; lifeTokens: number; lifeRequests: number } | null;
};
export type HubAlias = { name: string; kind: string; dataClass: string; strategy: string; description: string; chain: string[]; configured: number };
export type HubProvider = {
  provider: string; vars: string[]; apiKeyEnv?: string; requiresEnv?: string[]; billing: string; trainsOnData?: boolean; terms?: string;
  signup?: string; configured: boolean; accounts?: Array<{ label: string; mode: string; source: string }>;
};
export type HubState = { providers: HubProvider[]; aliases: HubAlias[]; targets: HubTarget[]; keyStore?: boolean };

export async function hubState(): Promise<HubState> {
  const { res, json } = await call("/internal/state", { auth: "agent" });
  if (!res.ok) throw new HubError(errMsg(json, res.status), res.status);
  return json as HubState;
}

export type UsageRow = { alias: string; provider: string | null; requests: number; input_tokens: number; output_tokens: number; fallback_pct: number; cache_hit_pct: number; p50_ms: number; p95_ms: number; cost_usd: number; errors: number };
export async function hubUsage(days = 7): Promise<UsageRow[]> {
  const { res, json } = await call(`/internal/usage?days=${days}`, { auth: "agent" });
  if (!res.ok) throw new HubError(errMsg(json, res.status), res.status);
  return (json as { rows: UsageRow[] }).rows;
}

export type ContentJob = { id: string; kind: string; status: string; model: string | null; attempts: number; error: string | null; output: unknown; reused?: boolean };
export async function hubContentTask(body: { kind: "card_deck" | "quiz"; input: unknown; alias?: string; idempotencyKey?: string }): Promise<{ job: ContentJob; ms: number }> {
  const { res, json, ms } = await call("/v1/content/tasks", { method: "POST", body, auth: "key", timeoutMs: 280_000 });
  if (res.status === 502 && json && (json as ContentJob).status === "failed") return { job: json as ContentJob, ms };
  if (!res.ok) throw new HubError(errMsg(json, res.status), res.status);
  return { job: json as ContentJob, ms };
}

export async function hubProbe(): Promise<number> {
  const { res, json } = await call("/internal/agent/probe", { method: "POST", auth: "agent", timeoutMs: 120_000 });
  if (!res.ok) throw new HubError(errMsg(json, res.status), res.status);
  return (json as { results: unknown[] }).results.length;
}

// ------------------------------------------------------------ provider accounts (key store)
// Keys are write-only: they pass through this server once, to the hub, and are never read back or logged.
export type HubAccount = {
  id: string; provider: string; label: string; mode: "primary" | "standby"; status: "active" | "disabled" | "invalid";
  keyHint: string; varNames: string[]; createdAt: string; updatedAt: string; lastVerifiedAt: string | null; lastError: string | null; decryptable: boolean;
};
export type VerifyResult = { ok: boolean; status: number; detail: string; model?: string };

export async function hubAccounts(): Promise<{ enabled: boolean; accounts: HubAccount[] }> {
  const { res, json } = await call("/internal/accounts", { auth: "agent" });
  if (!res.ok) throw new HubError(errMsg(json, res.status), res.status);
  return json as { enabled: boolean; accounts: HubAccount[] };
}

export async function hubAddAccount(body: { provider: string; label: string; key?: string; vars: Record<string, string>; mode: "primary" | "standby"; skipVerify: boolean }, actor: string) {
  const { res, json } = await call("/internal/accounts", { method: "POST", body, auth: "agent", actor, timeoutMs: 30_000 });
  if (!res.ok) throw new HubError(errMsg(json, res.status), res.status);
  return json as { account: HubAccount; verify: VerifyResult | null };
}

export async function hubUpdateAccount(id: string, body: { mode?: "primary" | "standby"; status?: "active" | "disabled"; key?: string }, actor: string) {
  const { res, json } = await call(`/internal/accounts/${encodeURIComponent(id)}`, { method: "PATCH", body, auth: "agent", actor });
  if (!res.ok) throw new HubError(errMsg(json, res.status), res.status);
  return (json as { account: HubAccount }).account;
}

export async function hubRemoveAccount(id: string, actor: string) {
  const { res, json } = await call(`/internal/accounts/${encodeURIComponent(id)}`, { method: "DELETE", auth: "agent", actor });
  if (!res.ok) throw new HubError(errMsg(json, res.status), res.status);
}

export async function hubVerifyAccount(id: string) {
  const { res, json } = await call(`/internal/accounts/${encodeURIComponent(id)}/verify`, { method: "POST", auth: "agent", timeoutMs: 30_000 });
  if (!res.ok) throw new HubError(errMsg(json, res.status), res.status);
  return json as VerifyResult;
}
