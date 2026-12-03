import { sql } from 'kysely';
import type { Db } from '../db/database.js';

/** R12 numbers of one event (all channels). */
export interface EventMetrics {
  confirmed: number;
  pending: number;
  checkins: number;
  /** R05: capacity − pending − confirmed; 0 when the event is cancelled. */
  available: number;
  /** Sum of price_paid_cents of confirmed tickets. */
  revenueCents: number;
  refunded: number;
}

/**
 * Computes the dashboard in one statement, on every page load (no cache). Counts come from
 * the tickets themselves (showcase and partner alike), so the numbers follow the gateway
 * resolution (F03), the check-in (F05) and the cancellation settlement (F06).
 */
export async function loadEventMetrics(db: Db, eventId: string): Promise<EventMetrics> {
  const row = await db
    .selectFrom('events')
    .leftJoin('tickets', 'tickets.event_id', 'events.id')
    .select([
      'events.capacity',
      'events.status',
      sql<string>`count(tickets.id) filter (where tickets.status = 'confirmed')`.as('confirmed'),
      sql<string>`count(tickets.id) filter (where tickets.status = 'pending')`.as('pending'),
      sql<string>`count(tickets.id) filter (where tickets.status = 'confirmed' and tickets.checked_in_at is not null)`.as('checkins'),
      sql<string>`coalesce(sum(tickets.price_paid_cents) filter (where tickets.status = 'confirmed'), 0)`.as('revenue'),
      sql<string>`count(tickets.id) filter (where tickets.status = 'refunded')`.as('refunded'),
    ])
    .where('events.id', '=', eventId)
    .groupBy(['events.id', 'events.capacity', 'events.status'])
    .executeTakeFirstOrThrow();

  const confirmed = Number(row.confirmed);
  const pending = Number(row.pending);
  return {
    confirmed,
    pending,
    checkins: Number(row.checkins),
    available: row.status === 'cancelled' ? 0 : Math.max(0, row.capacity - pending - confirmed),
    revenueCents: Number(row.revenue),
    refunded: Number(row.refunded),
  };
}
