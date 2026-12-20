import { z } from "zod";
import { PROCTOR_EVENTS, examSettings, questionSet, responseValue } from "@academy/shared/exams";

/** JSON-in-a-form-field helper: parse, then validate with `schema`. */
const json = <S extends z.ZodType>(schema: S, max: number) =>
  z.string().max(max).transform((s, ctx) => {
    try {
      return JSON.parse(s) as unknown;
    } catch {
      ctx.addIssue({ code: "custom", message: "Invalid JSON" });
      return z.NEVER;
    }
  }).pipe(schema);

export const startExamSchema = z.object({ examId: z.uuid(), idempotencyKey: z.uuid() });
export const saveAnswerSchema = z.object({ attemptId: z.uuid(), questionId: z.uuid(), response: json(responseValue, 60_000) });
export const examEventSchema = z.object({ attemptId: z.uuid(), kind: z.enum(PROCTOR_EVENTS) });
export const submitExamSchema = z.object({
  attemptId: z.uuid(),
  responses: json(z.record(z.uuid(), responseValue), 400_000).optional(),
});

/** `datetime-local` has no zone: the academy runs on IST, so the form's local times are read as +05:30. */
const istLocal = (v: unknown) =>
  typeof v === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(v) ? `${v.length === 16 ? `${v}:00` : v}+05:30` : v;

export const examSettingsForm = z.preprocess(
  (v) => (v && typeof v === "object" ? { ...v, opens_at: istLocal((v as Record<string, unknown>).opens_at), closes_at: istLocal((v as Record<string, unknown>).closes_at) } : v),
  z.object({ examId: z.uuid().optional().or(z.literal("").transform(() => undefined)), courseId: z.uuid() }).and(examSettings),
);
export const examQuestionsForm = z.object({ examId: z.uuid(), questions: json(questionSet, 1_000_000) });
export const examStatusForm = z.object({ examId: z.uuid(), status: z.enum(["draft", "published", "archived"]) });
export const examIdForm = z.object({ examId: z.uuid() });
export const attemptIdForm = z.object({ attemptId: z.uuid() });
export const gradeAnswerForm = z.object({
  attemptId: z.uuid(),
  questionId: z.uuid(),
  points: z.coerce.number().int().min(0).max(100),
  feedback: z.string().trim().max(5000).default(""),
});
