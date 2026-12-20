import { createHash } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { formatRefCookie, normalizeReferralCode, parseRefCookie, REF_COOKIE, REF_COOKIE_MAX_AGE_S } from "@academy/shared/referrals";
import { safeNextPath } from "@academy/shared/rbac";
import { createClient } from "@/lib/supabase/server";
import { limitRoute } from "@/lib/security/rate-limit";
import { clientIp } from "@/lib/security/client-ip";

const query = z.object({ next: z.string().max(300).optional() });

/**
 * Referral link: /r/<CODE>?next=/courses/<slug>. Records a click (deduped per visitor for 30 min by a daily-rotating
 * hash of IP + user agent, never the raw IP), then:
 *  - signed out: sets the first-touch `aia_ref` cookie (30 days); binding happens at sign-in;
 *  - signed in: binds right away (the RPC refuses existing customers, self-referral and re-binding).
 * Unknown or inactive codes just redirect. No auth required; the RPC is the only write and it is anon-safe.
 */
export async function GET(request: NextRequest, ctx: RouteContext<"/r/[code]">) {
  const { code: raw } = await ctx.params;
  const parsed = query.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  const next = safeNextPath(parsed.success ? parsed.data.next : undefined, "/courses");
  const res = NextResponse.redirect(new URL(next, request.nextUrl.origin));
  const code = normalizeReferralCode(raw);
  if (!code) return res;
  // Over the limit: still redirect (never break a link), just don't count the click or bind.
  if (await limitRoute(request, "referral_click_ip")) return res;

  const ip = clientIp(request.headers);   // trusted hop, not the client-controlled left-most XFF entry
  const ua = request.headers.get("user-agent") ?? "";
  const day = new Date().toISOString().slice(0, 10);
  const visitorHash = ip !== "unknown" || ua ? createHash("sha256").update(`${ip}|${ua}|${day}`).digest("hex") : null;

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("referral_track_click", { _code: code, _path: next, _visitor_hash: visitorHash });
  if (error || !data) return res;
  const clickId = (data as { click_id?: string }).click_id ?? null;

  const { data: claims } = await supabase.auth.getClaims();
  const existing = parseRefCookie(request.cookies.get(REF_COOKIE)?.value);
  if (!existing) {
    res.cookies.set(REF_COOKIE, formatRefCookie(code, clickId), {
      httpOnly: true, sameSite: "lax", secure: request.nextUrl.protocol === "https:", maxAge: REF_COOKIE_MAX_AGE_S, path: "/",
    });
  }
  if (claims?.claims?.sub) {
    // Already signed in: bind now from the cookie we just set (or the earlier first-touch one).
    await supabase.rpc("referral_attribute", { _code: existing?.code ?? code, _click_id: existing?.clickId ?? clickId, _source: "link" });
    res.cookies.delete(REF_COOKIE);
  }
  return res;
}

