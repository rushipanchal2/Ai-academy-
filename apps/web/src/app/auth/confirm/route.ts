import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { bindReferralFromCookie } from "@/lib/referrals/attribution";
import { safeNextPath } from "@academy/shared/rbac";

const query = z.object({
  token_hash: z.string().min(10).max(512),
  type: z.enum(["email", "magiclink", "signup", "email_change"]),
  next: z.string().max(512).optional(),
});

/** Magic-link leg of email OTP (email template must link to /auth/confirm?token_hash={{ .TokenHash }}&type=email). */
export async function GET(request: NextRequest) {
  const { origin } = request.nextUrl;
  const parsed = query.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!parsed.success) return NextResponse.redirect(`${origin}/login?error=auth`);

  const supabase = await createClient();
  const { error } = await supabase.auth.verifyOtp({ token_hash: parsed.data.token_hash, type: parsed.data.type });
  if (error) return NextResponse.redirect(`${origin}/login?error=auth`);
  await bindReferralFromCookie(supabase);
  return NextResponse.redirect(`${origin}${safeNextPath(parsed.data.next)}`);
}
