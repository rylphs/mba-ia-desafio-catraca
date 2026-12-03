import { sql } from 'kysely';
import type { Db } from '../db/database.js';
import { withTransaction } from '../db/database.js';
import { newId } from '../lib/ids.js';
import type { CancellationHook } from './extensions.js';
import { findOwnedEvent, insertEvent, type EventRow } from './repository.js';
import type { EventFormData } from './validation.js';

export type EventActionErrorCode = 'not_found' | 'cancelled' | 'not_draft' | 'not_published' | 'capacity_below_occupied';

export const EVENT_ACTION_MESSAGES = {
  notFound: 'Evento não encontrado',
  cancelled: 'Evento cancelado não pode ser alterado',
  notDraft: 'Só rascunhos podem ser publicados',
  notPublished: 'Só eventos publicados podem ser cancelados',
  capacityBelowOccupied: (n: number) => `A lotação não pode ser menor que as vagas ocupadas (${n})`,
  created: 'Evento criado como rascunho',
  updated: 'Evento atualizado',
  published: 'Evento publicado',
  cancelledOk: 'Evento cancelado. Ingressos confirmados foram estornados e pendentes foram cancelados.',
  cancelFailed: 'Não foi possível cancelar o evento. Tente novamente.',
} as const;

export class EventActionError extends Error {
  constructor(
    readonly code: EventActionErrorCode,
    readonly occupied?: number,
  ) {
    super(code);
    this.name = 'EventActionError';
  }

  /** HTTP status of the page that reports this error. */
  get status(): number {
    if (this.code === 'not_found') return 404;
    if (this.code === 'capacity_below_occupied') return 422;
    return 409;
  }

  get userMessage(): string {
    switch (this.code) {
      case 'not_found':
        return EVENT_ACTION_MESSAGES.notFound;
      case 'cancelled':
        return EVENT_ACTION_MESSAGES.cancelled;
      case 'not_draft':
        return EVENT_ACTION_MESSAGES.notDraft;
      case 'not_published':
        return EVENT_ACTION_MESSAGES.notPublished;
      case 'capacity_below_occupied':
        return EVENT_ACTION_MESSAGES.capacityBelowOccupied(this.occupied ?? 0);
    }
  }
}

/** Creates a draft owned by the organizer (R01, R02). */
export function createEvent(db: Db, organizerId: string, data: EventFormData): Promise<EventRow> {
  return insertEvent(db, {
    id: newId('evt'),
    organizer_id: organizerId,
    name: data.name,
    starts_at: data.startsAt,
    venue: data.venue,
    capacity: data.capacity,
    price_cents: data.priceCents,
  });
}

/**
 * Edits an event. The row is locked so a concurrent purchase (which increments
 * occupied_seats on the same row) cannot slip between the check and the update (R03).
 */
export function updateEvent(db: Db, id: string, organizerId: string, data: EventFormData): Promise<EventRow> {
  return withTransaction(db, async (trx) => {
    const event = await findOwnedEvent(trx, id, organizerId, { forUpdate: true });
    if (!event) throw new EventActionError('not_found');
    if (event.status === 'cancelled') throw new EventActionError('cancelled');
    if (data.capacity < event.occupied_seats) {
      throw new EventActionError('capacity_below_occupied', event.occupied_seats);
    }
    return trx
      .updateTable('events')
      .set({
        name: data.name,
        starts_at: data.startsAt,
        venue: data.venue,
        capacity: data.capacity,
        price_cents: data.priceCents,
        updated_at: sql<Date>`now()`,
      })
      .where('id', '=', id)
      .returningAll()
      .executeTakeFirstOrThrow();
  });
}

/** draft → published (R02). */
export function publishEvent(db: Db, id: string, organizerId: string): Promise<EventRow> {
  return withTransaction(db, async (trx) => {
    const event = await findOwnedEvent(trx, id, organizerId, { forUpdate: true });
    if (!event) throw new EventActionError('not_found');
    if (event.status === 'cancelled') throw new EventActionError('cancelled');
    if (event.status !== 'draft') throw new EventActionError('not_draft');
    return trx
      .updateTable('events')
      .set({ status: 'published', published_at: sql<Date>`now()`, updated_at: sql<Date>`now()` })
      .where('id', '=', id)
      .returningAll()
      .executeTakeFirstOrThrow();
  });
}

/**
 * published → cancelled (R11). The cancellation hooks (ticket settlement, F06) run in the
 * same transaction: if any of them throws, the whole cancellation is rolled back.
 */
export function cancelEvent(
  db: Db,
  hooks: readonly CancellationHook[],
  id: string,
  organizerId: string,
): Promise<EventRow> {
  return withTransaction(db, async (trx) => {
    const event = await findOwnedEvent(trx, id, organizerId, { forUpdate: true });
    if (!event) throw new EventActionError('not_found');
    if (event.status === 'cancelled') throw new EventActionError('cancelled');
    if (event.status !== 'published') throw new EventActionError('not_published');
    const cancelled = await trx
      .updateTable('events')
      .set({ status: 'cancelled', cancelled_at: sql<Date>`now()`, updated_at: sql<Date>`now()` })
      .where('id', '=', id)
      .returningAll()
      .executeTakeFirstOrThrow();
    for (const hook of hooks) await hook(trx, cancelled);
    return cancelled;
  });
}
