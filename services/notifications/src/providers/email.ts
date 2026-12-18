import { Resend } from "resend";
import { PermanentError, type Rendered } from "../templates.js";
import type { Provider } from "./types.js";

export class ResendEmail implements Provider {
  private client: Resend;
  constructor(apiKey: string, private from: string) {
    this.client = new Resend(apiKey);
  }
  async send(to: string, msg: Rendered, idempotencyKey?: string) {
    const { data, error } = await this.client.emails.send(
      { from: this.from, to, subject: msg.subject, text: msg.text, html: msg.html },
      idempotencyKey ? { idempotencyKey } : undefined,
    );
    if (error) {
      // 4xx validation errors are permanent; rate limits / 5xx are retried.
      if (error.name === "validation_error" || error.name === "invalid_from_address") throw new PermanentError(error.message);
      throw new Error(`${error.name}: ${error.message}`);
    }
    return { id: data!.id };
  }
}

/** Dev/free-tier fallback when RESEND_API_KEY is unset: logs instead of sending. */
export class ConsoleEmail implements Provider {
  async send(to: string, msg: Rendered) {
    console.log(JSON.stringify({ level: "info", msg: "email (console provider)", to, subject: msg.subject }));
    return { id: `console-${Date.now()}` };
  }
}
