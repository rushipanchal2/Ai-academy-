"use client";

import { useActionState } from "react";
import { updatePassword } from "../actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/forms/field";
import { FormStatus } from "@/components/forms/form-status";
import type { ActionState } from "@/lib/validation";

export default function UpdatePasswordPage() {
  const [state, action, pending] = useActionState<ActionState, FormData>(updatePassword, {});
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Set a new password</h1>
      <form action={action} className="grid gap-4" noValidate>
        <Field id="password" label="New password" errors={state.fieldErrors?.password}>
          <Input id="password" name="password" type="password" autoComplete="new-password" required maxLength={72} />
        </Field>
        <Field id="confirm" label="Confirm password" errors={state.fieldErrors?.confirm}>
          <Input id="confirm" name="confirm" type="password" autoComplete="new-password" required maxLength={72} />
        </Field>
        <FormStatus state={state} />
        <Button type="submit" disabled={pending}>{pending ? "Saving…" : "Update password"}</Button>
      </form>
    </>
  );
}
