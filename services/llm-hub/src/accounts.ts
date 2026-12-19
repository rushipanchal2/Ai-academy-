import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Account, Catalog, Provider, Target } from "./catalog.js";
import { hintOf, type KeyStore, type SecretPayload } from "./keystore.js";
import type { CredentialPatch, CredentialRow, HubStore } from "./store.js";
import { callChat, type Fetch } from "./upstream.js";

/**
 * Provider accounts ("connectors"): several API keys per provider, kept encrypted in llm_hub.provider_credentials.
 * Each account becomes its own set of routing targets (`model@label`) with its own quota counters and breaker.
 * Keys go in, never come out: every read returns metadata and a 4-character hint only.
 */

const LABEL = /^[a-z0-9][a-z0-9-]{0,31}$/;
const VAR_NAME = /^[A-Z][A-Z0-9_]*$/;

const varsSchema = z.record(z.string().regex(VAR_NAME), z.string().trim().max(300).regex(/^\S*$/, "no spaces")).default({});
export const createAccountBody = z.object({
  provider: z.string().regex(/^[a-z0-9_]+$/),
  label: z.string().trim().toLowerCase().regex(LABEL, "lowercase letters, digits and dashes (max 32), e.g. gmail-2").refine((l) => l !== "env", "env is reserved"),
  key: z.string().trim().min(8).max(1000).optional(),
  vars: varsSchema,
  mode: z.enum(["primary", "standby"]).default("standby"),
  skipVerify: z.boolean().default(false),
}).strict();
export const patchAccountBody = z.object({
  mode: z.enum(["primary", "standby"]).optional(),
  status: z.enum(["active", "disabled"]).optional(),
  key: z.string().trim().min(8).max(1000).optional(),
  vars: varsSchema.optional(),
}).strict();

export type AccountView = {
  id: string; provider: string; label: string; mode: string; status: string; source: "store";
  keyHint: string; varNames: string[]; createdAt: string; updatedAt: string; lastVerifiedAt: string | null; lastError: string | null;
  decryptable: boolean;
};
export type VerifyResult = { ok: boolean; status: number; detail: string; model?: string };

export class AccountError extends Error {
  constructor(readonly status: 400 | 404 | 409 | 422 | 503, message: string) { super(message); }
}

const iso = (d: Date | null) => (d ? d.toISOString() : null);

export class AccountService {
  private undecryptable = new Set<string>();

  constructor(
    private catalog: Catalog,
    private store: HubStore,
    /** Current master key first, then previous ones (rotation: rows are re-sealed under the current key on reload). */
    private keys: KeyStore[],
    private fetchImpl: Fetch = fetch,
  ) {}

  get enabled() { return this.keys.length > 0; }

  private validateVars(p: Provider, vars: Record<string, string>) {
    for (const [k, v] of Object.entries(vars)) {
      if (!p.requiresEnv.includes(k)) throw new AccountError(422, `${p.id} does not use ${k} (allowed: ${p.requiresEnv.join(", ") || "none"})`);
      if (k.endsWith("_URL") && v && !/^https?:\/\/[^\s/]+/.test(v)) throw new AccountError(422, `${k} must be an http(s) URL`);
    }
  }

  private open(row: CredentialRow): SecretPayload | null {
    for (const ks of this.keys) {
      if (ks.kekId !== row.kek_id) continue;
      try { return ks.open(row.id, row.provider_id, row.secret_enc); } catch { return null; }
    }
    return null;
  }

  /** Load active accounts into the catalog. Re-seals rows still under a previous master key. */
  async reload(): Promise<{ loaded: number; undecryptable: string[] }> {
    if (!this.enabled) { this.catalog.setStoredAccounts([]); return { loaded: 0, undecryptable: [] }; }
    const rows = await this.store.listCredentials();
    const current = this.keys[0]!;
    const accounts: Array<Account & { provider: string }> = [];
    this.undecryptable.clear();
    for (const r of rows) {
      const payload = this.open(r);
      if (!payload) { this.undecryptable.add(r.id); continue; }
      if (r.kek_id !== current.kekId) {
        await this.store.updateCredential(r.id, { secretEnc: current.seal(r.id, r.provider_id, payload), kekId: current.kekId, hint: r.secret_hint });
      }
      if (r.status !== "active") continue;
      accounts.push({ provider: r.provider_id, id: r.id, label: r.label, mode: r.mode, source: "store", key: payload.key, vars: payload.vars });
    }
    this.catalog.setStoredAccounts(accounts);
    return { loaded: accounts.length, undecryptable: [...this.undecryptable] };
  }

  async list(): Promise<AccountView[]> {
    const rows = await this.store.listCredentials();
    return rows.map((r) => ({
      id: r.id, provider: r.provider_id, label: r.label, mode: r.mode, status: r.status, source: "store" as const,
      keyHint: r.secret_hint, varNames: r.var_names, createdAt: r.created_at.toISOString(), updatedAt: r.updated_at.toISOString(),
      lastVerifiedAt: iso(r.last_verified_at), lastError: r.last_error,
      decryptable: this.keys.some((k) => k.kekId === r.kek_id) && !this.undecryptable.has(r.id),
    }));
  }

  /** One tiny chat call (max 1 token) on the provider's first chat model with this account's credentials. */
  async test(p: Provider, account: Account): Promise<VerifyResult> {
    const base = [...this.catalog.targets.values()].find((t) => t.providerId === p.id && t.kind === "chat");
    if (!base) return { ok: false, status: 0, detail: "provider has no chat model to test with" };
    const t: Target = { ...base, id: `${base.modelId}@${account.label}`, account, poolKey: `provider:${p.id}@${account.label}` };
    try {
      const r = await callChat(this.catalog, t, { model: base.modelId, messages: [{ role: "user", content: "Reply with OK" }], max_tokens: 1, temperature: 0 },
        AbortSignal.timeout(20_000), this.fetchImpl);
      if (r.ok) return { ok: true, status: r.status, detail: "key works", model: base.modelId };
      // 429 means the key authenticated but is rate limited right now: the key itself is fine.
      if (r.status === 429) return { ok: true, status: 429, detail: "key works (rate limited right now)", model: base.modelId };
      const detail = [401, 403].includes(r.status) ? "key rejected by provider" : `provider answered ${r.status}`;
      return { ok: false, status: r.status, detail, model: base.modelId };
    } catch (e) {
      return { ok: false, status: 0, detail: `could not reach provider: ${String(e).slice(0, 120)}` };
    }
  }

  async create(raw: unknown, actor: string | null): Promise<{ account: AccountView; verify: VerifyResult | null }> {
    if (!this.enabled) throw new AccountError(503, "key store disabled: set KEY_STORE_KEY on the hub");
    const b = createAccountBody.parse(raw);
    const p = this.catalog.providers.get(b.provider);
    if (!p) throw new AccountError(404, `unknown provider ${b.provider}`);
    if (p.apiKeyEnv && !b.key) throw new AccountError(422, `${p.id} needs an API key`);
    if (!p.apiKeyEnv && b.key) throw new AccountError(422, `${p.id} takes no API key`);
    this.validateVars(p, b.vars);
    const id = randomUUID();
    const account: Account = { id, label: b.label, mode: b.mode, source: "store", key: b.key, vars: b.vars };
    if (!this.catalog.accountUsable(p, account)) throw new AccountError(422, `${p.id} also needs: ${p.requiresEnv.join(", ")}`);
    this.assertOnePrimary(p, b.mode, null);
    let verify: VerifyResult | null = null;
    if (!b.skipVerify) {
      verify = await this.test(p, account);
      if (!verify.ok) throw new AccountError(422, `not saved: ${verify.detail}`);
    }
    const ks = this.keys[0]!;
    try {
      await this.store.insertCredential({ id, provider: p.id, label: b.label, mode: b.mode, secretEnc: ks.seal(id, p.id, { key: b.key, vars: b.vars }),
        kekId: ks.kekId, hint: hintOf(b.key), varNames: Object.keys(b.vars), createdBy: actor });
    } catch (e) {
      if (e instanceof Error && e.message === "duplicate") throw new AccountError(409, `${p.id} already has an account named ${b.label}`);
      throw e;
    }
    if (verify) await this.store.updateCredential(id, { verifiedNow: true, lastError: null });
    await this.store.agentAction("admin", "account.create", { provider: p.id, label: b.label, mode: b.mode, actor });
    await this.reload();
    return { account: (await this.list()).find((a) => a.id === id)!, verify };
  }

  private async row(id: string) {
    const r = (await this.store.listCredentials()).find((x) => x.id === id);
    if (!r) throw new AccountError(404, "account not found");
    return r;
  }

  async update(id: string, raw: unknown, actor: string | null): Promise<AccountView> {
    const b = patchAccountBody.parse(raw);
    const r = await this.row(id);
    const p = this.catalog.providers.get(r.provider_id);
    if (!p) throw new AccountError(404, `provider ${r.provider_id} is no longer in routes.json`);
    if (b.mode === "primary" || (b.status === "active" && r.mode === "primary")) this.assertOnePrimary(p, "primary", r.label);
    const patch: CredentialPatch = { mode: b.mode, status: b.status };
    if (b.key !== undefined || b.vars !== undefined) {
      if (!this.enabled) throw new AccountError(503, "key store disabled: set KEY_STORE_KEY on the hub");
      const prev = this.open(r);
      if (!prev && (b.key === undefined || (p.requiresEnv.length > 0 && b.vars === undefined))) {
        throw new AccountError(409, "stored key can't be decrypted with the current KEY_STORE_KEY: enter the key and vars again");
      }
      const next: SecretPayload = { key: b.key ?? prev?.key, vars: b.vars ?? prev?.vars ?? {} };
      this.validateVars(p, next.vars);
      const ks = this.keys[0]!;
      Object.assign(patch, { secretEnc: ks.seal(r.id, p.id, next), kekId: ks.kekId, hint: hintOf(next.key), varNames: Object.keys(next.vars), lastError: null });
      // A replaced key gets a fresh chance even if the old one was marked invalid.
      if (b.key !== undefined && r.status === "invalid" && !b.status) patch.status = "active";
    }
    await this.store.updateCredential(id, patch);
    await this.store.agentAction("admin", "account.update", { provider: r.provider_id, label: r.label, mode: b.mode, status: b.status, rotated: b.key !== undefined, actor });
    await this.reload();
    return (await this.list()).find((a) => a.id === id)!;
  }

  /** One primary per provider: a second account can only be standby (failover, not extra quota). */
  private assertOnePrimary(p: Provider, mode: "primary" | "standby", self: string | null) {
    if (mode !== "primary") return;
    const current = this.catalog.primaryAccount(p);
    if (current && current !== self) {
      throw new AccountError(409, `${p.id} already has a primary account (${current === "env" ? "env key" : current}); add this one as standby, or demote that one first`);
    }
  }

  /** Only disabled accounts can be removed: a two-step guard against deleting a live key by mistake. */
  async remove(id: string, actor: string | null) {
    const r = await this.row(id);
    if (r.status === "active") throw new AccountError(409, "disable the account before removing it");
    await this.store.removeCredential(id);
    await this.store.agentAction("admin", "account.remove", { provider: r.provider_id, label: r.label, actor });
    await this.reload();
  }

  async verify(id: string): Promise<VerifyResult> {
    const r = await this.row(id);
    const p = this.catalog.providers.get(r.provider_id);
    const payload = this.open(r);
    if (!p || !payload) return { ok: false, status: 0, detail: !p ? "provider no longer configured" : "can't decrypt with the current KEY_STORE_KEY" };
    const v = await this.test(p, { id: r.id, label: r.label, mode: r.mode, source: "store", key: payload.key, vars: payload.vars });
    const invalid = [401, 403].includes(v.status);
    await this.store.updateCredential(id, {
      ...(v.ok ? { verifiedNow: true, lastError: null } : { lastError: v.detail }),
      ...(invalid && r.status === "active" ? { status: "invalid" as const } : {}),
      ...(v.ok && r.status === "invalid" ? { status: "active" as const } : {}),
    });
    await this.reload();
    return v;
  }
}
