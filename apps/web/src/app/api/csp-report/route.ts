import { logEvent } from "@/lib/observability/report";
import { limitRoute } from "@/lib/security/rate-limit";

/**
 * CSP violation reports (report-uri, application/csp-report or reports+json). Logged as structured lines so a
 * too-tight policy shows up in logs before users notice. Rate limited per IP; body capped; nothing is stored.
 */
export async function POST(request: Request) {
  const limited = await limitRoute(request, "csp_report_ip");
  if (limited) return limited;
  const raw = await request.text();
  if (raw.length > 16_000) return new Response(null, { status: 413 });
  try {
    const json = JSON.parse(raw) as unknown;
    const reports = Array.isArray(json) ? json.map((r) => (r as { body?: unknown }).body) : [(json as { "csp-report"?: unknown })["csp-report"]];
    for (const r of reports.slice(0, 10)) {
      if (!r || typeof r !== "object") continue;
      const v = r as Record<string, unknown>;
      const pick = (a: string, b: string) => String(v[a] ?? v[b] ?? "").split("?")[0].slice(0, 300);
      logEvent("warn", "csp violation", {
        directive: pick("effective-directive", "effectiveDirective"),
        blocked: pick("blocked-uri", "blockedURL"),
        document: pick("document-uri", "documentURL"),
      });
    }
  } catch { /* malformed: ignore */ }
  return new Response(null, { status: 204 });
}
