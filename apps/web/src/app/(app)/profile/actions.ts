"use server";
import { revalidatePath } from "next/cache";
import { action, dbErrorMessage } from "@/lib/action";
import { createClient } from "@/lib/supabase/server";
import { profileUpdateSchema } from "@/lib/validation/profile";

export const updateProfile = action({ schema: profileUpdateSchema }, async (input, user) => {
  const supabase = await createClient();
  // RLS restricts to own row; column grants restrict which fields; DB trigger writes the audit diff.
  const { error } = await supabase.from("profiles").update(input).eq("id", user!.id);
  if (error) return { status: "error", message: dbErrorMessage(error) };
  revalidatePath("/", "layout");
  return { status: "ok", message: "Profile saved" };
});
