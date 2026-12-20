"use server";
import { refresh } from "next/cache";
import { action, dbErrorMessage } from "@/lib/action";
import { createClient } from "@/lib/supabase/server";
import { certificateIdForm, claimCertificateForm, leaderboardVisibilityForm, revokeCertificateForm } from "@/lib/validation/achievements";

const CLAIM_ERRORS: Record<string, string> = {
  not_eligible: "Finish every lesson and pass the course exams first.",
  name_required: "Add your full name on your profile first; it is printed on the certificate.",
};

export const claimCertificate = action({ schema: claimCertificateForm }, async (input) => {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("certificate_claim", { _course_id: input.courseId });
  if (error) return { status: "error", message: CLAIM_ERRORS[error.message] ?? dbErrorMessage(error) };
  refresh();
  return { status: "ok", message: `Certificate ${(data as { code: string }).code} issued` };
});

export const setLeaderboardVisible = action({ schema: leaderboardVisibilityForm }, async (input) => {
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_leaderboard_visible", { _visible: input.visible });
  if (error) return { status: "error", message: dbErrorMessage(error) };
  refresh();
  return { status: "ok" };
});

// Admin only (the RPC re-checks).
export const setCertificateRevoked = action({ schema: revokeCertificateForm, roles: ["admin"] }, async (input) => {
  const supabase = await createClient();
  const { error } = await supabase.rpc("staff_certificate_set_revoked", { _id: input.id, _revoked: input.revoked, _reason: input.reason ?? null });
  if (error) return { status: "error", message: error.code === "23514" ? "Give a reason" : dbErrorMessage(error) };
  refresh();
  return { status: "ok" };
});

// Admin only: name corrections. Revokes the old code and snapshots the current profile under a new one.
export const reissueCertificate = action({ schema: certificateIdForm, roles: ["admin"] }, async (input) => {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("staff_certificate_reissue", { _id: input.id });
  if (error) return { status: "error", message: error.code === "23514" ? error.message : dbErrorMessage(error) };
  refresh();
  return { status: "ok", message: `Reissued as ${(data as { code: string }).code}` };
});
