import { z } from "zod";
import { getCertificate, certificatesRequest } from "@/lib/achievements/certificates";
import { limitRoute } from "@/lib/security/rate-limit";

const query = z.object({ format: z.enum(["json", "jwt"]).catch("json") });

/** Open Badges 3.0 credential: JSON (unsigned body) or ?format=jwt (VC-JWT, RS256) for wallets and backpacks. */
export async function GET(req: Request, ctx: RouteContext<"/api/certificates/[code]/credential">) {
  const limited = await limitRoute(req, "cert_ip");
  if (limited) return limited;
  const { format } = query.parse(Object.fromEntries(new URL(req.url).searchParams));
  const cert = await getCertificate((await ctx.params).code);
  if (!cert) return Response.json({ error: "not_found" }, { status: 404 });
  if (cert.revoked) return Response.json({ error: "revoked" }, { status: 410 });
  const res = await certificatesRequest("/v1/credential", { certificate: cert, format });
  if (res.status === 503) return Response.json({ error: "signing_unconfigured" }, { status: 501 });
  if (!res.ok) return Response.json({ error: "unavailable" }, { status: 502 });
  const download = `certificate-${cert.code}.${format === "jwt" ? "jwt" : "json"}`;
  return new Response(res.body, {
    headers: {
      "content-type": format === "jwt" ? "application/vc+jwt" : "application/ld+json",
      "content-disposition": `inline; filename="${download}"`,
      "cache-control": "public, max-age=300",
      "x-robots-tag": "noindex",
    },
  });
}
