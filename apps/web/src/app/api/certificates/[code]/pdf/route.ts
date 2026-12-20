import { getCertificate, certificatesRequest } from "@/lib/achievements/certificates";
import { limitRoute } from "@/lib/security/rate-limit";

/**
 * Public certificate PDF (anyone holding the code can verify it anyway). Data comes from the verify RPC; the
 * certificates service renders it. Revoked -> 410. Short public cache: revocation must show up quickly.
 */
export async function GET(request: Request, ctx: RouteContext<"/api/certificates/[code]/pdf">) {
  const limited = await limitRoute(request, "cert_ip");
  if (limited) return limited;
  const cert = await getCertificate((await ctx.params).code);
  if (!cert) return Response.json({ error: "not_found" }, { status: 404 });
  if (cert.revoked) return Response.json({ error: "revoked" }, { status: 410 });
  const res = await certificatesRequest("/v1/pdf", { certificate: cert });
  if (!res.ok) return Response.json({ error: "unavailable" }, { status: 502 });
  return new Response(res.body, {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": res.headers.get("content-disposition") ?? `inline; filename="certificate-${cert.code}.pdf"`,
      "cache-control": "public, max-age=300",
      "x-robots-tag": "noindex",
    },
  });
}
