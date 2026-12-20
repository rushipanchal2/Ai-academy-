import { createHash, createPrivateKey, createPublicKey, type JsonWebKey, type KeyObject } from "node:crypto";
import { z } from "zod";

const schema = z.object({
  PORT: z.coerce.number().int().default(8085),
  APP_ENV: z.enum(["development", "test", "production"]).default("development"),
  INTERNAL_HMAC_SECRET: z.string().min(32),
  SITE_URL: z.url(),
  ISSUER_NAME: z.string().min(2).max(120).default("AI Academy"),
  ISSUER_EMAIL: z.email().optional(),
  CERT_SIGNING_KEY: z.string().optional().transform((v) => (v?.trim() ? v.trim() : undefined)),
}).superRefine((c, ctx) => {
  if (c.APP_ENV === "production" && !c.CERT_SIGNING_KEY) {
    ctx.addIssue({ code: "custom", path: ["CERT_SIGNING_KEY"], message: "required in production (credentials must be signed)" });
  }
});
export type Config = z.infer<typeof schema>;
export const loadConfig = (env: NodeJS.ProcessEnv = process.env): Config => schema.parse(env);

export type SigningKey = { privateKey: KeyObject; publicJwk: JsonWebKey; kid: string };

/** RS256 needs RSA; refuse keys under 2048 bits. Separate so tests needn't generate weak keys. */
export function assertSigningKeyShape(type: string | undefined, bits: number | undefined): void {
  if (type !== "rsa") throw new Error("CERT_SIGNING_KEY must be an RSA key (RS256)");
  if ((bits ?? 0) < 2048) throw new Error("CERT_SIGNING_KEY must be at least 2048 bits");
}

/** Base64 of a PKCS#8 PEM (one env line), or the PEM itself. RSA >= 2048 bits only (Open Badges 3.0 VC-JWT uses RS256). */
export function loadSigningKey(raw: string | undefined): SigningKey | null {
  if (!raw) return null;
  const pem = raw.includes("-----BEGIN") ? raw.replace(/\\n/g, "\n") : Buffer.from(raw, "base64").toString("utf8");
  const privateKey = createPrivateKey(pem);
  assertSigningKeyShape(privateKey.asymmetricKeyType, privateKey.asymmetricKeyDetails?.modulusLength);
  const jwk = createPublicKey(privateKey).export({ format: "jwk" });
  const publicJwk: JsonWebKey = { kty: jwk.kty, n: jwk.n, e: jwk.e };
  // RFC 7638 thumbprint as the key id, so rotations are visible in issued JWTs.
  const kid = thumbprint(publicJwk);
  return { privateKey, publicJwk: { ...publicJwk, kid, alg: "RS256", use: "sig" }, kid };
}

function thumbprint(j: JsonWebKey): string {
  return createHash("sha256").update(JSON.stringify({ e: j.e, kty: j.kty, n: j.n })).digest("base64url");
}
