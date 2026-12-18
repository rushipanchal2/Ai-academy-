"use client";
import { useActionState } from "react";
import { Badge } from "@/components/ui/badge";
import { SubmitButton } from "@/components/submit-button";
import { idleState } from "@/lib/action-state";
import { ROLES, ROLE_LABEL } from "@academy/shared/rbac";
import type { AppRole } from "@/lib/database.types";
import { setRole, setSuspended } from "./actions";

export function RoleToggles({ userId, roles, isSelf }: { userId: string; roles: AppRole[]; isSelf: boolean }) {
  const [state, formAction] = useActionState(setRole, idleState);
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap gap-1">
        {ROLES.map((r) => {
          const has = roles.includes(r);
          const locked = isSelf && r === "admin";
          return (
            <form key={r} action={formAction}>
              <input type="hidden" name="userId" value={userId} />
              <input type="hidden" name="role" value={r} />
              <input type="hidden" name="grant" value={String(!has)} />
              <SubmitButton size="sm" variant={has ? "default" : "outline"} disabled={locked}
                title={locked ? "You can't remove your own admin role" : has ? `Revoke ${r}` : `Grant ${r}`}
                className="h-6 rounded-full px-2 text-xs" pendingText="…">
                {ROLE_LABEL[r]}
              </SubmitButton>
            </form>
          );
        })}
      </div>
      {state.status === "error" && <p className="text-xs text-destructive">{state.message}</p>}
    </div>
  );
}

export function SuspendToggle({ userId, suspended, isSelf }: { userId: string; suspended: boolean; isSelf: boolean }) {
  const [state, formAction] = useActionState(setSuspended, idleState);
  if (isSelf) return <Badge variant="outline">You</Badge>;
  return (
    <form action={formAction} className="flex flex-col items-start gap-1">
      <input type="hidden" name="userId" value={userId} />
      <input type="hidden" name="suspended" value={String(!suspended)} />
      <SubmitButton size="sm" variant={suspended ? "outline" : "destructive"} pendingText="…">
        {suspended ? "Reinstate" : "Suspend"}
      </SubmitButton>
      {state.status === "error" && <p className="text-xs text-destructive">{state.message}</p>}
    </form>
  );
}
