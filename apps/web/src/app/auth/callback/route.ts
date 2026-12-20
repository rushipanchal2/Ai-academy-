import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { bindReferralFromCookie } from "@/lib/referrals/attribution";
import { safeNextPath } from "@academy/shared/rbac";

const query = z.object({ code: z.string().min(10).max(512), next: z.string().max(512).optional() });

/** OAuth (PKCE) return leg: exchange ?code for a session cookie. */
export async function GET(request: NextRequest) {
  const { origin } = request.nextUrl;
  const parsed = query.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!parsed.success) return NextResponse.redirect(`${origin}/login?error=auth`);

  const supabase = await createClient();
  const { error } = await supabase.auth.exchangeCodeForSession(parsed.data.code);
  if (error) return NextResponse.redirect(`${origin}/login?error=auth`);
  await bindReferralFromCookie(supabase);
  return NextResponse.redirect(`${origin}${safeNextPath(parsed.data.next)}`);
}
