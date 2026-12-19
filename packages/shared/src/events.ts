import { z } from "zod";

/**
 * Cross-service event contracts. Producers write these into the notifications
 * service's outbox (same transaction as their own state change); consumers
 * validate with these schemas. Versioned by `type` suffix when breaking.
 */
export const userSignedUp = z.object({
  type: z.literal("identity.user_signed_up.v1"),
  userId: z.uuid(),
  email: z.email(),
  fullName: z.string().nullable(),
});

export const roleChanged = z.object({
  type: z.literal("identity.role_changed.v1"),
  userId: z.uuid(),
  role: z.enum(["student", "instructor", "admin", "affiliate"]),
  granted: z.boolean(),
});

export const orderPaid = z.object({
  type: z.literal("billing.order_paid.v1"),
  orderId: z.uuid(),
  courseId: z.uuid(),
  courseTitle: z.string(),
  totalPaise: z.number().int().nonnegative(),
  invoiceNumber: z.string().nullable(),
});

export const domainEvent = z.discriminatedUnion("type", [userSignedUp, roleChanged, orderPaid]);
export type DomainEvent = z.infer<typeof domainEvent>;

/** Direct send request (internal API): render a template to one channel. */
export const sendRequest = z.object({
  idempotencyKey: z.string().min(8).max(128),
  channel: z.enum(["email", "whatsapp"]),
  to: z.string().min(3).max(254),
  template: z.enum(["welcome", "role_granted", "purchase_receipt", "generic"]),
  data: z.record(z.string(), z.unknown()).default({}),
});
export type SendRequest = z.infer<typeof sendRequest>;
