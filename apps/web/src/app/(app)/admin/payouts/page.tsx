import type { Metadata } from "next";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { InlineForm } from "@/components/referrals/inline-form";
import { requireRole } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { cn, formatDate, formatDateTime, formatINR } from "@/lib/utils";
import { pctFromBp, WITHDRAWAL_STATUS_VARIANT, type ReferralOverview, type StaffWithdrawal } from "@/lib/referrals/types";
import { withdrawalsQuery } from "@/lib/validation/referrals";
import { decideWithdrawal, markWithdrawalFailed, markWithdrawalPaid, recomputeCommission, reverseCommission } from "@/app/referrals/actions";

export const metadata: Metadata = { title: "Payouts · Admin" };

const FILTERS = [["open", "Open"], ["paid", "Paid"], ["rejected", "Rejected"], ["failed", "Failed"], ["cancelled", "Cancelled"]] as const;

function Tile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-xl font-semibold tabular-nums">{value}</p>
      {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function Destination({ w }: { w: StaffWithdrawal }) {
  const d = w.destination;
  return d.upi_vpa
    ? <p className="font-mono text-xs">{d.upi_vpa}</p>
    : <div className="font-mono text-xs"><p>{d.bank_account_name}</p><p>{d.bank_account_number} · {d.bank_ifsc}</p></div>;
}

export default async function AdminPayouts({ searchParams }: PageProps<"/admin/payouts">) {
  await requireRole(["admin"], "/admin/payouts");
  const { status = "open" } = withdrawalsQuery.parse(await searchParams);
  const supabase = await createClient();
  const [{ data: ov, error: e1 }, { data: ws, error: e2 }] = await Promise.all([
    supabase.rpc("staff_referral_overview"),
    supabase.rpc("staff_withdrawals", { _status: status, _limit: 200 }),
  ]);
  if (e1 || e2 || !ov) throw new Error("Could not load payouts");
  const o = ov as unknown as ReferralOverview;
  const rows = (ws ?? []) as unknown as StaffWithdrawal[];

  return (
    <div className="flex flex-col gap-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Payouts</h1>
        <p className="text-sm text-muted-foreground">
          Approve, pay (bank/UPI transfer, then record the UTR) or fail withdrawal requests. You cannot decide your own. Rejecting or
          failing returns the money to the wallet. Every step is in the <Link href="/admin/audit" className="text-primary hover:underline">audit log</Link>.
        </p>
      </div>

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Tile label="Awaiting decision" value={String(o.queue.requested)} hint={`${o.queue.approved} approved, unpaid`} />
        <Tile label="Open payouts (net)" value={formatINR(o.queue.open_net_paise)} />
        <Tile label="Wallet liability" value={formatINR(o.liability.available_paise)} hint={`${formatINR(o.liability.pending_paise)} on hold`} />
        <Tile label={`Paid FY ${o.fy.slice(0, 2)}-${o.fy.slice(2)}`} value={formatINR(o.paid_fy.net_paise)} hint={`TDS ${formatINR(o.paid_fy.tds_paise)}`} />
        <Tile label="Commissions, 30 days" value={formatINR(o.commissions_30d.amount_paise)} hint={`${o.commissions_30d.count} orders · ${o.signups_30d} sign-ups · ${o.clicks_30d} clicks`.replace(/\b1 (orders|sign-ups|clicks)/g, (_, w: string) => `1 ${w.slice(0, -1)}`)} />
      </section>

      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="mr-2 text-lg font-semibold tracking-tight">Withdrawals</h2>
          {FILTERS.map(([k, label]) => (
            <Link key={k} href={`/admin/payouts?status=${k}`}
              className={cn("rounded-full border px-3 py-1 text-xs", status === k ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground hover:text-foreground")}>
              {label}
            </Link>
          ))}
        </div>
        <Table>
          <THead><TR><TH>Requested</TH><TH>Payee</TH><TH>Pay to</TH><TH className="text-right">Gross</TH><TH className="text-right">TDS</TH><TH className="text-right">Net</TH><TH>Status</TH><TH /></TR></THead>
          <TBody>
            {rows.length === 0 && <TR><TD colSpan={8} className="py-10 text-center text-sm text-muted-foreground">Nothing here.</TD></TR>}
            {rows.map((w) => (
              <TR key={w.id}>
                <TD className="whitespace-nowrap">{formatDateTime(w.requested_at)}<p className="font-mono text-[11px] text-muted-foreground">{w.payout_reference}</p></TD>
                <TD>
                  <p className="font-medium">{w.full_name ?? "–"}</p><p className="text-xs text-muted-foreground">{w.email}</p>
                  <p className="text-xs text-muted-foreground">PAN {w.pan_masked ?? "none"}{w.account_status === "suspended" && <Badge variant="destructive" className="ml-1">suspended</Badge>}</p>
                </TD>
                <TD><Destination w={w} /><p className="text-[11px] text-muted-foreground">{w.payout_mode}</p></TD>
                <TD className="text-right tabular-nums">{formatINR(w.amount_paise)}</TD>
                <TD className="text-right tabular-nums">{w.tds_paise ? `${formatINR(w.tds_paise)} (${pctFromBp(w.tds_rate_bp)})` : "–"}</TD>
                <TD className="text-right font-medium tabular-nums">{formatINR(w.net_paise)}</TD>
                <TD>
                  <Badge variant={WITHDRAWAL_STATUS_VARIANT[w.status]}>{w.status}</Badge>
                  {w.utr && <p className="font-mono text-xs text-muted-foreground">UTR {w.utr}</p>}
                  {w.decision_note && <p className="max-w-48 text-xs text-muted-foreground">{w.decision_note}</p>}
                </TD>
                <TD className="w-60">
                  {w.is_me ? <p className="text-xs text-muted-foreground">Your own request: another admin decides.</p> : (
                    <div className="flex flex-col items-stretch gap-2">
                      {w.status === "requested" && (
                        <>
                          <InlineForm action={decideWithdrawal} fields={{ id: w.id, approve: "true" }} submit="Approve" pendingText="Approving…" />
                          <InlineForm action={decideWithdrawal} fields={{ id: w.id, approve: "false" }} submit="Reject" variant="destructive">
                            <Input name="note" placeholder="Reason" aria-label="Reason for rejecting" className="h-8 w-32" required minLength={3} maxLength={500} />
                          </InlineForm>
                        </>
                      )}
                      {(w.status === "approved" || w.status === "processing") && (
                        <>
                          <InlineForm action={markWithdrawalPaid} fields={{ id: w.id }} submit="Mark paid">
                            <Input name="utr" placeholder="Bank UTR" aria-label="Bank UTR" className="h-8 w-32 font-mono" required minLength={6} maxLength={40} />
                          </InlineForm>
                          <InlineForm action={markWithdrawalFailed} fields={{ id: w.id }} submit="Failed" variant="outline">
                            <Input name="note" placeholder="What went wrong" aria-label="Failure reason" className="h-8 w-32" required minLength={3} maxLength={500} />
                          </InlineForm>
                        </>
                      )}
                    </div>
                  )}
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </section>

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_320px]">
        <section className="flex flex-col gap-3">
          <h2 className="text-lg font-semibold tracking-tight">Recent commissions</h2>
          <p className="text-sm text-muted-foreground">Reverse one for a refund, chargeback or abuse. A reversal before payout nets to zero; after payout the referrer&apos;s balance goes negative until future earnings cover it.</p>
          <Table>
            <THead><TR><TH>Date</TH><TH>Referrer</TH><TH>Course</TH><TH className="text-right">Commission</TH><TH /></TR></THead>
            <TBody>
              {o.recent_commissions.length === 0 && <TR><TD colSpan={5} className="py-8 text-center text-sm text-muted-foreground">No commissions yet.</TD></TR>}
              {o.recent_commissions.map((c) => (
                <TR key={c.order_id}>
                  <TD className="whitespace-nowrap">{formatDate(c.created_at)}</TD>
                  <TD className="text-xs">{c.referrer_email}<p className="text-muted-foreground">{c.program}</p></TD>
                  <TD>{c.course_title}</TD>
                  <TD className="text-right tabular-nums">
                    <span className={c.reversed ? "line-through text-muted-foreground" : "font-medium"}>{formatINR(c.amount_paise)}</span>
                    <p className="text-xs text-muted-foreground">{pctFromBp(c.rate_bp)} of {formatINR(c.base_paise)}</p>
                  </TD>
                  <TD className="text-right">
                    {c.reversed ? <p className="max-w-40 text-xs text-muted-foreground">Reversed: {c.reversed_reason}</p> : (
                      <InlineForm action={reverseCommission} fields={{ orderId: c.order_id }} submit="Reverse" variant="ghost" className="justify-end">
                        <Input name="reason" placeholder="Reason" aria-label="Reason for reversing" className="h-8 w-32" required minLength={3} maxLength={500} />
                      </InlineForm>
                    )}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </section>
        <aside className="flex flex-col gap-6">
          <section className="flex flex-col gap-2">
            <h2 className="text-lg font-semibold tracking-tight">TDS this FY</h2>
            <p className="text-xs text-muted-foreground">By quarter of payment, for the quarterly TDS return. Deposit monthly.</p>
            {o.tds_by_quarter.length === 0 ? <p className="text-sm text-muted-foreground">No payouts yet.</p> : (
              <dl className="grid grid-cols-[auto_1fr_auto] gap-x-3 gap-y-1 text-sm">
                {o.tds_by_quarter.map((q) => (
                  <div key={q.quarter} className="contents">
                    <dt className="font-medium">{q.quarter}</dt>
                    <dd className="text-muted-foreground">{q.payees} payee{q.payees === 1 ? "" : "s"}, {formatINR(q.gross_paise)}</dd>
                    <dd className="text-right tabular-nums">{formatINR(q.tds_paise)}</dd>
                  </div>
                ))}
              </dl>
            )}
          </section>
          <section className="flex flex-col gap-2">
            <h2 className="text-lg font-semibold tracking-tight">Accrual failures</h2>
            <p className="text-xs text-muted-foreground">Paid orders whose commission could not be computed. The payment itself went through.</p>
            {o.failures.length === 0 ? <p className="text-sm text-muted-foreground">None.</p> : o.failures.map((f) => (
              <div key={f.order_id} className="rounded-md border border-border p-2 text-xs">
                <p className="font-mono">{f.order_id}</p>
                <p className="text-destructive">{f.error}</p>
                <InlineForm action={recomputeCommission} fields={{ orderId: f.order_id }} submit="Re-run" variant="outline" />
              </div>
            ))}
          </section>
          <p className="text-xs text-muted-foreground">
            Rates and rules: referral {pctFromBp(o.settings.referral_rate_bp)}, affiliate {pctFromBp(o.settings.affiliate_rate_bp)}, hold {o.settings.hold_days} days.{" "}
            <Link href="/admin/referrals" className="text-primary hover:underline">Edit settings and accounts</Link>
          </p>
        </aside>
      </div>
    </div>
  );
}
