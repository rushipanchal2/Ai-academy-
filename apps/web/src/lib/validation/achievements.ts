import { z } from "zod";
import { LEADERBOARD_PERIODS } from "@academy/shared/certificates";

export const claimCertificateForm = z.object({ courseId: z.uuid() });
export const leaderboardVisibilityForm = z.object({ visible: z.enum(["true", "false"]).transform((v) => v === "true") });
export const revokeCertificateForm = z.object({
  id: z.uuid(),
  revoked: z.enum(["true", "false"]).transform((v) => v === "true"),
  reason: z.string().trim().max(500).optional(),
}).refine((v) => !v.revoked || (v.reason?.length ?? 0) >= 3, { path: ["reason"], message: "Give a reason (3+ characters)" });
export const certificateIdForm = z.object({ id: z.uuid() });
export const leaderboardQuery = z.object({
  period: z.enum(LEADERBOARD_PERIODS).catch("all"),
  course: z.uuid().optional().catch(undefined),
});
