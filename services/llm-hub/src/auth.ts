import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { HubStore, VirtualKey } from "./store.js";

export const KEY_PREFIX = "sk-omni-";
export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/** New virtual key: plaintext is returned once; only the sha256 is stored. */
export function generateKey() {
  const key = KEY_PREFIX + randomBytes(32).toString("base64url");
  return { key, hash: sha256(key), prefix: key.slice(0, 14) };
}

export const bearer = (h: string | undefined | null) => (h?.startsWith("Bearer ") ? h.slice(7).trim() : null);

/** Constant-time compare for the agent secret. */
export function secretMatches(expected: string, given: string | null): boolean {
  if (!given || expected.length < 32) return false;
  const a = Buffer.from(sha256(expected), "hex");
  const b = Buffer.from(sha256(given), "hex");
  return timingSafeEqual(a, b);
}

/** Key lookup with a 30 s cache: a revoked key stops working within 30 s without a DB hit per request. */
export class KeyResolver {
  private cache = new Map<string, { key: VirtualKey | null; at: number }>();
  constructor(private store: HubStore, private ttlMs = 30_000, private now = Date.now) {}

  async resolve(plaintext: string | null): Promise<VirtualKey | null> {
    if (!plaintext || !plaintext.startsWith(KEY_PREFIX) || plaintext.length > 128) return null;
    const hash = sha256(plaintext);
    const hit = this.cache.get(hash);
    let key: VirtualKey | null;
    if (hit && this.now() - hit.at < this.ttlMs) key = hit.key;
    else {
      key = await this.store.findKeyByHash(hash);
      if (this.cache.size > 1000) this.cache.clear();
      this.cache.set(hash, { key, at: this.now() });
    }
    if (!key || key.status !== "active") return null;
    if (key.expires_at && key.expires_at.getTime() <= this.now()) return null;
    return key;
  }
}
