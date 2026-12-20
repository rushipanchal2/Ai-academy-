import { createPublicKey, createVerify, generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { signRequest, SIGNATURE_HEADER } from "@academy/shared/service-auth";
import type { CertificateView } from "@academy/shared/certificates";
import { createApp } from "../src/app.js";
import { assertSigningKeyShape, loadConfig, loadSigningKey } from "../src/config.js";
import { buildCredential } from "../src/credential.js";
import { qrPath } from "../src/pdf.js";

const SECRET = "s".repeat(40);
const pem = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const key = loadSigningKey(Buffer.from(pem).toString("base64"))!;
const issuer = { name: "AI Academy", siteUrl: "https://academy.example.in/" };

const cert: CertificateView = {
  id: "8a1b2c3d-0000-4000-8000-000000000001", code: "AIA-7K2MQ-9XZ4P", recipient_name: "Asha Rao", course_title: "Intro to LLM Engineering",
  course_slug: "intro-to-llm-engineering", course_level: "beginner", completed_at: "2026-12-19T10:00:00Z", issued_at: "2026-12-20T05:30:00Z",
  score_pct: 88, exams_passed: 2, identity_salt: "0123456789abcdef0123456789abcdef", identity_hash: `sha256$${"a".repeat(64)}`,
  revoked: false, revoked_at: null,
};

const app = createApp({ hmacSecret: SECRET, issuer, key, log: () => {} });
const call = (path: string, body: unknown, sign = true) => {
  const raw = JSON.stringify(body);
  return app.fetch(new Request(`http://x${path}`, {
    method: "POST", body: raw,
    headers: { "content-type": "application/json", ...(sign ? { [SIGNATURE_HEADER]: signRequest(SECRET, "POST", path, raw) } : {}) },
  }));
};

describe("certificates service", () => {
  it("refuses unsigned and invalid requests", async () => {
    expect((await call("/v1/pdf", { certificate: cert }, false)).status).toBe(401);
    expect((await call("/v1/pdf", { certificate: { ...cert, code: "nope" } })).status).toBe(422);
  });

  it("renders a PDF with the verify QR", async () => {
    const res = await call("/v1/pdf", { certificate: cert });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    const bytes = Buffer.from(await res.arrayBuffer());
    expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
    expect(qrPath("https://academy.example.in/verify/AIA-7K2MQ-9XZ4P").size).toBeGreaterThanOrEqual(25);
  }, 30_000);

  it("never renders or signs a revoked certificate", async () => {
    const revoked = { ...cert, revoked: true, revoked_at: "2026-12-21T00:00:00Z" };
    expect((await call("/v1/pdf", { certificate: revoked })).status).toBe(409);
    expect((await call("/v1/credential", { certificate: revoked, format: "jwt" })).status).toBe(409);
  });

  it("builds an Open Badges 3.0 credential with a hashed recipient", () => {
    const c = buildCredential(cert, issuer);
    expect(c["@context"][1]).toContain("ob/v3p0");
    expect(c.type).toEqual(["VerifiableCredential", "OpenBadgeCredential"]);
    expect(c.id).toBe("https://academy.example.in/verify/AIA-7K2MQ-9XZ4P");
    expect(c.credentialSubject.identifier[0]).toMatchObject({ hashed: true, identityType: "emailAddress", salt: cert.identity_salt });
    expect(JSON.stringify(c)).not.toContain("@test");
    expect(buildCredential(cert, issuer)).toEqual(c); // deterministic
  });

  it("signs a VC-JWT (RS256) verifiable with the published key", async () => {
    const res = await call("/v1/credential", { certificate: cert, format: "jwt" });
    expect(res.status).toBe(200);
    const jwt = await res.text();
    const [h, p, sig] = jwt.split(".") as [string, string, string];
    const header = JSON.parse(Buffer.from(h, "base64url").toString());
    expect(header).toMatchObject({ alg: "RS256", typ: "JWT", kid: key.kid });
    const payload = JSON.parse(Buffer.from(p, "base64url").toString());
    expect(payload).toMatchObject({ iss: "https://academy.example.in/api/certificates/issuer", jti: payload.id, sub: cert.identity_hash });
    const issuerDoc = await (await call("/v1/issuer", {})).json() as { publicKey: JsonWebKey };
    const pub = createPublicKey({ key: issuerDoc.publicKey, format: "jwk" });
    expect(createVerify("RSA-SHA256").update(`${h}.${p}`).verify(pub, Buffer.from(sig, "base64url"))).toBe(true);
  });

  it("config: production requires a signing key; small keys rejected", () => {
    const base = { INTERNAL_HMAC_SECRET: SECRET, SITE_URL: "https://a.in" };
    expect(() => loadConfig({ ...base, APP_ENV: "production" })).toThrow(/CERT_SIGNING_KEY/);
    expect(loadConfig({ ...base, APP_ENV: "test", CERT_SIGNING_KEY: "" }).CERT_SIGNING_KEY).toBeUndefined();
    expect(() => assertSigningKeyShape("rsa", 1024)).toThrow(/2048/);
    expect(() => assertSigningKeyShape("ec", 4096)).toThrow(/RSA/);
    expect(() => assertSigningKeyShape("rsa", 3072)).not.toThrow();
  });
});
