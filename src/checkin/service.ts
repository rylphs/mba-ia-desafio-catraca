import { sql } from 'kysely';
import type { Db } from '../db/database.js';

/** R10 messages, literal (PRD). */
export const CHECKIN_MESSAGES = {
  invalid: 'Ingresso inválido para este evento',
  event_cancelled: 'Evento cancelado',
  not_confirmed: 'Ingresso não confirmado',
  already_used: 'Ingresso já utilizado',
  admitted: 'Entrada liberada',
} as const;

export type CheckInOutcome = keyof typeof CHECKIN_MESSAGES;

export interface CheckInResult {
  outcome: CheckInOutcome;
  message: string;
}

/** Spaces at the ends removed and upper-cased before the lookup (R10). */
export function normalizeTicketCode(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().toUpperCase() : '';
}

interface TicketState {
  id: string;
  status: string;
  checked_in_at: Date | null;
  event_status: string;
}

/** R10, items 1–4: the first true condition wins. Null means the ticket can be admitted. */
function classify(ticket: TicketState | undefined): CheckInOutcome | null {
  if (!ticket) return 'invalid';
  if (ticket.event_status === 'cancelled') return 'event_cancelled';
  if (ticket.status !== 'confirmed') return 'not_confirmed';
  if (ticket.checked_in_at !== null) return 'already_used';
  return null;
}

function result(outcome: CheckInOutcome): CheckInResult {
  return { outcome, message: CHECKIN_MESSAGES[outcome] };
}

/**
 * Check-in of `rawCode` in the event `eventId` (R10). A code of another event is the same
 * as an unknown code. Admission is a conditional UPDATE (checked_in_at null → now(), only
 * while confirmed): of concurrent submissions exactly one admits; the others are
 * re-classified (already used, or event cancelled if a cancellation won the race).
 * The caller guarantees the event belongs to the organizer (R13).
 */
export async function checkInTicket(db: Db, eventId: string, rawCode: unknown): Promise<CheckInResult> {
  const code = normalizeTicketCode(rawCode);
  if (code === '') return result('invalid');

  const load = () =>
    db
      .selectFrom('tickets')
      .innerJoin('events', 'events.id', 'tickets.event_id')
      .select(['tickets.id', 'tickets.status', 'tickets.checked_in_at', 'events.status as event_status'])
      .where('tickets.code', '=', code)
      .where('tickets.event_id', '=', eventId)
      .executeTakeFirst();

  const ticket = await load();
  const outcome = classify(ticket);
  if (outcome) return result(outcome);

  const admitted = await db
    .updateTable('tickets')
    .set({ checked_in_at: sql<Date>`now()`, updated_at: sql<Date>`now()` })
    .where('id', '=', ticket!.id)
    .where('status', '=', 'confirmed')
    .where('checked_in_at', 'is', null)
    .where(({ exists, selectFrom }) =>
      exists(selectFrom('events').select('events.id').where('events.id', '=', eventId).where('events.status', '!=', 'cancelled')),
    )
    .returning('id')
    .executeTakeFirst();
  if (admitted) return result('admitted');

  // Lost a race: re-read and classify again (never admits twice).
  return result(classify(await load()) ?? 'already_used');
}
