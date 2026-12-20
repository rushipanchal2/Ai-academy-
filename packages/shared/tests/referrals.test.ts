import { describe, expect, it } from "vitest";
import { commissionPaise, formatRefCookie, ifsc, normalizeReferralCode, pan, parseRefCookie, tdsPreview, upiVpa } from "../src/referrals.js";
import { canAccess } from "../src/rbac.js";

const terms = { tds_rate_bp: 200, tds_no_pan_rate_bp: 2000, tds_threshold_paise: 2_000_000 };

describe("referral codes and cookie", () => {
  it("normalizes codes", () => {
    expect(normalizeReferralCode(" arjun20 ")).toBe("ARJUN20");
    expect(normalizeReferralCode("ab")).toBeNull();
    expect(normalizeReferralCode("a-b-c-d")).toBeNull();
    expect(normalizeReferralCode(42)).toBeNull();
  });
  it("round-trips the cookie and drops junk", () => {
    const id = "0b2f6c1e-4a1d-4c3e-9f00-1234567890ab";
    expect(parseRefCookie(formatRefCookie("ARJUN20", id))).toEqual({ code: "ARJUN20", clickId: id });
    expect(parseRefCookie("arjun20")).toEqual({ code: "ARJUN20", clickId: null });
    expect(parseRefCookie("ARJUN20.not-a-uuid")).toEqual({ code: "ARJUN20", clickId: null });
    expect(parseRefCookie("<script>")).toBeNull();
    expect(parseRefCookie(undefined)).toBeNull();
    expect(parseRefCookie("A".repeat(65))).toBeNull();
  });
  it("validates payout details", () => {
    expect(upiVpa.parse(" Arjun@OkAxis ")).toBe("arjun@okaxis");
    expect(upiVpa.safeParse("arjun").success).toBe(false);
    expect(ifsc.parse("hdfc0001234")).toBe("HDFC0001234");
    expect(ifsc.safeParse("HDFC1001234").success).toBe(false); // 5th char must be 0
    expect(pan.safeParse("ABCDE1234F").success).toBe(true);
    expect(pan.safeParse("ABCD1234F").success).toBe(false);
  });
  it("/referrals is open to any signed-in user", () => {
    expect(canAccess("/referrals", ["student"])).toBe(true);
  });
});

describe("money", () => {
  it("commission is floored on the GST-exclusive base", () => {
    expect(commissionPaise(499_900, 2000)).toBe(99_980);
    expect(commissionPaise(999, 1000)).toBe(99);
  });
  it("TDS: none under the FY threshold, catch-up once crossed (matches 90_referrals_test.sql)", () => {
    expect(tdsPreview(1_500_000, { gross_paise: 0, tds_paise: 0 }, false, terms).tdsPaise).toBe(0);
    expect(tdsPreview(500_000, { gross_paise: 1_500_000, tds_paise: 0 }, false, terms).tdsPaise).toBe(0);
    expect(tdsPreview(520_000, { gross_paise: 1_500_000, tds_paise: 0 }, false, terms)).toEqual({ tdsPaise: 404_000, netPaise: 116_000, rateBp: 2000 });
    expect(tdsPreview(520_000, { gross_paise: 1_500_000, tds_paise: 0 }, true, terms)).toEqual({ tdsPaise: 40_400, netPaise: 479_600, rateBp: 200 });
    expect(tdsPreview(100_000, { gross_paise: 2_020_000, tds_paise: 40_400 }, true, terms).tdsPaise).toBe(2_000);
  });
  it("always leaves at least Rs 1 to send", () => {
    expect(tdsPreview(50_000, { gross_paise: 5_000_000, tds_paise: 0 }, false, terms).netPaise).toBe(100);
  });
});
