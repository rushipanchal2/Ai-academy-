import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import type { AppRole, Profile } from "@/lib/database.types";

export type Session = {
  userId: string;
  email: string;
  profile: Profile;
  roles: AppRole[];
};

/**
 * Per-request memoized session. Roles come from the DB (not JWT claims) so a
 * revocation takes effect on the next request instead of at token expiry.
 * Cost: one PK lookup + one indexed lookup per request.
 */
export const getSession = cache(async (): Promise<Session | null> => {
  const supabase = await createClient();
  const { data: claimsData, error } = await supabase.auth.getClaims();
  const sub = claimsData?.claims?.sub;
  if (error || !sub) return null;

  const [{ data: profile }, { data: roleRows }] = await Promise.all([
    supabase.from("profiles").select("*").eq("id", sub).maybeSingle(),
    supabase.from("user_roles").select("role").eq("user_id", sub),
  ]);
  if (!profile) return null;

  return {
    userId: sub,
    email: profile.email,
    profile,
    roles: (roleRows ?? []).map((r) => r.role),
  };
});

export async function requireUser(): Promise<Session> {
  const session = await getSession();
  if (!session) redirect("/login");
  if (session.profile.is_suspended) redirect("/suspended");
  return session;
}

export async function requireRole(...allowed: AppRole[]): Promise<Session> {
  const session = await requireUser();
  if (!allowed.some((r) => session.roles.includes(r))) redirect("/dashboard?denied=1");
  return session;
}

export const hasRole = (session: Session, role: AppRole) => session.roles.includes(role);
