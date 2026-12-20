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
/** One credential set for a provider: the env key ("env") or a key-store account. */
export type Account = { id: string; label: string; mode: "primary" | "standby"; source: "env" | "store"; key?: string; vars: Record<string, string> };
/** A routable deployment = model x account. `id` is the model id for the env account, `model@label` otherwise. */
export type Target = z.infer<typeof model> & {
  id: string; modelId: string; providerId: string; providerRef: Provider; priority: number; account: Account; poolKey: string;
};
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

export const ENV_ACCOUNT_LABEL = "env";

export class Catalog {
  readonly providers = new Map<string, Provider>();
  /** Model targets bound to the env account (stable ids; used for config lookups). */
  readonly targets = new Map<string, Target>();
  readonly aliases = new Map<string, Alias>();
  private stored = new Map<string, Account[]>();

  constructor(readonly file: CatalogFile, private env: NodeJS.ProcessEnv = process.env) {
    for (const [id, p] of Object.entries(file.providers)) this.providers.set(id, { ...p, id });
    for (const [name, a] of Object.entries(file.aliases)) this.aliases.set(name, { ...a, name });
    for (const [id, m] of Object.entries(file.models)) {
      const p = this.providers.get(m.provider)!;
      this.targets.set(id, this.bind({ ...m, id, modelId: id, providerId: m.provider, providerRef: p, priority: 0 } as Target, this.envAccountRaw(p)));
    }
  }

  private envAccountRaw(p: Provider): Account {
    const vars = Object.fromEntries(p.requiresEnv.map((k) => [k, this.env[k] ?? ""]));
    return { id: ENV_ACCOUNT_LABEL, label: ENV_ACCOUNT_LABEL, mode: "primary", source: "env", key: p.apiKeyEnv ? this.env[p.apiKeyEnv] : undefined, vars };
  }

  private bind(t: Target, a: Account): Target {
    const env = a.source === "env";
    return { ...t, id: env ? t.modelId : `${t.modelId}@${a.label}`, account: a, poolKey: env ? `provider:${t.providerId}` : `provider:${t.providerId}@${a.label}` };
  }

  /** Replace key-store accounts (hub refresh / after an admin change). Only active ones should be passed in. */
  setStoredAccounts(rows: Array<Account & { provider: string }>) {
    const next = new Map<string, Account[]>();
    for (const r of rows) {
      if (!this.providers.has(r.provider) || r.label === ENV_ACCOUNT_LABEL) continue;
      const { provider, ...a } = r;
      next.set(provider, [...(next.get(provider) ?? []), { ...a, source: "store" }]);
    }
    this.stored = next;
  }

  /** Usable when it has the key (if the provider needs one) and every required var (own value, else env). */
  accountUsable(p: Provider, a: Account): boolean {
    if (p.apiKeyEnv && !a.key) return false;
    return p.requiresEnv.every((k) => !!(a.vars[k] || this.env[k]));
  }

  /**
   * Env account first, then key-store accounts (primary before standby, then label).
   * At most ONE primary per provider (policy, ADR 0002): extra accounts are failover-only, never pooled quota,
   * because stacking free tiers across accounts breaks provider terms. Any further primary is demoted to standby.
   */
  accounts(p: Provider): Account[] {
    const stored = [...(this.stored.get(p.id) ?? [])].sort((x, y) => Number(x.mode === "standby") - Number(y.mode === "standby") || x.label.localeCompare(y.label));
    let primary = false;
    return [this.envAccountRaw(p), ...stored].filter((a) => this.accountUsable(p, a)).map((a) => {
      if (a.mode !== "primary") return a;
      if (primary) return { ...a, mode: "standby" as const };
      primary = true;
      return a;
    });
  }

  /** Label of the account currently serving as primary for a provider, if any. */
  primaryAccount(p: Provider): string | undefined {
    return this.accounts(p).find((a) => a.mode === "primary")?.label;
  }

  /** A provider is usable when at least one account (env or key store) is. */
  providerAvailable(p: Provider): boolean {
    return this.accounts(p).length > 0;
  }
  apiKey(t: Target): string | undefined {
    return t.account.key;
  }
  baseUrl(t: Target | Provider): string {
    const p = "providerRef" in t ? t.providerRef : t;
    const vars = "providerRef" in t ? { ...this.env, ...Object.fromEntries(Object.entries(t.account.vars).filter(([, v]) => v)) } : this.env;
    return interpolate(p.baseUrl, vars).replace(/\/+$/, "");
  }

  /** Every routable target of one model (one per usable account). */
  expand(base: Target, priority = 0): Target[] {
    return this.accounts(base.providerRef).map((a) => ({ ...this.bind(base, a), priority }));
  }

  /** Look up a routable target by id (`model` or `model@label`). */
  target(id: string): Target | undefined {
    const [modelId, label = ENV_ACCOUNT_LABEL] = id.split("@", 2) as [string, string?];
    const base = this.targets.get(modelId);
    return base ? this.expand(base).find((t) => t.account.label === label) : undefined;
  }

  /** Ordered targets for an alias (priority = chain position), usable accounts only. */
  chain(aliasName: string): Target[] {
    const a = this.aliases.get(aliasName);
    if (!a) return [];
    return a.chain.flatMap((id, i) => this.expand(this.targets.get(id)!, i));
  }

  /** Env vars an operator can set, for docs, /internal/state and the providers CLI. */
  envVars(): Array<{ provider: string; vars: string[]; apiKeyEnv?: string; requiresEnv: string[]; billing: string; trainsOnData: boolean; terms: string; signup?: string; configured: boolean; accounts: Array<{ label: string; mode: string; source: string }> }> {
    return [...this.providers.values()].map((p) => ({
      provider: p.id,
      vars: [...(p.apiKeyEnv ? [p.apiKeyEnv] : []), ...p.requiresEnv],
      apiKeyEnv: p.apiKeyEnv,
      requiresEnv: p.requiresEnv,
      billing: p.billing,
      trainsOnData: p.trainsOnData,
      terms: p.terms,
      signup: p.signup,
      configured: this.providerAvailable(p),
      accounts: this.accounts(p).map((a) => ({ label: a.label, mode: a.mode, source: a.source })),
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
