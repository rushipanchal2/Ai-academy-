"use client";
import { useActionState } from "react";
import { SubmitButton } from "@/components/submit-button";
import { idleState, type ActionState } from "@/lib/action-state";
import { cn } from "@/lib/utils";

type Props = {
  action: (prev: ActionState, fd: FormData) => Promise<ActionState>;
  fields?: Record<string, string>;
  submit: React.ReactNode;
  pendingText?: string;
  variant?: React.ComponentProps<typeof SubmitButton>["variant"];
  size?: React.ComponentProps<typeof SubmitButton>["size"];
  className?: string;
  children?: React.ReactNode;
};

/** A small form bound to a server action: hidden fields + any inputs + one button, with ok/error feedback. */
export function InlineForm({ action, fields = {}, submit, pendingText, variant, size = "sm", className, children }: Props) {
  const [state, formAction] = useActionState(action, idleState);
  const fieldError = state.status === "error" ? Object.values(state.fieldErrors ?? {}).find((e) => e?.length)?.[0] : undefined;
  return (
    <form action={formAction} className="flex flex-col gap-1">
      {Object.entries(fields).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <div className={cn("flex flex-wrap items-center gap-2", className)}>
        {children}
        <SubmitButton size={size} variant={variant} pendingText={pendingText}>{submit}</SubmitButton>
      </div>
      {state.status === "error" && <p role="alert" className="text-xs text-destructive">{fieldError ?? state.message}</p>}
      {state.status === "ok" && state.message && <p role="status" className="text-xs text-muted-foreground">{state.message}</p>}
    </form>
  );
}
