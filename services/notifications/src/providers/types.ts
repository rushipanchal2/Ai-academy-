import type { Rendered } from "../templates.js";
export interface Provider {
  send(to: string, msg: Rendered): Promise<{ id: string }>;
}
