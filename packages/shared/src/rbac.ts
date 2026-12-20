import { ROLES, type AppRole } from "./roles.js";

export { ROLES, type AppRole };

export const ROLE_LABEL: Record<AppRole, string> = {
  student: "Student",
  instructor: "Instructor",
  admin: "Admin",
  affiliate: "Affiliate",
};

/** Path prefix -> roles allowed (any-of). Empty array = any signed-in user. Longest prefix wins. */
export const ROUTE_ACL: Record<string, readonly AppRole[]> = {
  "/dashboard": [],
  "/profile": [],
  "/learn": [],
  "/exams": [],
  "/checkout": [],
  "/billing": [],
  "/progress": [],
  "/leaderboard": [],
  "/referrals": [],
  "/admin": ["admin"],
  "/instructor": ["instructor", "admin"],
  "/affiliate": ["affiliate", "admin"],
};

function matchPrefix(pathname: string): string | undefined {
  return Object.keys(ROUTE_ACL)
    .filter((p) => pathname === p || pathname.startsWith(p + "/"))
    .sort((a, b) => b.length - a.length)[0];
}

export function isProtectedPath(pathname: string): boolean {
  return matchPrefix(pathname) !== undefined;
}

export function hasAnyRole(userRoles: readonly AppRole[], required: readonly AppRole[]): boolean {
  if (required.length === 0) return true;
  return required.some((r) => userRoles.includes(r));
}

export function canAccess(pathname: string, userRoles: readonly AppRole[]): boolean {
  const prefix = matchPrefix(pathname);
  if (!prefix) return true;
  return hasAnyRole(userRoles, ROUTE_ACL[prefix] ?? []);
}

/**
 * Only allow same-origin relative redirects ("/x", not "//evil.com", "/\\evil.com" or absolute URLs).
 */
export function safeNextPath(next: string | null | undefined, fallback = "/dashboard"): string {
  if (!next || typeof next !== "string") return fallback;
  if (!next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return fallback;
  if (/[\u0000-\u001f]/.test(next)) return fallback;
  try {
    const u = new URL(next, "http://x.invalid");
    if (u.origin !== "http://x.invalid") return fallback;
    return u.pathname + u.search + u.hash;
  } catch {
    return fallback;
  }
}
