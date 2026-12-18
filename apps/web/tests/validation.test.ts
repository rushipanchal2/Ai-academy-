import { describe, expect, it } from "vitest";
import { normalisePhone, profileUpdateSchema } from "@/lib/validation/profile";
import { otpVerifySchema } from "@/lib/validation/auth";
import { setRoleSchema, userSearchSchema } from "@/lib/validation/admin";
import { formatINR } from "@/lib/utils";

const base = { full_name: "Asha Rao", headline: "", bio: "", avatar_url: "", phone_e164: "", state_code: "", gstin: "" };

describe("profileUpdateSchema", () => {
  it("turns blanks into nulls", () => {
    const r = profileUpdateSchema.parse(base);
    expect(r).toMatchObject({ full_name: "Asha Rao", headline: null, phone_e164: null, gstin: null });
  });
  it("normalises Indian mobiles to E.164", () => {
    expect(normalisePhone("98765 43210")).toBe("+919876543210");
    expect(normalisePhone("09876543210")).toBe("+919876543210");
    expect(normalisePhone("+14155550100")).toBe("+14155550100");
    expect(normalisePhone("12345")).toBeNull();
    expect(profileUpdateSchema.safeParse({ ...base, phone_e164: "12345" }).success).toBe(false);
  });
  it("requires https avatars", () => {
    expect(profileUpdateSchema.safeParse({ ...base, avatar_url: "http://x.com/a.png" }).success).toBe(false);
    expect(profileUpdateSchema.safeParse({ ...base, avatar_url: "javascript:alert(1)" }).success).toBe(false);
    expect(profileUpdateSchema.safeParse({ ...base, avatar_url: "https://x.com/a.png" }).success).toBe(true);
  });
  it("validates GSTIN and its state prefix", () => {
    expect(profileUpdateSchema.parse({ ...base, gstin: "27abcde1234f1z5", state_code: "27" }).gstin).toBe("27ABCDE1234F1Z5");
    expect(profileUpdateSchema.safeParse({ ...base, gstin: "27ABCDE1234F1Z5", state_code: "29" }).success).toBe(false);
    expect(profileUpdateSchema.safeParse({ ...base, gstin: "NOTAGSTIN" }).success).toBe(false);
  });
  it("strips unknown keys (no mass assignment of is_suspended/email)", () => {
    const r = profileUpdateSchema.parse({ ...base, is_suspended: false, email: "x@y.z", id: "abc" });
    expect(Object.keys(r)).not.toContain("is_suspended");
    expect(Object.keys(r)).not.toContain("email");
    expect(Object.keys(r)).not.toContain("id");
  });
});

describe("auth + admin schemas", () => {
  it("otp", () => {
    expect(otpVerifySchema.safeParse({ email: " A@B.IN ", token: "123456" }).data?.email).toBe("a@b.in");
    expect(otpVerifySchema.safeParse({ email: "a@b.in", token: "12ab56" }).success).toBe(false);
  });
  it("setRole rejects unknown roles and non-uuid targets", () => {
    expect(setRoleSchema.safeParse({ userId: "00000000-0000-4000-8000-000000000000", role: "superadmin", grant: "true" }).success).toBe(false);
    expect(setRoleSchema.safeParse({ userId: "1 or 1=1", role: "admin", grant: "true" }).success).toBe(false);
    expect(setRoleSchema.parse({ userId: "00000000-0000-4000-8000-000000000000", role: "admin", grant: "false" }).grant).toBe(false);
  });
  it("search params degrade safely", () => {
    expect(userSearchSchema.parse({ page: "-4", role: "root" })).toEqual({ q: "", page: 1, role: undefined });
  });
});

describe("en-IN currency", () => {
  it("formats paise as INR with lakh grouping", () => {
    expect(formatINR(12345678900)).toBe("₹12,34,56,789.00");
  });
});
