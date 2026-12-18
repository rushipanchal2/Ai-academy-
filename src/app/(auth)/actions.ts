"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { env } from "@/lib/env";
import { safeNext } from "@/lib/safe-redirect";
import {
  type ActionState,
  fieldErrors,
  forgotPasswordSchema,
  signInSchema,
  signUpSchema,
  updatePasswordSchema,
} from "@/lib/validation";

// Uniform message: don't leak whether an email is registered.
const GENERIC_AUTH_ERROR = "Invalid email or password.";

export async function signIn(_: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = signInSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({
    email: parsed.data.email,
    password: parsed.data.password,
  });
  if (error) {
    if (error.code === "email_not_confirmed") return { error: "Confirm your email first, then sign in." };
    return { error: GENERIC_AUTH_ERROR };
  }
  redirect(safeNext(parsed.data.next));
}

export async function signUp(_: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = signUpSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };

  const supabase = await createClient();
  const { error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: {
      // Only full_name is read by the DB trigger. Roles are never taken from metadata.
      data: { full_name: parsed.data.fullName },
      emailRedirectTo: new URL("/auth/confirm?next=/dashboard", env.NEXT_PUBLIC_SITE_URL).toString(),
    },
  });
  if (error && error.code !== "user_already_exists") {
    if (error.code === "weak_password") return { fieldErrors: { password: [error.message] } };
    return { error: "Couldn't create the account. Try again shortly." };
  }
  // Same response whether or not the email exists (enumeration resistance).
  return { ok: true, message: "Check your inbox to confirm your email." };
}

export async function requestPasswordReset(_: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = forgotPasswordSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };

  const supabase = await createClient();
  await supabase.auth.resetPasswordForEmail(parsed.data.email, {
    redirectTo: new URL("/auth/confirm?next=/update-password", env.NEXT_PUBLIC_SITE_URL).toString(),
  });
  return { ok: true, message: "If that email has an account, a reset link is on its way." };
}

export async function updatePassword(_: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = updatePasswordSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };

  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims?.sub) redirect("/login");

  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) {
    if (error.code === "same_password") return { fieldErrors: { password: ["Choose a different password."] } };
    if (error.code === "reauthentication_needed")
      return { error: "Your reset link expired. Request a new one." };
    return { error: "Couldn't update the password." };
  }
  // Kill other sessions after a password change.
  await supabase.auth.signOut({ scope: "others" });
  redirect("/dashboard?password=updated");
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut({ scope: "local" });
  redirect("/login");
}
