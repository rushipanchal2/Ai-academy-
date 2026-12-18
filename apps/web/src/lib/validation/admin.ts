import { z } from "zod";
import { ROLES } from "@academy/shared/rbac";

export const setRoleSchema = z.object({
  userId: z.uuid(),
  role: z.enum(ROLES),
  grant: z.enum(["true", "false"]).transform((v) => v === "true"),
});

export const setSuspendedSchema = z.object({
  userId: z.uuid(),
  suspended: z.enum(["true", "false"]).transform((v) => v === "true"),
  reason: z.string().trim().max(500).optional(),
});

export const userSearchSchema = z.object({
  q: z.string().trim().max(120).optional().default(""),
  role: z.enum(ROLES).optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(10_000).catch(1).default(1),
});

export const auditSearchSchema = z.object({
  action: z.string().regex(/^[a-z_]+(\.[a-z_]+)?$/).optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(10_000).catch(1).default(1),
});
