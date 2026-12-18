"use server";

import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { type ActionState, fieldErrors, setRoleSchema, setSuspendedSchema } from "@/lib/validation";

// Postgres errors raised by the RPCs → safe user-facing text.
function rpcError(message: string | undefined): string {
  if (!message) return "Something went wrong.";
  if (message.includes("last admin")) return "Can't remove the last admin.";
  if (message.includes("suspend yourself")) return "You can't suspend yourself.";
  if (message.includes("user not found")) return "User not found.";
  if (message.includes("forbidden")) return "Not allowed.";
  return "Something went wrong.";
}

export async function setRole(_: ActionState, formData: FormData): Promise<ActionState> {
  await requireRole("admin"); // fast-fail; the RPC re-checks inside the transaction
  const parsed = setRoleSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error), error: "Invalid request." };

  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_set_role", {
    _user_id: parsed.data.userId,
    _role: parsed.data.role,
    _grant: parsed.data.grant,
  });
  if (error) return { error: rpcError(error.message) };
  revalidatePath("/admin/users");
  return { ok: true };
}

export async function setSuspended(_: ActionState, formData: FormData): Promise<ActionState> {
  await requireRole("admin");
  const parsed = setSuspendedSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "Invalid request." };

  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_set_suspended", {
    _user_id: parsed.data.userId,
    _suspended: parsed.data.suspended,
  });
  if (error) return { error: rpcError(error.message) };
  // Suspension blocks app access on next request; also revoke refresh tokens
  // via the Admin API in P7 (needs service role, kept out of the app for now).
  revalidatePath("/admin/users");
  return { ok: true };
}
