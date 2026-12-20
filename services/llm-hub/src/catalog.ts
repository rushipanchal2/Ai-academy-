import { readFileSync } from "node:fs";
import { z } from "zod";

/** Routing catalog: providers -> models (quota targets) -> aliases (ordered chains). Loaded from config/routes.json. */

const limits = z.object({
  rpm: z.number().int().positive().optional(),
  rpd: z.number().int().positive().optional(),
  tpm: z.number().int().positive().optional(),
  tpd: z.number().int().positive().optional(),
}).strict();
const grant = z.object({ tokens: z.number().int().positive().optional(), requests: z.number().int().positive().optional() }).strict();

const provider = z.object({
  kind: z.enum(["openai", "anthropic"]),
  baseUrl: z.string().min(8),
  apiKeyEnv: z.string().regex(/^[A-Z][A-Z0-9_]*$/).optional(),
  requiresEnv: z.array(z.string().regex(/^[A-Z][A-Z0-9_]*$/)).default([]),
  billing: z.enum(["free", "trial", "paid", "local"]),
  trainsOnData: z.boolean(),
  terms: z.enum(["standard", "evaluation"]).default("standard"),
  resetTz: z.string().default("UTC"),
  limits: limits.optional(),
  grant: grant.optional(),
  headers: z.record(z.string(), z.string()).optional(),
  signup: z.url().optional(),
  notes: z.string().optional(),
}).strict();

const model = z.object({
  provider: z.string(),
  model: z.string().min(1),
  kind: z.enum(["chat", "embed"]).default("chat"),
  limits: limits.optional(),
  grant: grant.optional(),
  priceUsdPerM: z.object({ in: z.number().nonnegative(), out: z.number().nonnegative() }).optional(),
}).strict();

export const DATA_CLASSES = ["public", "standard", "private", "local"] as const;
const alias = z.object({
  dataClass: z.enum(DATA_CLASSES),
  strategy: z.enum(["priority", "headroom"]).default("priority"),
  timeoutMs: z.number().int().min(1000).max(300_000),
  kind: z.enum(["chat", "embed"]).default("chat"),
  description: z.string().optional(),
  chain: z.array(z.string()).min(1),
}).strict();

const catalogFile = z.object({
  $comment: z.string().optional(),
  providers: z.record(z.string().regex(/^[a-z0-9_]+$/), provider),
  models: z.record(z.string().regex(/^[a-z0-9_]+\/[a-z0-9._-]+$/), model),
  aliases: z.record(z.string().regex(/^[a-z0-9-]+$/), alias),
}).strict();

export type CatalogFile = z.infer<typeof catalogFile>;
export type Provider = z.infer<typeof provider> & { id: string };
export type Limits = z.infer<typeof limits>;
export type Grant = z.infer<typeof grant>;
export type Alias = z.infer<typeof alias> & { name: string };
export type Target = z.infer<typeof model> & { id: string; providerId: string; providerRef: Provider; priority: number };
export type DataClass = (typeof DATA_CLASSES)[number];

/** Static validation + privacy invariants. Throws with every violation listed. */
export function parseCatalog(raw: unknown): CatalogFile {
  const file = catalogFile.parse(raw);
  const errors: string[] = [];
  for (const [id, m] of Object.entries(file.models)) {
    if (!file.providers[m.provider]) errors.push(`model ${id}: unknown provider ${m.provider}`);
    if (!id.startsWith(`${m.provider}/`)) errors.push(`model ${id}: id must start with "${m.provider}/"`);
    if (m.provider === "anthropic" && m.kind === "embed") errors.push(`model ${id}: anthropic has no embeddings`);
  }
  for (const [name, a] of Object.entries(file.aliases)) {
    if (new Set(a.chain).size !== a.chain.length) errors.push(`alias ${name}: duplicate chain entries`);
    if (a.kind === "embed" && a.chain.length !== 1) errors.push(`alias ${name}: embed aliases must have exactly one model (vectors are not comparable across models)`);
    for (const id of a.chain) {
      const m = file.models[id];
      if (!m) { errors.push(`alias ${name}: unknown model ${id}`); continue; }
      if (m.kind !== a.kind) errors.push(`alias ${name}: ${id} is ${m.kind}, alias is ${a.kind}`);
      const p = file.providers[m.provider];
      if (!p) continue;
      // HARD PRIVACY BOUNDARY (PRD FR-06): private never reaches a provider that may train; local never leaves our hosts.
      if (a.dataClass === "private" && p.trainsOnData) errors.push(`alias ${name}: ${id} trains on data (forbidden for private)`);
      if (a.dataClass === "private" && !["paid", "local"].includes(p.billing)) errors.push(`alias ${name}: ${id} is ${p.billing} (private allows paid zero-training or local only)`);
      if (a.dataClass === "local" && p.billing !== "local") errors.push(`alias ${name}: ${id} is not local`);
    }
  }
  if (errors.length) throw new Error(`Invalid LLM hub catalog:\n- ${errors.join("\n- ")}`);
  return file;
}

const interpolate = (s: string, env: NodeJS.ProcessEnv) => s.replace(/\$\{([A-Z0-9_]+)\}/g, (_, k: string) => (env[k] ?? "").replace(/\/+$/, ""));

export class Catalog {
  readonly providers = new Map<string, Provider>();
  readonly targets = new Map<string, Target>();
  readonly aliases = new Map<string, Alias>();

  constructor(readonly file: CatalogFile, private env: NodeJS.ProcessEnv = process.env) {
    for (const [id, p] of Object.entries(file.providers)) this.providers.set(id, { ...p, id });
    for (const [name, a] of Object.entries(file.aliases)) this.aliases.set(name, { ...a, name });
    for (const [id, m] of Object.entries(file.models)) {
      this.targets.set(id, { ...m, id, providerId: m.provider, providerRef: this.providers.get(m.provider)!, priority: 0 });
    }
  }

  /** A provider is usable when its key and every required env var are set. */
  providerAvailable(p: Provider): boolean {
    if (p.apiKeyEnv && !this.env[p.apiKeyEnv]) return false;
    return p.requiresEnv.every((k) => !!this.env[k]);
  }
  apiKey(p: Provider): string | undefined {
    return p.apiKeyEnv ? this.env[p.apiKeyEnv] : undefined;
  }
  baseUrl(p: Provider): string {
    return interpolate(p.baseUrl, this.env).replace(/\/+$/, "");
  }

  /** Ordered targets for an alias (priority = chain position), configured providers only. */
  chain(aliasName: string): Target[] {
    const a = this.aliases.get(aliasName);
    if (!a) return [];
    return a.chain
      .map((id, i) => ({ ...this.targets.get(id)!, priority: i }))
      .filter((t) => this.providerAvailable(t.providerRef));
  }

  /** Env vars an operator can set, for docs and the /v1/providers listing. */
  envVars(): Array<{ provider: string; vars: string[]; billing: string; configured: boolean }> {
    return [...this.providers.values()].map((p) => ({
      provider: p.id,
      vars: [...(p.apiKeyEnv ? [p.apiKeyEnv] : []), ...p.requiresEnv],
      billing: p.billing,
      configured: this.providerAvailable(p),
    }));
  }
}

export function loadCatalog(path = new URL("../config/routes.json", import.meta.url), env: NodeJS.ProcessEnv = process.env): Catalog {
  return new Catalog(parseCatalog(JSON.parse(readFileSync(path, "utf8"))), env);
}

/** Calendar day in the provider's quota-reset timezone (Gemini resets at midnight Pacific). */
export function quotaDay(tz: string, now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}
