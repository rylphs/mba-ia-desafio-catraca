import type { Insertable, Kysely, Selectable } from 'kysely';
import type { Database, EventsTable } from '../db/schema.js';

export type EventRow = Selectable<EventsTable>;
type Conn = Kysely<Database>;

/** Events of one organizer, by start date. */
export function listOrganizerEvents(db: Conn, organizerId: string): Promise<EventRow[]> {
  return db
    .selectFrom('events')
    .selectAll()
    .where('organizer_id', '=', organizerId)
    .orderBy('starts_at', 'asc')
    .orderBy('id', 'asc')
    .execute();
}

/**
 * Loads an event only if it belongs to the organizer (R13): another organizer's event
 * is indistinguishable from a missing one. `forUpdate` locks the row inside a transaction.
 */
export function findOwnedEvent(
  db: Conn,
  id: string,
  organizerId: string,
  opts: { forUpdate?: boolean } = {},
): Promise<EventRow | undefined> {
  let q = db.selectFrom('events').selectAll().where('id', '=', id).where('organizer_id', '=', organizerId);
  if (opts.forUpdate) q = q.forUpdate();
  return q.executeTakeFirst();
}

/** A published (not draft, not cancelled) event, or undefined (R02). */
export function findPublicEvent(db: Conn, id: string): Promise<EventRow | undefined> {
  return db.selectFrom('events').selectAll().where('id', '=', id).where('status', '=', 'published').executeTakeFirst();
}

/** Showcase: published events in ascending start order (R02). */
export function listShowcaseEvents(db: Conn): Promise<EventRow[]> {
  return db
    .selectFrom('events')
    .selectAll()
    .where('status', '=', 'published')
    .orderBy('starts_at', 'asc')
    .orderBy('id', 'asc')
    .execute();
}

export function insertEvent(db: Conn, values: Insertable<EventsTable>): Promise<EventRow> {
  return db.insertInto('events').values(values).returningAll().executeTakeFirstOrThrow();
}
