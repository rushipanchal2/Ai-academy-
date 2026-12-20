import { z } from "zod";
import { captureError } from "@/lib/observability/report";
import { limitRoute } from "@/lib/security/rate-limit";

/**
 * Browser error reports from error boundaries (components/report-error.tsx). Public by necessity (errors happen
 * signed out too), so: rate limited per IP, size-capped, Zod-parsed, path only (no query), and it never echoes input.
 * Errors that already have a server digest were captured server-side by instrumentation.ts and are skipped.
 */
const body = z.object({
  name: z.string().max(100).optional(),
  message: z.string().max(2000),
  stack: z.string().max(8000).optional(),
  path: z.string().max(300).regex(/^\//),
  digest: z.string().max(100).optional(),
});

export async function POST(request: Request) {
  const limited = await limitRoute(request, "client_error_ip");
  if (limited) return limited;
  const raw = await request.text();
  if (raw.length > 12_000) return new Response(null, { status: 413 });
  let json: unknown;
  try { json = JSON.parse(raw); } catch { return new Response(null, { status: 400 }); }
  const parsed = body.safeParse(json);
  if (!parsed.success) return new Response(null, { status: 400 });
  const { digest, path, ...e } = parsed.data;
  if (!digest) {
    const err = Object.assign(new Error(e.message), { name: e.name ?? "Error", stack: e.stack });
    await captureError(err, { source: "client", path: path.split("?")[0], extra: { ua: request.headers.get("user-agent")?.slice(0, 200) ?? null } });
  }
  return new Response(null, { status: 204 });
}
