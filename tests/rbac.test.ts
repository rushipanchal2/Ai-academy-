import { describe, expect, it } from "vitest";
import { canAccess, hasAnyRole, isProtectedPath, safeNextPath } from "@/lib/auth/rbac";

describe("route ACL", () => {
  it("protects app routes, not public ones", () => {
    expect(isProtectedPath("/dashboard")).toBe(true);
    expect(isProtectedPath("/admin/users")).toBe(true);
    expect(isProtectedPath("/")).toBe(false);
    expect(isProtectedPath("/login")).toBe(false);
    expect(isProtectedPath("/administrator")).toBe(false); // prefix must end at a segment boundary
  });
  it("enforces roles by longest prefix", () => {
    expect(canAccess("/admin", ["student"])).toBe(false);
    expect(canAccess("/admin/audit", ["admin"])).toBe(true);
    expect(canAccess("/instructor/courses", ["admin"])).toBe(true);
    expect(canAccess("/affiliate", ["instructor"])).toBe(false);
    expect(canAccess("/dashboard", [])).toBe(true);
  });
  it("hasAnyRole treats [] as any signed-in user", () => {
    expect(hasAnyRole([], [])).toBe(true);
    expect(hasAnyRole(["student"], ["admin", "instructor"])).toBe(false);
    expect(hasAnyRole(["affiliate", "student"], ["affiliate"])).toBe(true);
  });
});

describe("safeNextPath (open-redirect guard)", () => {
  it.each([
    ["/admin?x=1#h", "/admin?x=1#h"],
    ["/profile", "/profile"],
    ["//evil.com", "/dashboard"],
    ["/\\evil.com", "/dashboard"],
    ["https://evil.com", "/dashboard"],
    ["javascript:alert(1)", "/dashboard"],
    ["/\tevil", "/dashboard"],
    ["", "/dashboard"],
    [undefined, "/dashboard"],
  ])("%s -> %s", (input, out) => expect(safeNextPath(input)).toBe(out));
});
