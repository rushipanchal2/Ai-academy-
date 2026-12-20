import { connection } from "next/server";
import { certificatesRequest } from "@/lib/achievements/certificates";

/** Issuer profile (Open Badges `Profile`) with the RS256 public key verifiers use for our VC-JWTs. */
export async function GET() {
  await connection(); // per request: the key can rotate and the build has no service
  const res = await certificatesRequest("/v1/issuer", {});
  if (!res.ok) return Response.json({ error: "unavailable" }, { status: 502 });
  return new Response(res.body, { headers: { "content-type": "application/ld+json", "cache-control": "public, max-age=3600" } });
}
