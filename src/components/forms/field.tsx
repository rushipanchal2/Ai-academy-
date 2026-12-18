import * as React from "react";
import { Label } from "@/components/ui/label";

export function Field({
  id,
  label,
  errors,
  hint,
  children,
}: {
  id: string;
  label: string;
  errors?: string[];
  hint?: string;
  children: React.ReactElement<{ "aria-invalid"?: boolean; "aria-describedby"?: string }>;
}) {
  const errId = `${id}-error`;
  const hintId = `${id}-hint`;
  const describedBy = [errors?.length ? errId : null, hint ? hintId : null].filter(Boolean).join(" ") || undefined;
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {React.cloneElement(children, { "aria-invalid": Boolean(errors?.length), "aria-describedby": describedBy })}
      {hint && !errors?.length ? <p id={hintId} className="text-xs text-muted-foreground">{hint}</p> : null}
      {errors?.length ? <p id={errId} className="text-xs text-destructive">{errors[0]}</p> : null}
    </div>
  );
}
