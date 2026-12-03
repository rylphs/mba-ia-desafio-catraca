import { sql } from 'kysely';
import type { Tx } from '../db/database.js';
import type { EventRow } from '../events/repository.js';

export interface SettlementResult {
  refunded: number;
  cancelled: number;
}

/**
 * R11 settlement, run inside the cancellation transaction (after the event row was locked
 * and marked `cancelled`): confirmed → refunded, pending → cancelled, in one statement;
 * declined tickets and checked_in_at are untouched. The settled seats are released, which
 * keeps the invariant occupied_seats = pending + confirmed (it ends at 0). Later gateway
 * responses only touch pending tickets (F03), so they change nothing.
 */
export async function settleCancelledEvent(trx: Tx, event: Pick<EventRow, 'id'>): Promise<SettlementResult> {
  const settled = await trx
    .updateTable('tickets')
    .set({
      status: sql`case status when 'confirmed' then 'refunded' else 'cancelled' end`,
      updated_at: sql<Date>`now()`,
    })
    .where('event_id', '=', event.id)
    .where('status', 'in', ['pending', 'confirmed'])
    .returning('status')
    .execute();

  const refunded = settled.filter((t) => t.status === 'refunded').length;
  const cancelled = settled.length - refunded;
  if (settled.length > 0) {
    await trx
      .updateTable('events')
      .set((eb) => ({ occupied_seats: eb('occupied_seats', '-', settled.length) }))
      .where('id', '=', event.id)
      .execute();
  }
  return { refunded, cancelled };
}
