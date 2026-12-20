import { z } from "zod";

/**
 * Phase 5 contracts: certificates (owned by the `achievements` schema + services/certificates) and the XP rules
 * shown in the UI. The database (achievements.xp_events) is the source of truth for XP; keep XP_RULES in sync.
 */
export const CERT_CODE_RE = /^AIA-[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$/;
/** Accepts user-typed codes ("aia-7k2mq-..."), returns the canonical form or null. */
export function normalizeCertCode(input: string): string | null {
  const c = input.trim().toUpperCase();
  return CERT_CODE_RE.test(c) ? c : null;
}

export const XP_RULES = { lesson: 10, course: 100, examPassed: "best % on the exam" } as const;
export const LEADERBOARD_PERIODS = ["week", "month", "all"] as const;
export type LeaderboardPeriod = (typeof LEADERBOARD_PERIODS)[number];

const iso = z.string().min(10);

/** What public.certificate_verify returns: only what is printed on the certificate + the salted email hash. */
export const certificateView = z.object({
  id: z.uuid(),
  code: z.string().regex(CERT_CODE_RE),
  recipient_name: z.string().min(1).max(120),
  course_title: z.string().min(1).max(160),
  course_slug: z.string().min(1).max(200),
  course_level: z.string().nullable(),
  completed_at: iso,
  issued_at: iso,
  score_pct: z.number().int().min(0).max(100).nullable(),
  exams_passed: z.number().int().min(0),
  identity_salt: z.string().regex(/^[0-9a-f]{32}$/),
  identity_hash: z.string().regex(/^sha256\$[0-9a-f]{64}$/),
  revoked: z.boolean(),
  revoked_at: iso.nullable(),
});
export type CertificateView = z.infer<typeof certificateView>;

// ---- web -> services/certificates (HMAC-signed, POST) ----
export const pdfRequest = z.object({ certificate: certificateView });
export const credentialRequest = z.object({ certificate: certificateView, format: z.enum(["json", "jwt"]).default("json") });
export const issuerRequest = z.object({});

/** Public URLs, derived from the site URL so the service and web agree. */
export const certUrls = (siteUrl: string, code: string) => {
  const base = siteUrl.replace(/\/$/, "");
  return {
    verify: `${base}/verify/${code}`,
    pdf: `${base}/api/certificates/${code}/pdf`,
    credential: `${base}/api/certificates/${code}/credential`,
    issuer: `${base}/api/certificates/issuer`,
    achievement: (slug: string) => `${base}/courses/${slug}#certificate`,
  };
};

/** LinkedIn "Add licence or certification" deep link (no API key needed). */
export function linkedInAddUrl(v: Pick<CertificateView, "course_title" | "issued_at" | "code">, org: string, verifyUrl: string): string {
  const d = new Date(v.issued_at);
  const q = new URLSearchParams({
    startTask: "CERTIFICATION_NAME", name: v.course_title, organizationName: org,
    issueYear: String(d.getUTCFullYear()), issueMonth: String(d.getUTCMonth() + 1), certUrl: verifyUrl, certId: v.code,
  });
  return `https://www.linkedin.com/profile/add?${q}`;
}
