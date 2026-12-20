import { Hono, type Context } from "hono";
import type { z } from "zod";
import { credentialRequest, issuerRequest, pdfRequest } from "@academy/shared/certificates";
import { SIGNATURE_HEADER, verifyRequest } from "@academy/shared/service-auth";
import type { SigningKey } from "./config.js";
import { buildCredential, issuerProfile, signCredential, type Issuer } from "./credential.js";
import { renderCertificatePdf } from "./pdf.js";

export type Deps = {
  hmacSecret: string;
  issuer: Issuer;
  key: SigningKey | null;
  log?: (level: "info" | "warn" | "error", msg: string, extra?: Record<string, unknown>) => void;
};

class Fail extends Error {
  constructor(public status: 400 | 401 | 409 | 422 | 503, public code: string, message: string) { super(message); }
}
const MAX_BODY = 16 * 1024;

/**
 * Stateless certificate renderer + Open Badges issuer. No database access: apps/web reads the certificate through
 * the public verify RPC and passes the snapshot in. Isolated so the signing key lives in one small process.
 */
export function createApp(d: Deps) {
  const app = new Hono();
  const log = d.log ?? ((level, msg, extra) => console[level === "info" ? "log" : level](JSON.stringify({ level, msg, ...extra })));

  async function signed<S extends z.ZodType>(c: Context, schema: S): Promise<z.output<S>> {
    const raw = await c.req.text();
    if (raw.length > MAX_BODY) throw new Fail(422, "payload_too_large", "Payload too large");
    if (!verifyRequest(d.hmacSecret, c.req.header(SIGNATURE_HEADER), "POST", c.req.path, raw)) throw new Fail(401, "unauthorized", "unauthorized");
    let json: unknown;
    try { json = JSON.parse(raw); } catch { throw new Fail(400, "invalid_json", "Invalid JSON"); }
    const parsed = schema.safeParse(json);
    if (!parsed.success) throw new Fail(422, "invalid_request", parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
    return parsed.data;
  }

  app.get("/health", (c) => c.json({ ok: true }));
  app.get("/ready", (c) => c.json({ ok: true, signing: Boolean(d.key) }));

  app.post("/v1/pdf", async (c) => {
    const { certificate } = await signed(c, pdfRequest);
    if (certificate.revoked) throw new Fail(409, "revoked", "This certificate has been revoked");
    const pdf = await renderCertificatePdf(certificate, d.issuer.name, d.issuer.siteUrl);
    return c.body(new Uint8Array(pdf), 200, {
      "content-type": "application/pdf",
      "content-disposition": `inline; filename="certificate-${certificate.code}.pdf"`,
    });
  });

  app.post("/v1/credential", async (c) => {
    const { certificate, format } = await signed(c, credentialRequest);
    if (certificate.revoked) throw new Fail(409, "revoked", "This certificate has been revoked");
    const cred = buildCredential(certificate, d.issuer);
    if (format === "json") return c.json(cred);
    if (!d.key) throw new Fail(503, "signing_unconfigured", "Signed credentials are not available yet");
    return c.body(signCredential(cred, d.key), 200, { "content-type": "application/vc+jwt" });
  });

  app.post("/v1/issuer", async (c) => {
    await signed(c, issuerRequest);
    return c.json(issuerProfile(d.issuer, d.key));
  });

  app.onError((err, c) => {
    if (err instanceof Fail) return c.json({ error: err.code, message: err.message }, err.status);
    log("error", "unhandled", { err: err.message, path: c.req.path });
    return c.json({ error: "internal" }, 500);
  });
  return app;
}
