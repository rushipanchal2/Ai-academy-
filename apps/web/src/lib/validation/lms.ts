import { z } from "zod";

export const courseIdSchema = z.object({ courseId: z.uuid() });
export const pathIdSchema = z.object({ pathId: z.uuid() });
export const lessonCompleteSchema = z.object({
  lessonId: z.uuid(),
  completed: z.enum(["true", "false"]).transform((v) => v === "true"),
  /** Set by the player when the learner isn't enrolled yet: free courses enroll on first completion. */
  courseId: z.uuid().optional(),
});
export const lessonViewSchema = z.object({
  lessonId: z.uuid(),
  position: z.coerce.number().int().min(0).max(24 * 3600).optional(),
});
const answersSchema = z.record(z.uuid(), z.array(z.string().min(1).max(8)).max(8));
export const quizSubmitSchema = z.object({
  lessonId: z.uuid(),
  idempotencyKey: z.uuid(),
  answers: z
    .string()
    .max(20_000)
    .transform((s, ctx) => {
      try {
        return JSON.parse(s) as unknown;
      } catch {
        ctx.addIssue({ code: "custom", message: "Invalid answers" });
        return z.NEVER;
      }
    })
    .pipe(answersSchema),
});
export const courseStatusSchema = z.object({
  courseId: z.uuid(),
  status: z.enum(["draft", "published", "archived"]),
});
