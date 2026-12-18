"use client";
import { useActionState } from "react";
import { FieldError, Input, Label, NativeSelect, Textarea } from "@/components/ui/input";
import { SubmitButton } from "@/components/submit-button";
import { idleState } from "@/lib/action-state";
import { INDIAN_STATES } from "@/lib/indian-states";
import type { Profile } from "@/lib/database.types";
import { updateProfile } from "./actions";

export function ProfileForm({ profile }: { profile: Profile }) {
  const [state, formAction] = useActionState(updateProfile, idleState);
  const fe = state.status === "error" ? state.fieldErrors : undefined;
  const field = (name: keyof Profile, label: string, input: React.ReactNode, hint?: string) => (
    <div className="flex flex-col gap-2">
      <Label htmlFor={name}>{label}</Label>
      {input}
      {hint && !fe?.[name] && <p className="text-xs text-muted-foreground">{hint}</p>}
      <FieldError errors={fe?.[name]} />
    </div>
  );

  return (
    <form action={formAction} className="grid gap-5 sm:grid-cols-2">
      {field("full_name", "Full name", <Input id="full_name" name="full_name" defaultValue={profile.full_name ?? ""} maxLength={120} />, "Printed on certificates")}
      {field("phone_e164", "Mobile", <Input id="phone_e164" name="phone_e164" type="tel" defaultValue={profile.phone_e164 ?? ""} placeholder="98765 43210" />, "Used for WhatsApp class reminders")}
      <div className="sm:col-span-2">{field("headline", "Headline", <Input id="headline" name="headline" defaultValue={profile.headline ?? ""} maxLength={160} placeholder="ML Engineer @ …" />)}</div>
      <div className="sm:col-span-2">{field("bio", "Bio", <Textarea id="bio" name="bio" defaultValue={profile.bio ?? ""} maxLength={2000} />)}</div>
      <div className="sm:col-span-2">{field("avatar_url", "Avatar URL", <Input id="avatar_url" name="avatar_url" type="url" defaultValue={profile.avatar_url ?? ""} placeholder="https://…" />)}</div>
      {field("state_code", "State", (
        <NativeSelect id="state_code" name="state_code" defaultValue={profile.state_code ?? ""}>
          <option value="">Select…</option>
          {INDIAN_STATES.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
        </NativeSelect>
      ), "Determines CGST+SGST vs IGST on invoices")}
      {field("gstin", "GSTIN (optional)", <Input id="gstin" name="gstin" defaultValue={profile.gstin ?? ""} maxLength={15} className="uppercase" placeholder="27ABCDE1234F1Z5" />, "For B2B invoices")}
      <div className="flex items-center gap-3 sm:col-span-2">
        <SubmitButton pendingText="Saving…">Save profile</SubmitButton>
        <p aria-live="polite" className={state.status === "error" ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>
          {state.status !== "idle" ? state.message : ""}
        </p>
      </div>
    </form>
  );
}
