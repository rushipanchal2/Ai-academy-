"use server";
import { redirect } from "next/navigation";
import { action } from "@/lib/action";
import { createClient } from "@/lib/supabase/server";
import { safeNextPath } from "@academy/shared/rbac";
import { publicEnv } from "@/lib/env";
import { oauthStartSchema, otpRequestSchema, otpVerifySchema } from "@/lib/validation/auth";

// Brute force / email bombing is throttled by Supabase Auth rate limits (per-IP + per-email).
// App-level limits (Upstash/Vercel KV) land in Phase 7.

export const requestOtp = action({ schema: otpRequestSchema, roles: "public" }, async ({ email, next }) => {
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
  const supabase = await createClient();
  const { error } = await supabase.auth.verifyOtp({ email, token, type: "email" });
  if (error) return { status: "error", message: "That code is invalid or has expired.", fieldErrors: { token: ["Invalid code"] } };
  redirect(safeNextPath(next));
});

export const signInWithOAuth = action({ schema: oauthStartSchema, roles: "public" }, async ({ provider, next }) => {
  const supabase = await createClient();
  // Never derive the callback from request headers (host-header injection). Add each URL to Supabase's redirect allow-list.
  const redirectTo = `${publicEnv.NEXT_PUBLIC_SITE_URL}/auth/callback?next=${encodeURIComponent(safeNextPath(next))}`;
  const { data, error } = await supabase.auth.signInWithOAuth({ provider, options: { redirectTo } });
  if (error || !data.url) return { status: "error", message: "Could not start Google sign-in." };
  redirect(data.url);
});
