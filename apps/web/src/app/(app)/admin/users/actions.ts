"use server";
import { revalidatePath } from "next/cache";
import { action, dbErrorMessage } from "@/lib/action";
import { createClient } from "@/lib/supabase/server";
import { setRoleSchema, setSuspendedSchema } from "@/lib/validation/admin";

// Both RPCs re-check has_role('admin') in SQL, lock, enforce self/last-admin guards and write the audit row
// in the same transaction, so the action layer is a second check, not the only one.

export const setRole = action({ schema: setRoleSchema, roles: ["admin"] }, async ({ userId, role, grant }) => {
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_set_role", { _target: userId, _role: role, _grant: grant });
  if (error) return { status: "error", message: dbErrorMessage(error) };
  revalidatePath("/admin", "layout");
  return { status: "ok", message: grant ? `Granted ${role}` : `Revoked ${role}` };
});

export const setSuspended = action({ schema: setSuspendedSchema, roles: ["admin"] }, async ({ userId, suspended, reason }) => {
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_set_suspended", { _target: userId, _suspended: suspended, _reason: reason });
  if (error) return { status: "error", message: dbErrorMessage(error) };
  revalidatePath("/admin", "layout");
  return { status: "ok", message: suspended ? "User suspended" : "User reinstated" };
});
