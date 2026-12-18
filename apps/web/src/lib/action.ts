import "server-only";
import type { z } from "zod";
import { getSessionUser, type SessionUser } from "@/lib/auth/dal";
import { hasAnyRole } from "@academy/shared/rbac";
import type { AppRole } from "@/lib/database.types";

import type { ActionState } from "@/lib/action-state";
export type { ActionState } from "@/lib/action-state";

type Opts<S extends z.ZodType> = { schema: S; roles?: readonly AppRole[] | "public" };

/**
 * Wraps a server action with: auth (unless "public"), role check, Zod parsing of FormData.
 * Every mutation in the app goes through this, so none can forget a check.
 */
export function action<S extends z.ZodType, R>(
  opts: Opts<S>,
  handler: (input: z.output<S>, user: SessionUser | null) => Promise<ActionState<R>>,
) {
  return async (_prev: ActionState<R>, formData: FormData): Promise<ActionState<R>> => {
    let user: SessionUser | null = null;
    if (opts.roles !== "public") {
      user = await getSessionUser();
      if (!user || user.profile.is_suspended) return { status: "error", message: "Not signed in" };
      if (!hasAnyRole(user.roles, opts.roles ?? [])) return { status: "error", message: "Forbidden" };
    }
    const parsed = opts.schema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) {
      const fieldErrors: Record<string, string[]> = {};
      for (const issue of parsed.error.issues) {
        const k = String(issue.path[0] ?? "_");
        (fieldErrors[k] ??= []).push(issue.message);
      }
      return { status: "error", message: "Please fix the highlighted fields", fieldErrors };
    }
    return handler(parsed.data, user);
  };
}

/** Map Postgres/PostgREST errors to safe user-facing messages (never leak SQL). */
export function dbErrorMessage(err: { code?: string; message?: string } | null): string {
  if (!err) return "Something went wrong";
  if (err.code === "42501") return err.message === "forbidden" ? "Forbidden" : err.message ?? "Not allowed";
  if (err.code === "P0002") return "Not found";
  if (err.code === "23514") return "One of the values is not in the allowed format";
  return "Something went wrong";
}
