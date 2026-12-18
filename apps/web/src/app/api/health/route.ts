// Public liveness probe (excluded from the proxy matcher). Returns no data.
export function GET() {
  return Response.json({ ok: true });
}
