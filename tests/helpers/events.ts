import type { EventStatus } from '../../src/db/schema.js';
import type { Db } from '../../src/db/database.js';
import { newId } from '../../src/lib/ids.js';
import type { EventRow } from '../../src/events/repository.js';
import { toLocalInputValue } from '../../src/events/time.js';
import { getTestDb } from './app.js';

/** `datetime-local` value (São Paulo time) `days` days from now, at 21:00. Negative = past. */
export function futureLocal(days: number): string {
  const d = new Date(Date.now() + days * 86_400_000);
  return `${toLocalInputValue(d).slice(0, 10)}T21:00`;
}

export interface CreateEventOptions {
  organizerId: string;
  name?: string;
  status?: EventStatus;
  capacity?: number;
  priceCents?: number;
  startsAt?: Date;
  venue?: string;
  occupiedSeats?: number;
}

/** Inserts an event directly (bypassing the HTTP flow) for tests of later features. */
export async function createEvent(opts: CreateEventOptions, db: Db = getTestDb()): Promise<EventRow> {
  const status = opts.status ?? 'published';
  return db
    .insertInto('events')
    .values({
      id: newId('evt'),
      organizer_id: opts.organizerId,
      name: opts.name ?? `Evento ${newId('t')}`,
      starts_at: opts.startsAt ?? new Date(Date.now() + 30 * 86_400_000),
      venue: opts.venue ?? 'Bar do Zé',
      capacity: opts.capacity ?? 2,
      price_cents: opts.priceCents ?? 10000,
      status,
      occupied_seats: opts.occupiedSeats ?? 0,
      published_at: status === 'draft' ? null : new Date(),
      cancelled_at: status === 'cancelled' ? new Date() : null,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
}

/** Form payload for POST /organizer/events and /edit. */
export function eventForm(overrides: Record<string, string> = {}): Record<string, string> {
  return { name: 'Jazz no Porão', startsAt: futureLocal(30), venue: 'Bar do Zé', capacity: '2', price: '100,00', ...overrides };
}
