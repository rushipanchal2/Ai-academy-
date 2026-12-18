// Client-safe: shared action state shape (lib/action.ts is server-only).
export type ActionState<T = unknown> =
  | { status: "idle" }
  | { status: "ok"; message?: string; data?: T }
  | { status: "error"; message: string; fieldErrors?: Record<string, string[] | undefined> };

export const idleState = { status: "idle" } as const satisfies ActionState;
