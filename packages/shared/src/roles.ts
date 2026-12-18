export const ROLES = ["student", "instructor", "admin", "affiliate"] as const;
export type AppRole = (typeof ROLES)[number];
