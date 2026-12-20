"use server";
import { refresh } from "next/cache";
import { action, dbErrorMessage } from "@/lib/action";
import { createClient } from "@/lib/supabase/server";
import {
  accountUpdateForm, attributeCodeForm, decideWithdrawalForm, markFailedForm, markPaidForm, orderIdForm, orderReasonForm,
  payoutForm, settingsForm, vanityCodeForm, withdrawalForm, withdrawalIdForm,
} from "@/lib/validation/referrals";

// RPC business errors are raised with a stable token as the message; map them to copy. Anything else is generic.
const ERRORS: Record<string, string> = {
  payout_details_required: "Add your UPI ID or bank account first.",
  withdrawal_open: "You already have a withdrawal in progress. Wait for it to finish or cancel it.",
  below_minimum: "That is below the minimum withdrawal.",
  insufficient_balance: "That is more than your available balance.",
  account_suspended: "Your referral account is suspended. Contact support.",
  code_taken: "That code is taken. Try another.",
  code_reserved: "That code is reserved. Try another.",
  invalid_code: "Codes are 4–16 letters or digits.",
  already_decided: "This withdrawal was already decided.",
  cannot_decide_own: "Another admin must decide your own withdrawal.",
  not_approved: "Approve the withdrawal first.",
  already_paid: "Already marked paid with a different reference.",
  utr_required: "Enter the bank UTR.",
  "a reason is required": "Give a reason (3+ characters).",
  "no commission for this order": "No commission was accrued for that order.",
};
const message = (e: { code?: string; message?: string }) => ERRORS[e.message ?? ""] ?? dbErrorMessage(e);

const ATTRIBUTE: Record<string, { ok: boolean; message: string }> = {
  attributed: { ok: true, message: "Thanks! Your referrer will be credited when you buy a course." },
  already_attributed: { ok: false, message: "You already have a referrer." },
  unknown_code: { ok: false, message: "We don't recognise that code." },
  self: { ok: false, message: "You can't use your own code." },
  inactive: { ok: false, message: "That code is no longer active." },
  cycle: { ok: false, message: "You referred this person, so they can't refer you." },
  existing_customer: { ok: false, message: "Referral codes apply before your first purchase." },
};

export const attributeReferralCode = action({ schema: attributeCodeForm }, async (input) => {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("referral_attribute", { _code: input.code, _source: "code" });
  if (error) return { status: "error", message: message(error) };
  const r = ATTRIBUTE[data] ?? { ok: false, message: "Something went wrong" };
  if (!r.ok) return { status: "error", message: r.message };
  refresh();
  return { status: "ok", message: r.message };
});

export const setVanityCode = action({ schema: vanityCodeForm, roles: ["affiliate", "admin"] }, async (input) => {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("referral_set_code", { _code: input.code });
  if (error) return { status: "error", message: message(error) };
  refresh();
  return { status: "ok", message: `Your code is now ${data}` };
});

export const setPayoutDetails = action({ schema: payoutForm }, async (input) => {
  const supabase = await createClient();
  const { error } = await supabase.rpc("referral_set_payout", input.method === "upi"
    ? { _method: "upi", _upi_vpa: input.upiVpa, _pan: input.pan ?? null }
    : { _method: "bank", _bank_account_name: input.bankAccountName, _bank_ifsc: input.bankIfsc,
        _bank_account_number: input.bankAccountNumber, _pan: input.pan ?? null });
  if (error) return { status: "error", message: message(error) };
  refresh();
  return { status: "ok", message: "Payout details saved" };
});

export const requestWithdrawal = action({ schema: withdrawalForm }, async (input) => {
  const supabase = await createClient();
  const { error } = await supabase.rpc("referral_request_withdrawal", { _amount_paise: input.amount, _idempotency_key: input.idempotencyKey });
  if (error) return { status: "error", message: message(error) };
  refresh();
  return { status: "ok", message: "Withdrawal requested. An admin reviews requests within 3 working days." };
});

export const cancelWithdrawal = action({ schema: withdrawalIdForm }, async (input) => {
  const supabase = await createClient();
  const { error } = await supabase.rpc("referral_cancel_withdrawal", { _id: input.id });
  if (error) return { status: "error", message: message(error) };
  refresh();
  return { status: "ok" };
});

// ---------------------------------------------------------------- admin (each RPC re-checks the role)
export const decideWithdrawal = action({ schema: decideWithdrawalForm, roles: ["admin"] }, async (input) => {
  const supabase = await createClient();
  const { error } = await supabase.rpc("staff_withdrawal_decide", { _id: input.id, _approve: input.approve, _note: input.note ?? null });
  if (error) return { status: "error", message: message(error) };
  refresh();
  return { status: "ok", message: input.approve ? "Approved" : "Rejected" };
});

export const markWithdrawalPaid = action({ schema: markPaidForm, roles: ["admin"] }, async (input) => {
  const supabase = await createClient();
  const { error } = await supabase.rpc("staff_withdrawal_mark_paid", { _id: input.id, _utr: input.utr });
  if (error) return { status: "error", message: message(error) };
  refresh();
  return { status: "ok", message: "Marked paid" };
});

export const markWithdrawalFailed = action({ schema: markFailedForm, roles: ["admin"] }, async (input) => {
  const supabase = await createClient();
  const { error } = await supabase.rpc("staff_withdrawal_mark_failed", { _id: input.id, _note: input.note });
  if (error) return { status: "error", message: message(error) };
  refresh();
  return { status: "ok", message: "Marked failed; amount returned to the wallet" };
});

export const reverseCommission = action({ schema: orderReasonForm, roles: ["admin"] }, async (input) => {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("staff_commission_reverse", { _order_id: input.orderId, _reason: input.reason });
  if (error) return { status: "error", message: message(error) };
  refresh();
  return { status: "ok", message: (data as { reversed: boolean }).reversed ? "Reversed" : "Already reversed" };
});

export const recomputeCommission = action({ schema: orderIdForm, roles: ["admin"] }, async (input) => {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("staff_referral_recompute", { _order_id: input.orderId });
  if (error) return { status: "error", message: message(error) };
  refresh();
  return { status: "ok", message: `Result: ${data}` };
});

export const updateReferralAccount = action({ schema: accountUpdateForm, roles: ["admin"] }, async (input) => {
  const supabase = await createClient();
  const { error } = await supabase.rpc("staff_referral_account_update", {
    _user_id: input.userId, _status: input.status, _rate_bp: input.ratePct ?? null, _reason: input.reason ?? null,
  });
  if (error) return { status: "error", message: message(error) };
  refresh();
  return { status: "ok", message: "Saved" };
});

export const updateReferralSettings = action({ schema: settingsForm, roles: ["admin"] }, async (input) => {
  const supabase = await createClient();
  const { error } = await supabase.rpc("staff_referral_settings_update", {
    _referral_rate_bp: input.referralPct, _affiliate_rate_bp: input.affiliatePct, _attribution_days: input.attributionDays,
    _hold_days: input.holdDays, _min_withdrawal_paise: input.minWithdrawal, _tds_rate_bp: input.tdsPct,
    _tds_no_pan_rate_bp: input.tdsNoPanPct, _tds_threshold_paise: input.tdsThreshold,
  });
  if (error) return { status: "error", message: message(error) };
  refresh();
  return { status: "ok", message: "Settings saved. New rates apply to commissions accrued from now on." };
});
