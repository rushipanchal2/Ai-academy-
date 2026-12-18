"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { type ActionState, fieldErrors, profileSchema } from "@/lib/validation";

export async function updateProfile(_: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireUser();
  const parsed = profileSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };

  const supabase = await createClient();
  // Column grants restrict authenticated to these 5 columns; RLS restricts to own row.
  const { data, error } = await supabase
    .from("profiles")
    .update({
      full_name: parsed.data.fullName,
      headline: parsed.data.headline,
      bio: parsed.data.bio,
      phone: parsed.data.phone,
      avatar_url: parsed.data.avatarUrl,
    })
    .eq("id", session.userId)
    .select("id")
    .maybeSingle();

  if (error) return { error: error.code === "23514" ? "One of the fields is invalid." : "Couldn't save your profile." };
  if (!data) return { error: "Profile can't be edited right now." };
  revalidatePath("/settings/profile");
  return { ok: true, message: "Profile saved." };
}
