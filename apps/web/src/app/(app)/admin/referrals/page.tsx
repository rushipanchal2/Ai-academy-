import type { Metadata } from "next";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Label, NativeSelect } from "@/components/ui/input";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { InlineForm } from "@/components/referrals/inline-form";
import { requireRole } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { formatDateTime, formatINR } from "@/lib/utils";
import { pctFromBp, type ReferralOverview, type StaffReferralAccount } from "@/lib/referrals/types";
import { updateReferralAccount, updateReferralSettings } from "@/app/referrals/actions";

export const metadata: Metadata = { title: "Referrals · Admin" };

const bpToPct = (bp: number) => String(bp / 100);
const paiseToRupees = (p: number) => String(p / 100);

function Field({ name, label, defaultValue, hint }: { name: string; label: string; defaultValue: string; hint?: string }) {
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={name} className="text-xs">{label}</Label>
      <Input id={name} name={name} defaultValue={defaultValue} inputMode="decimal" required className="h-8 w-32" />
      {hint && <p className="text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

export default async function AdminReferrals({ searchParams }: PageProps<"/admin/referrals">) {
  await requireRole(["admin"], "/admin/referrals");
  const raw = (await searchParams).q;
  const q = typeof raw === "string" ? raw.slice(0, 100) : "";
  const supabase = await createClient();
  const [{ data: ov, error: e1 }, { data: acc, error: e2 }] = await Promise.all([
    supabase.rpc("staff_referral_overview"),
    supabase.rpc("staff_referral_accounts", { _query: q || null, _limit: 200 }),
  ]);
  if (e1 || e2 || !ov) throw new Error("Could not load referrals");
  const s = (ov as unknown as ReferralOverview).settings;
  const rows = (acc ?? []) as unknown as StaffReferralAccount[];

  return (
    <div className="flex flex-col gap-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Referrals & affiliates</h1>
        <p className="text-sm text-muted-foreground">Program rules and per-account controls. Grant the Affiliate role under Users & roles for the affiliate rate and vanity codes.</p>
      </div>

      <section className="flex flex-col gap-3 rounded-xl border border-border p-4">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">Program settings</h2>
          <p className="text-xs text-muted-foreground">
            Changes apply to commissions accrued from now on; existing ones keep their rate. TDS defaults follow Income-tax Act 2025 s.393
            (ex-194H): confirm with your CA. Last changed {formatDateTime(s.updated_at)}.
          </p>
        </div>
        <InlineForm action={updateReferralSettings} submit="Save settings" size="default" className="items-end">
          <Field name="referralPct" label="Referral rate %" defaultValue={bpToPct(s.referral_rate_bp)} hint="any learner" />
          <Field name="affiliatePct" label="Affiliate rate %" defaultValue={bpToPct(s.affiliate_rate_bp)} />
          <Field name="attributionDays" label="Attribution days" defaultValue={String(s.attribution_days)} hint="after sign-up" />
          <Field name="holdDays" label="Hold days" defaultValue={String(s.hold_days)} hint="refund window" />
          <Field name="minWithdrawal" label="Min withdrawal ₹" defaultValue={paiseToRupees(s.min_withdrawal_paise)} />
          <Field name="tdsPct" label="TDS % (PAN)" defaultValue={bpToPct(s.tds_rate_bp)} />
          <Field name="tdsNoPanPct" label="TDS % (no PAN)" defaultValue={bpToPct(s.tds_no_pan_rate_bp)} />
          <Field name="tdsThreshold" label="TDS threshold ₹/FY" defaultValue={paiseToRupees(s.tds_threshold_paise)} />
        </InlineForm>
      </section>

      <section className="flex flex-col gap-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <h2 className="text-lg font-semibold tracking-tight">Accounts</h2>
          <form className="flex gap-2" action="/admin/referrals">
            <Input name="q" defaultValue={q} placeholder="Code, name or email" aria-label="Search accounts" className="w-64" />
            <Button type="submit" variant="outline">Search</Button>
          </form>
        </div>
        <Table>
          <THead><TR><TH>Account</TH><TH>Code</TH><TH className="text-right">Sign-ups</TH><TH className="text-right">Earned</TH><TH className="text-right">Balance</TH><TH>Payout</TH><TH>Status / rate override</TH></TR></THead>
          <TBody>
            {rows.length === 0 && <TR><TD colSpan={7} className="py-10 text-center text-sm text-muted-foreground">No accounts{q ? " match" : " yet"}.</TD></TR>}
            {rows.map((a) => (
              <TR key={a.user_id}>
                <TD><p className="font-medium">{a.full_name ?? "–"}</p><p className="text-xs text-muted-foreground">{a.email}</p></TD>
                <TD><span className="font-mono text-sm">{a.code}</span><p className="text-xs text-muted-foreground">{a.program}</p></TD>
                <TD className="text-right tabular-nums">{a.signups}</TD>
                <TD className="text-right tabular-nums">{formatINR(a.lifetime_paise)}</TD>
                <TD className="text-right tabular-nums">{formatINR(a.available_paise)}<p className="text-xs text-muted-foreground">{formatINR(a.pending_paise)} held</p></TD>
                <TD className="text-xs">{a.payout_method ?? "–"}{a.payout_method && !a.has_pan && <p className="text-muted-foreground">no PAN</p>}</TD>
                <TD>
                  {a.status === "suspended" && <Badge variant="destructive" className="mb-1">suspended: {a.status_reason}</Badge>}
                  <InlineForm action={updateReferralAccount} fields={{ userId: a.user_id }} submit="Save" variant="outline">
                    <NativeSelect name="status" defaultValue={a.status} aria-label="Status" className="h-8 w-28">
                      <option value="active">Active</option><option value="suspended">Suspended</option>
                    </NativeSelect>
                    <Input name="ratePct" defaultValue={a.rate_bp === null ? "" : bpToPct(a.rate_bp)} placeholder={pctFromBp(a.program === "affiliate" ? s.affiliate_rate_bp : s.referral_rate_bp)}
                      aria-label="Rate override %" className="h-8 w-20" inputMode="decimal" />
                    <Input name="reason" placeholder="Reason" aria-label="Reason" className="h-8 w-32" maxLength={500} />
                  </InlineForm>
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </section>
    </div>
  );
}
