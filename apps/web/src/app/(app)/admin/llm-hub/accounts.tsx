"use client";
import { useActionState, useState } from "react";
import { CheckCircle2, CircleAlert, ExternalLink, KeyRound } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FieldError, Input, Label, NativeSelect } from "@/components/ui/input";
import { idleState, type ActionState } from "@/lib/action-state";
import type { HubAccount, HubProvider } from "@/lib/llm-hub";
import { accountOp, addAccount, rotateKey } from "./actions";

function Notice({ state }: { state: ActionState }) {
  if (state.status === "idle") return null;
  const ok = state.status === "ok";
  return (
    <p className={`flex items-start gap-2 text-sm ${ok ? "text-emerald-600 dark:text-emerald-400" : "text-destructive"}`} role="status">
      {ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden /> : <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />}
      {state.message}
    </p>
  );
}

/** Add a provider account. The key field is a password input; the form resets after a successful save. */
export function AddAccountForm({ providers }: { providers: HubProvider[] }) {
  const [state, formAction, pending] = useActionState(addAccount, idleState as ActionState);
  const choices = providers.filter((p) => p.apiKeyEnv || (p.requiresEnv?.length ?? 0) > 0);
  const [providerId, setProviderId] = useState(choices[0]?.provider ?? "");
  const p = choices.find((x) => x.provider === providerId);
  const hasPrimary = !!p?.accounts?.some((a) => a.mode === "primary");
  const err = state.status === "error" ? state.fieldErrors : undefined;
  return (
    <form action={formAction} className="grid gap-3 sm:grid-cols-6" autoComplete="off">
      <div className="flex flex-col gap-1.5 sm:col-span-2">
        <Label htmlFor="acc-provider">Provider</Label>
        <NativeSelect id="acc-provider" name="provider" value={providerId} onChange={(e) => setProviderId(e.target.value)}>
          {choices.map((c) => (
            <option key={c.provider} value={c.provider}>
              {c.provider} ({c.billing}{c.trainsOnData ? ", trains" : ""}) · {c.accounts?.length ?? 0} account{(c.accounts?.length ?? 0) === 1 ? "" : "s"}
            </option>
          ))}
        </NativeSelect>
        {p?.signup && (
          <a href={p.signup} target="_blank" rel="noreferrer noopener" className="flex items-center gap-1 text-xs text-primary hover:underline">
            Get a key <ExternalLink className="size-3" aria-hidden />
          </a>
        )}
      </div>
      <div className="flex flex-col gap-1.5 sm:col-span-2">
        <Label htmlFor="acc-label">Account name</Label>
        <Input id="acc-label" name="label" placeholder="e.g. gmail-2, work" required maxLength={32} />
        <FieldError errors={err?.label} />
      </div>
      <div className="flex flex-col gap-1.5 sm:col-span-2">
        <Label htmlFor="acc-mode">Role</Label>
        <NativeSelect id="acc-mode" name="mode" key={`${providerId}-${hasPrimary}`} defaultValue={hasPrimary ? "standby" : "primary"}>
          <option value="primary" disabled={hasPrimary}>primary{hasPrimary ? " (already set)" : ""}</option>
          <option value="standby">standby (failover)</option>
        </NativeSelect>
      </div>
      {p?.apiKeyEnv && (
        <div className="flex flex-col gap-1.5 sm:col-span-3">
          <Label htmlFor="acc-key">API key</Label>
          <Input id="acc-key" name="key" type="password" autoComplete="new-password" spellCheck={false} required placeholder={`same value you'd put in ${p.apiKeyEnv}`} />
          <FieldError errors={err?.key} />
        </div>
      )}
      {(p?.requiresEnv ?? []).map((v) => (
        <div key={`${providerId}-${v}`} className="flex flex-col gap-1.5 sm:col-span-3">
          <Label htmlFor={`acc-${v}`}>{v}</Label>
          <Input id={`acc-${v}`} name={`var_${v}`} spellCheck={false} required placeholder={v.endsWith("_URL") ? "https://…" : ""} />
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-3 sm:col-span-6">
        <Button type="submit" disabled={pending || !p}><KeyRound aria-hidden />{pending ? "Checking key…" : "Verify and save"}</Button>
        <label className="flex items-center gap-2 text-sm text-muted-foreground">
          <input type="checkbox" name="skipVerify" className="size-4" /> Save without a test call
        </label>
      </div>
      <p className="text-xs text-muted-foreground sm:col-span-6">
        One primary per provider. Extra accounts are standby: they take over only when the primary key errors or is revoked, never to stretch a daily quota.
        Saving makes one tiny test call (1 token) with the key, then stores it encrypted in the hub. It is never shown again.
      </p>
      <div className="sm:col-span-6"><Notice state={state} /></div>
    </form>
  );
}

function OpButton({ id, op, label, variant = "outline" }: { id: string; op: string; label: string; variant?: "outline" | "ghost" | "destructive" }) {
  const [state, formAction, pending] = useActionState(accountOp, idleState as ActionState);
  return (
    <form action={formAction} className="contents">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="op" value={op} />
      <Button type="submit" size="sm" variant={variant} disabled={pending} title={state.status !== "idle" ? state.message : undefined}>
        {pending ? "…" : label}
      </Button>
      {state.status !== "idle" && <span className={`text-xs ${state.status === "ok" ? "text-muted-foreground" : "text-destructive"}`}>{state.message}</span>}
    </form>
  );
}

function RotateForm({ id }: { id: string }) {
  const [state, formAction, pending] = useActionState(rotateKey, idleState as ActionState);
  const [open, setOpen] = useState(false);
  if (!open) return <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>Replace key</Button>;
  return (
    <form action={formAction} className="flex flex-wrap items-center gap-2" autoComplete="off">
      <input type="hidden" name="id" value={id} />
      <Input name="key" type="password" autoComplete="new-password" spellCheck={false} placeholder="new key" className="h-8 w-48" required />
      <Button type="submit" size="sm" disabled={pending}>{pending ? "…" : "Save"}</Button>
      {state.status !== "idle" && <span className={`text-xs ${state.status === "ok" ? "text-muted-foreground" : "text-destructive"}`}>{state.message}</span>}
    </form>
  );
}

const statusBadge = (a: HubAccount) =>
  !a.decryptable ? <Badge variant="destructive">re-enter key</Badge>
    : a.status === "active" ? <Badge>active</Badge>
      : a.status === "invalid" ? <Badge variant="destructive">key rejected</Badge>
        : <Badge variant="outline">disabled</Badge>;

const when = (iso: string | null) => (iso ? new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(new Date(iso)) : "never");

export function AccountActions({ a }: { a: HubAccount }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {statusBadge(a)}
      <OpButton id={a.id} op="verify" label="Verify" />
      {a.status !== "disabled" && (a.mode === "standby"
        ? <OpButton id={a.id} op="primary" label="Make primary" variant="ghost" />
        : <OpButton id={a.id} op="standby" label="Make standby" variant="ghost" />)}
      {a.status === "disabled"
        ? <>
          <OpButton id={a.id} op="enable" label="Enable" variant="ghost" />
          <OpButton id={a.id} op="remove" label="Remove" variant="destructive" />
        </>
        : <OpButton id={a.id} op="disable" label="Disable" variant="ghost" />}
      <RotateForm id={a.id} />
      <span className="text-xs text-muted-foreground">verified {when(a.lastVerifiedAt)}{a.lastError ? ` · ${a.lastError}` : ""}</span>
    </div>
  );
}
