import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { hasAnyRole } from "@academy/shared/rbac";
import type { AppRole, Profile } from "@/lib/database.types";

export type SessionUser = {
  id: string;
  email: string;
  roles: AppRole[];
  profile: Profile;
};

/**
 * Data Access Layer: the single place that turns cookies into an identity.
 * - getClaims() verifies the JWT (locally via JWKS with asymmetric keys, else via Auth server).
 * - Roles come from the DB (current_user_roles), not the JWT, so revocation is immediate.
 * Memoised per request with React cache().
 */
export const getSessionUser = cache(async (): Promise<SessionUser | null> => {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getClaims();
  const sub = data?.claims?.sub;
  if (error || !sub) return null;

  const [{ data: profile }, { data: roles }] = await Promise.all([
    supabase.from("profiles").select("*").eq("id", sub).maybeSingle(),
    supabase.rpc("current_user_roles"),
  ]);
  if (!profile) return null; // trigger not yet run / user deleted
  return { id: sub, email: profile.email, roles: profile.is_suspended ? [] : (roles ?? []), profile };
});

export async function requireUser(next?: string): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) redirect(next ? `/login?next=${encodeURIComponent(next)}` : "/login");
  if (user.profile.is_suspended) redirect("/suspended");
  return user;
}

/**
 * For pages/layouts: /login when unauthenticated, /forbidden when signed in without the role.
 * (next/navigation forbidden() is still canary-only in Next 16.5, hence the redirect.)
 */
export async function requireRole(roles: readonly AppRole[], next?: string): Promise<SessionUser> {
  const user = await requireUser(next);
  if (!hasAnyRole(user.roles, roles)) redirect("/forbidden");
  return user;
}
