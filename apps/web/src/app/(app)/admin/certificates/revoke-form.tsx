"use client";
import { useActionState } from "react";
import { SubmitButton } from "@/components/submit-button";
import { Input } from "@/components/ui/input";
import { idleState } from "@/lib/action-state";
import { setCertificateRevoked } from "@/app/achievements/actions";

/** Revoke needs a reason (shown in the audit log, not on the public page); reinstate is one click. */
export function RevokeForm({ id, revoked }: { id: string; revoked: boolean }) {
  const [state, action] = useActionState(setCertificateRevoked, idleState);
  return (
    <form action={action} className="flex flex-col items-end gap-1">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="revoked" value={String(!revoked)} />
      <div className="flex gap-2">
        {!revoked && <Input name="reason" placeholder="Reason" aria-label="Reason for revoking" className="h-8 w-44" maxLength={500} required minLength={3} />}
        <SubmitButton size="sm" variant={revoked ? "outline" : "destructive"}>{revoked ? "Reinstate" : "Revoke"}</SubmitButton>
      </div>
      {state.status === "error" && <p role="alert" className="text-xs text-destructive">{state.fieldErrors?.reason?.[0] ?? state.message}</p>}
    </form>
  );
}
