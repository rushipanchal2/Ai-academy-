import "server-only";
import { randomBytes } from "node:crypto";
import { cache } from "react";
import { certificateView, normalizeCertCode, type CertificateView } from "@academy/shared/certificates";
import { SIGNATURE_HEADER, signRequest } from "@academy/shared/service-auth";
import { publicEnv } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";

/**
 * BFF -> certificates service (stateless PDF renderer + Open Badges signer). Same HMAC contract in both topologies:
 *  - CERTIFICATES_URL set (self-hosted compose): HTTP to the internal container, which holds CERT_SIGNING_KEY.
 *  - unset (free Vercel test deploy): the app runs in-process (`@academy/certificates/embedded`) with this env.
 * The certificate data always comes from the public verify RPC, never from the browser.
 */
type Fetcher = (req: Request) => Response | Promise<Response>;
let embedded: { fetch: Fetcher; secret: string } | undefined;

async function transport(): Promise<{ base: string; fetch: Fetcher; secret: string }> {
  const url = process.env.CERTIFICATES_URL;
  if (url) {
    const secret = process.env.INTERNAL_HMAC_SECRET;
    if (!secret) throw new Error("INTERNAL_HMAC_SECRET is required with CERTIFICATES_URL");
    return { base: url.replace(/\/$/, ""), fetch: (r) => fetch(r), secret };
  }
  if (!embedded) {
    // Both ends live in this process, so a per-process secret is fine when the deploy has none.
    const secret = process.env.INTERNAL_HMAC_SECRET ?? randomBytes(32).toString("hex");
    const mod = await import("@academy/certificates/embedded");
    const app = mod.embeddedCertificates({ ...process.env, INTERNAL_HMAC_SECRET: secret, SITE_URL: publicEnv.NEXT_PUBLIC_SITE_URL });
    embedded = { fetch: (r) => app.fetch(r), secret };
  }
  return { base: "http://certificates.internal", ...embedded };
}

export async function certificatesRequest(path: string, body: unknown): Promise<Response> {
  const raw = JSON.stringify(body);
  const t = await transport();
  return t.fetch(new Request(`${t.base}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", [SIGNATURE_HEADER]: signRequest(t.secret, "POST", path, raw) },
    body: raw,
    signal: AbortSignal.timeout(20_000),
  }));
}

/** Public lookup by code (anon-callable RPC). Returns null for malformed or unknown codes. */
export const getCertificate = cache(async (rawCode: string): Promise<CertificateView | null> => {
  const code = normalizeCertCode(rawCode);
  if (!code) return null;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("certificate_verify", { _code: code });
  if (error || !data) return null;
  const parsed = certificateView.safeParse(data);
  return parsed.success ? parsed.data : null;
});
