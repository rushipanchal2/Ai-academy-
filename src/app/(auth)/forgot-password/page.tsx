"use client";

import { useActionState } from "react";
import { requestPasswordReset } from "../actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/forms/field";
import { FormStatus } from "@/components/forms/form-status";
import type { ActionState } from "@/lib/validation";

export default function ForgotPasswordPage() {
  const [state, action, pending] = useActionState<ActionState, FormData>(requestPasswordReset, {});
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Reset password</h1>
      {state.ok ? (
        <FormStatus state={state} />
      ) : (
        <form action={action} className="grid gap-4" noValidate>
          <Field id="email" label="Email" errors={state.fieldErrors?.email}>
            <Input id="email" name="email" type="email" autoComplete="email" required />
          </Field>
          <FormStatus state={state} />
          <Button type="submit" disabled={pending}>{pending ? "Sending…" : "Send reset link"}</Button>
        </form>
      )}
    </>
  );
}
