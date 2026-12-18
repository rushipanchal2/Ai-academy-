import type { Pool } from "pg";
import { PermanentError, render } from "./templates.js";
import type { Provider } from "./providers/types.js";

export type OutboxRow = {
  id: number;
  idempotency_key: string;
  channel: "email" | "whatsapp";
  recipient: string;
  template: string;
  payload: Record<string, unknown>;
  attempts: number;
};

export interface OutboxRepo {
  enqueue(r: { idempotencyKey: string; eventType: string; channel: string; recipient: string; template: string; payload: unknown }): Promise<boolean>;
  claim(batch: number): Promise<OutboxRow[]>;
  markSent(id: number, providerId: string): Promise<void>;
  markFailed(id: number, error: string, dead: boolean, retryInSeconds: number): Promise<void>;
}

export class PgOutboxRepo implements OutboxRepo {
  constructor(private pool: Pool) {}

  async enqueue(r: Parameters<OutboxRepo["enqueue"]>[0]) {
    const res = await this.pool.query(
      `insert into notify.outbox (idempotency_key, event_type, channel, recipient, template, payload)
       values ($1, $2, $3, $4, $5, $6) on conflict (idempotency_key) do nothing`,
      [r.idempotencyKey, r.eventType, r.channel, r.recipient, r.template, JSON.stringify(r.payload ?? {})],
    );
    return res.rowCount === 1;
  }

  /** Claims ready rows (and reclaims ones stuck in processing > 5 min after a crash). */
  async claim(batch: number) {
    const res = await this.pool.query<OutboxRow>(
      `update notify.outbox o
          set status = 'processing', locked_at = now(), attempts = o.attempts + 1
        where o.id in (
          select id from notify.outbox
           where (status = 'pending' and available_at <= now())
              or (status = 'processing' and locked_at < now() - interval '5 minutes')
           order by available_at
           limit $1
           for update skip locked)
        returning o.id, o.idempotency_key, o.channel, o.recipient, o.template, o.payload, o.attempts`,
      [batch],
    );
    return res.rows;
  }

  async markSent(id: number, providerId: string) {
    await this.pool.query(
      `update notify.outbox set status = 'sent', sent_at = now(), locked_at = null, provider_message_id = $2, last_error = null where id = $1`,
      [id, providerId],
    );
  }

  async markFailed(id: number, error: string, dead: boolean, retryInSeconds: number) {
    await this.pool.query(
      `update notify.outbox
          set status = case when $3 then 'dead' else 'pending' end,
              locked_at = null, last_error = left($2, 1000),
              available_at = now() + make_interval(secs => $4)
        where id = $1`,
      [id, error, dead, retryInSeconds],
    );
  }
}

/** Exponential backoff with full jitter, capped at 1h. */
export const backoffSeconds = (attempt: number, rand = Math.random) =>
  Math.ceil(rand() * Math.min(3600, 2 ** Math.min(attempt, 12) * 5));

export async function processBatch(
  repo: OutboxRepo,
  providers: Record<OutboxRow["channel"], Provider & { send: (to: string, m: ReturnType<typeof render>, key?: string) => Promise<{ id: string }> }>,
  opts: { batch: number; maxAttempts: number; siteUrl: string },
): Promise<{ sent: number; failed: number }> {
  const rows = await repo.claim(opts.batch);
  let sent = 0;
  let failed = 0;
  for (const row of rows) {
    try {
      const msg = render(row.template, row.payload ?? {}, opts.siteUrl);
      // Provider-side idempotency key = outbox key, so a crash between send and markSent can't double-send.
      const { id } = await providers[row.channel].send(row.recipient, msg, row.idempotency_key);
      await repo.markSent(row.id, id);
      sent++;
    } catch (err) {
      const permanent = err instanceof PermanentError;
      const dead = permanent || row.attempts >= opts.maxAttempts;
      await repo.markFailed(row.id, err instanceof Error ? err.message : String(err), dead, backoffSeconds(row.attempts));
      failed++;
    }
  }
  return { sent, failed };
}
