import { connection } from "next/server";

// Public liveness probe (excluded from the proxy matcher). `release` lets the deploy pipeline confirm the new build
// is the one serving before it promotes it (and roll back if not). Commit SHAs are public in this repo anyway.
export async function GET() {
  await connection(); // never prerendered: a cached 200 would hide a dead server
  return Response.json({ ok: true, release: process.env.APP_RELEASE || null }, { headers: { "cache-control": "no-store" } });
}
