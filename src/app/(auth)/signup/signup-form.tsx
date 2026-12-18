"use client";

import Link from "next/link";
import { useActionState } from "react";
import { signUp } from "../actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/forms/field";
import { FormStatus } from "@/components/forms/form-status";
import type { ActionState } from "@/lib/validation";

export function SignupForm() {
  const [state, action, pending] = useActionState<ActionState, FormData>(signUp, {});
  if (state.ok) return <FormStatus state={state} />;
  return (
    <form action={action} className="grid gap-4" noValidate>
      <Field id="fullName" label="Full name" errors={state.fieldErrors?.fullName}>
        <Input id="fullName" name="fullName" autoComplete="name" required maxLength={120} />
      </Field>
      <Field id="email" label="Email" errors={state.fieldErrors?.email}>
        <Input id="email" name="email" type="email" autoComplete="email" required />
      </Field>
      <Field
        id="password"
        label="Password"
        errors={state.fieldErrors?.password}
        hint="10+ characters with upper, lower case and a number."
      >
        <Input id="password" name="password" type="password" autoComplete="new-password" required maxLength={72} />
      </Field>
      <FormStatus state={state} />
      <Button type="submit" disabled={pending}>{pending ? "Creating…" : "Create account"}</Button>
      <p className="text-sm text-muted-foreground">
        Have an account? <Link href="/login" className="font-medium text-primary">Sign in</Link>
      </p>
    </form>
  );
}
