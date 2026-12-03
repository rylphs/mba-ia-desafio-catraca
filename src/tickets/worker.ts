import { sql } from 'kysely';
import type { Db } from '../db/database.js';
import { withTransaction } from '../db/database.js';
import { resolveTicket } from './resolution.js';

export interface WorkerLog {
  info(obj: unknown, msg?: string): void;
  error(obj: unknown, msg?: string): void;
}

export interface ProcessOptions {
  /** Defaults to the database clock. Tests pass a future instant to resolve everything. */
  now?: Date;
  limit?: number;
  log?: WorkerLog;
}

/**
 * Applies every scheduled gateway response that is due, one per transaction.
 * `FOR UPDATE SKIP LOCKED` lets several instances share the queue; attempts are persisted,
 * so a restart only delays them to the first run after boot.
 */
export async function processDuePayments(db: Db, opts: ProcessOptions = {}): Promise<number> {
  const limit = opts.limit ?? 100;
  let processed = 0;
  while (processed < limit) {
    const handled = await withTransaction(db, async (trx) => {
      const attempt = await trx
        .selectFrom('payment_attempts')
        .select(['id', 'ticket_id', 'outcome'])
        .where('processed_at', 'is', null)
        .where('due_at', '<=', opts.now ?? sql<Date>`now()`)
        .orderBy('due_at')
        .limit(1)
        .forUpdate()
        .skipLocked()
        .executeTakeFirst();
      if (!attempt) return false;
      const result = await resolveTicket(trx, attempt.ticket_id, attempt.outcome);
      await trx
        .updateTable('payment_attempts')
        .set({ processed_at: sql<Date>`clock_timestamp()`, result })
        .where('id', '=', attempt.id)
        .execute();
      if (result === 'ignored') {
        opts.log?.info({ ticketId: attempt.ticket_id, outcome: attempt.outcome }, 'gateway response ignored: ticket is no longer pending');
      }
      return true;
    });
    if (!handled) break;
    processed++;
  }
  return processed;
}

/** Background worker in the app process: polls every `intervalMs` (≤ 500 ms, PRD), never overlapping. */
export function startGatewayWorker(db: Db, log: WorkerLog, intervalMs = 250): () => Promise<void> {
  let running = false;
  let stopped = false;
  const tick = async (): Promise<void> => {
    if (running || stopped) return;
    running = true;
    try {
      await processDuePayments(db, { log });
    } catch (err) {
      log.error(err, 'gateway worker failed; will retry on the next tick');
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void tick(), intervalMs);
  return async () => {
    stopped = true;
    clearInterval(timer);
    while (running) await new Promise((r) => setTimeout(r, 10));
  };
}
