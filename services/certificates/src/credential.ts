import { createSign } from "node:crypto";
import { certUrls, type CertificateView } from "@academy/shared/certificates";
import type { SigningKey } from "./config.js";

/**
 * Open Badges 3.0 (1EdTech) OpenBadgeCredential, VCDM 2.0 context. Built deterministically from the database
 * snapshot, so every download of the same certificate yields the same credential body.
 * Recipient = salted SHA-256 of the email (IdentityObject), never the plain address.
 */
export const OB_CONTEXT = [
  "https://www.w3.org/ns/credentials/v2",
  "https://purl.imsglobal.org/spec/ob/v3p0/context-3.0.3.json",
] as const;

export type Issuer = { name: string; email?: string; siteUrl: string };

export function issuerProfile(i: Issuer, key: SigningKey | null) {
  const u = certUrls(i.siteUrl, "x");
  return {
    "@context": OB_CONTEXT,
    id: u.issuer,
    type: ["Profile"],
    name: i.name,
    url: i.siteUrl.replace(/\/$/, ""),
    ...(i.email ? { email: i.email } : {}),
    ...(key ? { publicKey: key.publicJwk } : {}),
  };
}

export function buildCredential(v: CertificateView, i: Issuer) {
  const u = certUrls(i.siteUrl, v.code);
  const level = v.course_level ? ` (${v.course_level})` : "";
  const criteria = "Complete every lesson of the course and pass each of its published exams, graded on AI Academy."
    + (v.score_pct !== null ? ` Final score ${v.score_pct}%.` : "");
  return {
    "@context": OB_CONTEXT,
    id: u.verify,
    type: ["VerifiableCredential", "OpenBadgeCredential"],
    issuer: { id: u.issuer, type: ["Profile"], name: i.name, url: i.siteUrl.replace(/\/$/, "") },
    validFrom: new Date(v.issued_at).toISOString(),
    name: `${v.course_title} - Certificate of Completion`,
    credentialSubject: {
      type: ["AchievementSubject"],
      identifier: [{
        type: "IdentityObject",
        identityHash: v.identity_hash,
        identityType: "emailAddress",
        hashed: true,
        salt: v.identity_salt,
      }],
      activityEndDate: new Date(v.completed_at).toISOString(),
      ...(v.score_pct !== null ? { result: [{ type: ["Result"], value: `${v.score_pct}%` }] } : {}),
      achievement: {
        id: u.achievement(v.course_slug),
        type: ["Achievement"],
        achievementType: "Certificate",
        name: v.course_title,
        description: `Certificate of completion for the course "${v.course_title}"${level}.`,
        criteria: { narrative: criteria },
        creator: { id: u.issuer, type: ["Profile"], name: i.name },
      },
    },
    evidence: [{ id: u.verify, type: ["Evidence"], name: "Public verification page", narrative: `Certificate ${v.code}` }],
  };
}

/** VC-JWT (Open Badges 3.0 section 8.2): RS256, public key as `jwk` in the header, credential as the payload. */
export function signCredential(cred: ReturnType<typeof buildCredential>, key: SigningKey): string {
  const header = { alg: "RS256", typ: "JWT", kid: key.kid, jwk: key.publicJwk };
  const payload = {
    ...cred,
    iss: cred.issuer.id,
    jti: cred.id,
    sub: cred.credentialSubject.identifier[0]!.identityHash,
    nbf: Math.floor(new Date(cred.validFrom).getTime() / 1000),
    iat: Math.floor(new Date(cred.validFrom).getTime() / 1000),
  };
  const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const input = `${enc(header)}.${enc(payload)}`;
  const sig = createSign("RSA-SHA256").update(input).sign(key.privateKey).toString("base64url");
  return `${input}.${sig}`;
}
