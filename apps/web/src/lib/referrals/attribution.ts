import "server-only";
import { cookies } from "next/headers";
import { parseRefCookie, REF_COOKIE } from "@academy/shared/referrals";
import type { createClient } from "@/lib/supabase/server";

type Supabase = Awaited<ReturnType<typeof createClient>>;

/**
 * Called right after a sign-in succeeds (OAuth callback, magic link, OTP). Binds the new session's user to the
 * referrer in the `aia_ref` cookie. The RPC enforces every rule (self, cycles, existing customers, first touch) and
 * never raises for those, so the cookie is cleared on any definitive answer. A transport error keeps the cookie for
 * the next sign-in. Never throws: sign-in must not fail because of referrals.
 */
export async function bindReferralFromCookie(supabase: Supabase): Promise<void> {
  try {
    const store = await cookies();
    const ref = parseRefCookie(store.get(REF_COOKIE)?.value);
    if (!ref) {
      if (store.has(REF_COOKIE)) store.delete(REF_COOKIE);
      return;
    }
    const { data, error } = await supabase.rpc("referral_attribute", { _code: ref.code, _click_id: ref.clickId, _source: "link" });
    if (error) {
      console.error(JSON.stringify({ level: "warn", msg: "referral attribution failed", code: error.code }));
      return;
    }
    console.log(JSON.stringify({ level: "info", msg: "referral attribution", result: data }));
    store.delete(REF_COOKIE);
  } catch (err) {
    console.error(JSON.stringify({ level: "warn", msg: "referral attribution threw", err: String(err) }));
  }
}
