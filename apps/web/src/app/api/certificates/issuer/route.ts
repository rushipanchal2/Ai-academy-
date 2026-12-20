import { connection } from "next/server";
import { certificatesRequest } from "@/lib/achievements/certificates";
import { limitRoute } from "@/lib/security/rate-limit";

/** Issuer profile (Open Badges `Profile`) with the RS256 public key verifiers use for our VC-JWTs. */
export async function GET(request: Request) {
  await connection(); // per request: the key can rotate and the build has no service
  const limited = await limitRoute(request, "api_ip");
  if (limited) return limited;
  const res = await certificatesRequest("/v1/issuer", {});
  if (!res.ok) return Response.json({ error: "unavailable" }, { status: 502 });
  return new Response(res.body, { headers: { "content-type": "application/ld+json", "cache-control": "public, max-age=3600" } });
}
