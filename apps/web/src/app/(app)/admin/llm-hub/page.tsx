import type { Metadata } from "next";
import { connection } from "next/server";
import { Activity, CircleAlert, KeyRound, Server } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { requireRole } from "@/lib/auth/dal";
import { hubAccounts, hubConfig, hubModels, hubState, hubUsage, type HubAccount, type HubModel, type HubState, type UsageRow } from "@/lib/llm-hub";
import { AccountActions, AddAccountForm } from "./accounts";
import { ContentRunner, Playground, ProbeButton, type AliasOption } from "./hub-forms";

export const metadata: Metadata = { title: "LLM hub" };
// Content drafts can take ~90 s (plus repair rounds) on free models.
export const maxDuration = 300;

const n = new Intl.NumberFormat("en-IN");
const settle = <T,>(p: Promise<T>) => p.then((v) => ({ ok: true as const, v }), (e: unknown) => ({ ok: false as const, e: e instanceof Error ? e.message : "error" }));

function Setup({ cfg }: { cfg: ReturnType<typeof hubConfig> }) {
  const row = (ok: boolean, name: string, hint: string) => (
    <li className="flex gap-2"><span className={ok ? "text-emerald-500" : "text-destructive"}>{ok ? "✓" : "✗"}</span><code>{name}</code><span className="text-muted-foreground">{hint}</span></li>
  );
  return (
    <Card>
      <CardHeader>
        <CardTitle>Connect the hub</CardTitle>
        <CardDescription>This page talks to services/llm-hub from the server only. Set these server env vars on the web app (never NEXT_PUBLIC_):</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="flex flex-col gap-1 text-sm">
          {row(cfg.url, "LLM_HUB_URL", "e.g. http://127.0.0.1:4000 locally, or your tunnel URL")}
          {row(cfg.key, "LLM_HUB_API_KEY", "keys create admin-console tier-free,tier-fast,tier-content,tier-smart,tier-code --content")}
          {row(cfg.agent, "LLM_HUB_AGENT_SECRET", "same value as the hub's AGENT_SECRET (health panel only)")}
        </ul>
      </CardContent>
    </Card>
  );
}

function stateBadge(state: string, configured: boolean) {
  if (!configured) return <Badge variant="outline" className="text-muted-foreground">no key</Badge>;
  if (state === "open") return <Badge variant="destructive">cooling down</Badge>;
  if (state === "half_open") return <Badge variant="secondary">trial</Badge>;
  return <Badge>healthy</Badge>;
}

function quotaText(t: HubState["targets"][number]) {
  const parts: string[] = [];
  const q = t.quota;
  if (t.limits?.rpd) parts.push(`${n.format(q?.dayRequests ?? 0)}/${n.format(t.limits.rpd)} req today`);
  else if (q) parts.push(`${n.format(q.dayRequests)} req today`);
  if (t.limits?.tpd) parts.push(`${n.format(q?.dayTokens ?? 0)}/${n.format(t.limits.tpd)} tok`);
  if (t.grant?.tokens) parts.push(`grant ${n.format(q?.lifeTokens ?? 0)}/${n.format(t.grant.tokens)} tok`);
  if (t.limits?.rpm) parts.push(`${q?.rpmUsed ?? 0}/${t.limits.rpm} rpm`);
  return parts.join(" · ") || "-";
}

function Health({ state, usage }: { state: HubState; usage: UsageRow[] | null }) {
  const configured = state.providers.filter((p) => p.configured);
  const targets = state.targets.filter((t) => t.kind === "chat").sort((a, b) => Number(b.configured) - Number(a.configured) || a.id.localeCompare(b.id));
  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-4">
        <div className="flex flex-col gap-1.5">
          <CardTitle className="flex items-center gap-2"><Activity className="size-4 text-primary" aria-hidden />Providers, circuits and quotas</CardTitle>
          <CardDescription>{configured.length} of {state.providers.length} providers have keys: {configured.map((p) => p.provider).join(", ") || "none yet"}.</CardDescription>
        </div>
        <ProbeButton />
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        <div className="flex flex-wrap gap-2">
          {state.aliases.map((a) => (
            <Badge key={a.name} variant={a.configured ? "default" : "outline"} title={a.description}>
              {a.name} · {a.configured}/{a.chain.length}
            </Badge>
          ))}
        </div>
        <div className="overflow-x-auto">
          <Table>
            <THead>
              <TR><TH>Model</TH><TH>Status</TH><TH>Billing</TH><TH>Latency (EWMA)</TH><TH>Quota used</TH></TR>
            </THead>
            <TBody>
              {targets.map((t) => (
                <TR key={t.id} className={t.configured ? "" : "opacity-50"}>
                  <TD><div className="font-medium">{t.id}</div><div className="font-mono text-xs text-muted-foreground">{t.model}{t.accountMode === "standby" ? " · standby" : ""}</div></TD>
                  <TD>{stateBadge(t.breaker.state, t.configured)}</TD>
                  <TD className="text-xs">{t.billing}{t.trainsOnData ? " · trains" : ""}{t.terms === "evaluation" ? " · eval terms" : ""}</TD>
                  <TD className="tabular-nums">{t.breaker.ewmaMs ? `${n.format(t.breaker.ewmaMs)} ms` : "-"}</TD>
                  <TD className="text-xs tabular-nums">{quotaText(t)}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </div>
        {usage && usage.length > 0 && (
          <div className="overflow-x-auto">
            <h3 className="mb-2 text-sm font-medium">Last 7 days</h3>
            <Table>
              <THead>
                <TR><TH>Alias</TH><TH>Provider</TH><TH>Requests</TH><TH>Tokens in / out</TH><TH>Fallback</TH><TH>Cache</TH><TH>p50 / p95</TH><TH>Errors</TH></TR>
              </THead>
              <TBody>
                {usage.map((u, i) => (
                  <TR key={i}>
                    <TD>{u.alias}</TD><TD>{u.provider ?? "-"}</TD><TD className="tabular-nums">{n.format(u.requests)}</TD>
                    <TD className="tabular-nums">{n.format(u.input_tokens ?? 0)} / {n.format(u.output_tokens ?? 0)}</TD>
                    <TD className="tabular-nums">{u.fallback_pct}%</TD><TD className="tabular-nums">{u.cache_hit_pct}%</TD>
                    <TD className="tabular-nums">{n.format(u.p50_ms ?? 0)} / {n.format(u.p95_ms ?? 0)} ms</TD><TD className="tabular-nums">{u.errors}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function Accounts({ state, accounts }: { state: HubState; accounts: { enabled: boolean; accounts: HubAccount[] } | null }) {
  const byProvider = new Map<string, HubAccount[]>();
  for (const a of accounts?.accounts ?? []) byProvider.set(a.provider, [...(byProvider.get(a.provider) ?? []), a]);
  const rows = state.providers.filter((p) => p.configured || byProvider.has(p.provider));
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><KeyRound className="size-4 text-primary" aria-hidden />Accounts and keys</CardTitle>
        <CardDescription>
          Connect provider accounts here instead of editing the hub&apos;s .env. Each account gets its own quota counters and circuit breaker.
          Keys are encrypted by the hub (AES-256-GCM) and can&apos;t be read back, only replaced.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        {!accounts?.enabled ? (
          <p className="rounded-xl border border-dashed p-3 text-sm text-muted-foreground">
            Key store is off. Set <code>KEY_STORE_KEY</code> on the hub (<code>openssl rand -base64 32</code>, keep a copy in your password manager) and restart it.
            Keys set as hub env vars keep working either way.
          </p>
        ) : (
          <AddAccountForm providers={state.providers} />
        )}
        {rows.length > 0 && (
          <div className="overflow-x-auto">
            <Table>
              <THead><TR><TH>Provider</TH><TH>Account</TH><TH>Role</TH><TH>Key</TH><TH>Status and actions</TH></TR></THead>
              <TBody>
                {rows.flatMap((p) => {
                  const env = p.accounts?.find((a) => a.source === "env");
                  const stored = byProvider.get(p.provider) ?? [];
                  return [
                    ...(env ? [(
                      <TR key={`${p.provider}-env`}>
                        <TD className="font-medium">{p.provider}</TD><TD>env</TD><TD>{env.mode}</TD>
                        <TD className="font-mono text-xs">{p.apiKeyEnv ?? p.vars.join(", ")}</TD>
                        <TD className="text-xs text-muted-foreground">from the hub&apos;s environment (edit .env to change)</TD>
                      </TR>
                    )] : []),
                    ...stored.map((a) => (
                      <TR key={a.id}>
                        <TD className="font-medium">{a.provider}</TD><TD>{a.label}</TD><TD>{a.mode}</TD>
                        <TD className="font-mono text-xs">{a.keyHint ? `…${a.keyHint}` : a.varNames.join(", ") || "-"}</TD>
                        <TD><AccountActions a={a} /></TD>
                      </TR>
                    )),
                  ];
                })}
              </TBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export default async function LlmHubPage() {
  await requireRole(["admin"], "/admin/llm-hub");
  await connection(); // live data: never prerender (hub calls read the clock)
  const cfg = hubConfig();
  const [models, state, usage, accounts] = await Promise.all([
    cfg.ready ? settle(hubModels()) : Promise.resolve({ ok: false as const, e: "not configured" }),
    cfg.agent && cfg.url ? settle(hubState()) : Promise.resolve(null),
    cfg.agent && cfg.url ? settle(hubUsage(7)) : Promise.resolve(null),
    cfg.agent && cfg.url ? settle(hubAccounts()) : Promise.resolve(null),
  ]);
  const aliases: AliasOption[] = models.ok
    ? models.v.map((m: HubModel) => ({ id: m.id, description: m.description, configured: m.configured_routes, kind: m.kind }))
    : [];

  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight"><Server className="size-5 text-primary" aria-hidden />LLM hub</h1>
        <p className="text-sm text-muted-foreground">Free-tier model routing with failover, quota spreading and privacy classes. Admin only; keys stay on the server.</p>
      </div>
      {!cfg.ready && <Setup cfg={cfg} />}
      {cfg.ready && !models.ok && (
        <p className="flex items-center gap-2 rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          <CircleAlert className="size-4" aria-hidden />{models.e}
        </p>
      )}
      {state && !state.ok && <p className="text-sm text-muted-foreground">Health panel unavailable: {state.e}</p>}
      {state?.ok && <Health state={state.v} usage={usage?.ok ? usage.v : null} />}
      {state?.ok && <Accounts state={state.v} accounts={accounts?.ok ? accounts.v : null} />}
      {models.ok && (
        <>
          <Playground aliases={aliases} />
          <ContentRunner aliases={aliases} />
        </>
      )}
    </>
  );
}
