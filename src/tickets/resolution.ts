import type { Db, Tx } from '../db/database.js';
import { withTransaction } from '../db/database.js';
import type { PaymentOutcome } from '../db/schema.js';
import { sql } from 'kysely';

export type ResolutionResult = 'applied' | 'ignored';

/**
 * Applies a gateway response inside `trx` (R08). Only a `pending` ticket changes (R11):
 * approved → confirmed; declined → declined and the seat is released.
 * The event row is locked first, the same order used by purchase and cancellation
 * (event → tickets), so resolution and cancellation of the same event never interleave.
 */
export async function resolveTicket(trx: Tx, ticketId: string, outcome: PaymentOutcome): Promise<ResolutionResult> {
  const ticket = await trx.selectFrom('tickets').select('event_id').where('id', '=', ticketId).executeTakeFirst();
  if (!ticket) return 'ignored';
  await trx.selectFrom('events').select('id').where('id', '=', ticket.event_id).forUpdate().execute();

  const updated = await trx
    .updateTable('tickets')
    .set({ status: outcome === 'approved' ? 'confirmed' : 'declined', updated_at: sql<Date>`now()` })
    .where('id', '=', ticketId)
    .where('status', '=', 'pending')
    .returning('event_id')
    .executeTakeFirst();
  if (!updated) return 'ignored';

  if (outcome === 'declined') {
    await trx
      .updateTable('events')
      .set((eb) => ({ occupied_seats: eb('occupied_seats', '-', 1) }))
      .where('id', '=', updated.event_id)
      .execute();
  }
  return 'applied';
}

/** Delivers a gateway response for one ticket in its own transaction. */
export function applyGatewayResponse(db: Db, ticketId: string, outcome: PaymentOutcome): Promise<ResolutionResult> {
  return withTransaction(db, (trx) => resolveTicket(trx, ticketId, outcome));
}
