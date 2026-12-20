"use server";
import { redirect } from "next/navigation";
import { action } from "@/lib/action";
import { createClient } from "@/lib/supabase/server";
import { bindReferralFromCookie } from "@/lib/referrals/attribution";
import { safeNextPath } from "@academy/shared/rbac";
import { publicEnv } from "@/lib/env";
import { oauthStartSchema, otpRequestSchema, otpVerifySchema } from "@/lib/validation/auth";
import { rateLimitAll, requestIp, tooManyMessage } from "@/lib/security/rate-limit";

// Two layers: our Postgres limits per IP *and* per address (inbox bombing, 6-digit brute force), then Supabase
// Auth's own project-wide limits. Limits live in ratelimit.policies.

export const requestOtp = action({ schema: otpRequestSchema, roles: "public" }, async ({ email, next }) => {
  const ip = await requestIp();
  const rl = await rateLimitAll([["otp_request_ip", `ip:${ip}`], ["otp_request_email", `email:${email}`]]);
  if (!rl.ok) return { status: "error", message: tooManyMessage(rl.retryAfter) };
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: {
      shouldCreateUser: true,
      emailRedirectTo: `${publicEnv.NEXT_PUBLIC_SITE_URL}/auth/confirm?next=${encodeURIComponent(safeNextPath(next))}`,
    },
  });
  // Don't reveal whether the account exists; only surface rate limiting.
  if (error && error.status === 429) return { status: "error", message: "Too many attempts. Try again in a minute." };
  return { status: "ok", message: "Check your inbox for a 6-digit code.", data: { email } };
});

export const verifyOtp = action({ schema: otpVerifySchema, roles: "public" }, async ({ email, token, next }) => {
  const ip = await requestIp();
  const rl = await rateLimitAll([["otp_verify_ip", `ip:${ip}`], ["otp_verify_email", `email:${email}`]]);
  if (!rl.ok) return { status: "error", message: tooManyMessage(rl.retryAfter), fieldErrors: { token: ["Too many attempts"] } };
  const supabase = await createClient();
  const { error } = await supabase.auth.verifyOtp({ email, token, type: "email" });
  if (error) return { status: "error", message: "That code is invalid or has expired.", fieldErrors: { token: ["Invalid code"] } };
  await bindReferralFromCookie(supabase);
  redirect(safeNextPath(next));
});

// Supabase answers /authorize for a disabled provider with a raw JSON 400 ("provider is not enabled"), which the
// browser shows instead of our page. Check the project's public auth settings first and fail inside the form.
async function providerEnabled(provider: string): Promise<boolean> {
  try {
    const res = await fetch(`${publicEnv.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/settings`, {
      headers: { apikey: publicEnv.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY },
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return true; // can't tell; let Supabase decide
    const body = (await res.json()) as { external?: Record<string, boolean> };
    return body.external?.[provider] !== false;
  } catch {
    return true;
  }
}

export const signInWithOAuth = action({ schema: oauthStartSchema, roles: "public", limit: "oauth_ip" }, async ({ provider, next }) => {
  if (!(await providerEnabled(provider))) {
    return { status: "error", message: "Google sign-in isn't set up yet. Use the email code below." };
  }
  const supabase = await createClient();
  // Never derive the callback from request headers (host-header injection). Add each URL to Supabase's redirect allow-list.
  const redirectTo = `${publicEnv.NEXT_PUBLIC_SITE_URL}/auth/callback?next=${encodeURIComponent(safeNextPath(next))}`;
  const { data, error } = await supabase.auth.signInWithOAuth({ provider, options: { redirectTo } });
  if (error || !data.url) return { status: "error", message: "Could not start Google sign-in." };
  redirect(data.url);
});
