"use client";

import { useActionState } from "react";
import { updateProfile } from "./actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Field } from "@/components/forms/field";
import { FormStatus } from "@/components/forms/form-status";
import type { Profile } from "@/lib/database.types";
import type { ActionState } from "@/lib/validation";

export function ProfileForm({ profile }: { profile: Profile }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(updateProfile, {});
  return (
    <form action={action} className="grid max-w-xl gap-4" noValidate>
      <Field id="email" label="Email" hint="Managed by your sign-in. Contact support to change it.">
        <Input id="email" value={profile.email} disabled readOnly />
      </Field>
      <Field id="fullName" label="Full name" errors={state.fieldErrors?.fullName}>
        <Input id="fullName" name="fullName" defaultValue={profile.full_name ?? ""} maxLength={120} required />
      </Field>
      <Field id="headline" label="Headline" errors={state.fieldErrors?.headline}>
        <Input id="headline" name="headline" defaultValue={profile.headline ?? ""} maxLength={160} />
      </Field>
      <Field id="phone" label="Phone" errors={state.fieldErrors?.phone} hint="E.164 format, e.g. +919876543210">
        <Input id="phone" name="phone" type="tel" defaultValue={profile.phone ?? ""} autoComplete="tel" />
      </Field>
      <Field id="avatarUrl" label="Avatar URL" errors={state.fieldErrors?.avatarUrl}>
        <Input id="avatarUrl" name="avatarUrl" type="url" defaultValue={profile.avatar_url ?? ""} />
      </Field>
      <Field id="bio" label="Bio" errors={state.fieldErrors?.bio}>
        <Textarea id="bio" name="bio" defaultValue={profile.bio ?? ""} maxLength={2000} />
      </Field>
      <FormStatus state={state} />
      <div><Button type="submit" disabled={pending}>{pending ? "Saving…" : "Save profile"}</Button></div>
    </form>
  );
}
