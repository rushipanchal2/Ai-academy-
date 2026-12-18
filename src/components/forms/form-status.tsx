import { Alert } from "@/components/ui/alert";
import type { ActionState } from "@/lib/validation";

export function FormStatus({ state }: { state: ActionState }) {
  if (state.error) return <Alert variant="destructive" aria-live="polite">{state.error}</Alert>;
  if (state.message) return <Alert variant="success" aria-live="polite">{state.message}</Alert>;
  return null;
}
