import type { WithdrawalStatus } from "@academy/shared/referrals";

/** Shapes returned by the Phase 6 RPCs (jsonb). The SQL in 20261220000700_phase6_referrals.sql is the contract. */
export type Withdrawal = {
  id: string;
  status: WithdrawalStatus;
  amount_paise: number;
  tds_rate_bp: number;
  tds_paise: number;
  net_paise: number;
  fy: string;
  pan_provided: boolean;
  method: "upi" | "bank";
  requested_at: string;
  decided_at: string | null;
  decision_note: string | null;
  paid_at: string | null;
  utr: string | null;
  payout_reference: string;
  payout_mode: string;
  destination: { upi_vpa?: string; bank_account_name?: string; bank_ifsc?: string; bank_account_number?: string; bank_account_last4?: string };
};

export type Commission = {
  id: string;
  created_at: string;
  course_title: string;
  buyer: string;
  program: "referral" | "affiliate";
  base_paise: number;
  rate_bp: number;
  amount_paise: number;
  available_at: string;
  state: "pending" | "available" | "reversed";
};

export type ReferralTerms = {
  attribution_days: number;
  hold_days: number;
  min_withdrawal_paise: number;
  tds_rate_bp: number;
  tds_no_pan_rate_bp: number;
  tds_threshold_paise: number;
};

export type ReferralDashboard = {
  code: string;
  status: "active" | "suspended";
  program: "referral" | "affiliate";
  rate_bp: number;
  can_set_code: boolean;
  terms: ReferralTerms;
  balance: { available_paise: number; pending_paise: number; in_flight_paise: number; paid_out_paise: number; lifetime_paise: number };
  fy: { fy: string; gross_paise: number; tds_paise: number };
  stats: { clicks: number; clicks_30d: number; signups: number; customers: number };
  payout: {
    method: "upi" | "bank" | null;
    upi_vpa: string | null;
    bank_account_name: string | null;
    bank_ifsc: string | null;
    bank_account_last4: string | null;
    pan_masked: string | null;
    has_pan: boolean;
  };
  referred_by: { name: string; code: string; attributed_at: string; expires_at: string } | null;
  can_enter_code: boolean;
  commissions: Commission[];
  withdrawals: Withdrawal[];
};

export type StaffWithdrawal = Withdrawal & {
  user_id: string;
  email: string | null;
  full_name: string | null;
  pan_masked: string | null;
  account_status: "active" | "suspended";
  payout_idempotency_key: string;
  is_me: boolean;
};

export type ReferralSettings = ReferralTerms & { referral_rate_bp: number; affiliate_rate_bp: number; updated_at: string };

export type ReferralOverview = {
  settings: ReferralSettings;
  fy: string;
  liability: { available_paise: number; pending_paise: number };
  queue: { requested: number; approved: number; open_net_paise: number };
  paid_fy: { gross_paise: number; net_paise: number; tds_paise: number };
  tds_by_quarter: { quarter: string; payees: number; gross_paise: number; tds_paise: number }[];
  commissions_30d: { count: number; amount_paise: number };
  clicks_30d: number;
  signups_30d: number;
  failures: { order_id: string; error: string; failed_at: string }[];
  recent_commissions: {
    order_id: string;
    created_at: string;
    course_title: string;
    referrer_email: string | null;
    program: string;
    base_paise: number;
    rate_bp: number;
    amount_paise: number;
    available_at: string;
    reversed: boolean;
    reversed_reason: string | null;
  }[];
};

export type StaffReferralAccount = {
  user_id: string;
  email: string | null;
  full_name: string | null;
  code: string;
  status: "active" | "suspended";
  status_reason: string | null;
  rate_bp: number | null;
  program: "referral" | "affiliate";
  payout_method: "upi" | "bank" | null;
  has_pan: boolean;
  signups: number;
  lifetime_paise: number;
  available_paise: number;
  pending_paise: number;
};

export const WITHDRAWAL_STATUS_VARIANT: Record<WithdrawalStatus, "default" | "secondary" | "outline" | "destructive"> = {
  requested: "outline", approved: "secondary", processing: "secondary", paid: "default",
  rejected: "destructive", cancelled: "secondary", failed: "destructive",
};

export const pctFromBp = (bp: number) => `${(bp / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}%`;
