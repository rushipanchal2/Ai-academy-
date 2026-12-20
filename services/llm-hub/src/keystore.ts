import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/**
 * Envelope for provider keys at rest: AES-256-GCM under KEY_STORE_KEY (32 bytes, base64, env only).
 * Layout: version(1) | iv(12) | tag(16) | ciphertext. AAD binds a blob to its row (id + provider), so a ciphertext
 * copied onto another row fails to decrypt. The database never sees plaintext; the API never returns it.
 */
export type SecretPayload = { key?: string; vars: Record<string, string> };

const VERSION = 1;

export class KeyStore {
  readonly kekId: string;
  private key: Buffer;

  constructor(masterKeyB64: string) {
    const key = Buffer.from(masterKeyB64, "base64");
    if (key.length !== 32) throw new Error("KEY_STORE_KEY must be 32 bytes, base64 (openssl rand -base64 32)");
    this.key = key;
    this.kekId = createHash("sha256").update(key).digest("hex").slice(0, 12);
  }

  private aad(rowId: string, provider: string) {
    return Buffer.from(`llm-hub:${rowId}:${provider}`);
  }

  seal(rowId: string, provider: string, payload: SecretPayload): Buffer {
    const iv = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", this.key, iv);
    c.setAAD(this.aad(rowId, provider));
    const ct = Buffer.concat([c.update(JSON.stringify(payload), "utf8"), c.final()]);
    return Buffer.concat([Buffer.from([VERSION]), iv, c.getAuthTag(), ct]);
  }

  open(rowId: string, provider: string, blob: Buffer): SecretPayload {
    if (blob.length < 29 || blob[0] !== VERSION) throw new Error("unsupported key blob");
    const d = createDecipheriv("aes-256-gcm", this.key, blob.subarray(1, 13));
    d.setAAD(this.aad(rowId, provider));
    d.setAuthTag(blob.subarray(13, 29));
    const pt = Buffer.concat([d.update(blob.subarray(29)), d.final()]).toString("utf8");
    return JSON.parse(pt) as SecretPayload;
  }
}

export const hintOf = (secret: string | undefined) => (secret && secret.length >= 12 ? secret.slice(-4) : "");
