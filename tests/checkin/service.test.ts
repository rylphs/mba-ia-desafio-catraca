import { beforeEach, describe, expect, test } from 'vitest';
import { createUser, getTestDb, resetDb } from '../helpers/app.js';
import { createEvent } from '../helpers/events.js';
import { buyAs, CARDS, resolveAllDue } from '../helpers/tickets.js';
import { CHECKIN_MESSAGES, checkInTicket, normalizeTicketCode } from '../../src/checkin/service.js';
import type { TicketRow } from '../../src/tickets/purchase.js';

const db = getTestDb();
const ticketRow = (id: string) => db.selectFrom('tickets').selectAll().where('id', '=', id).executeTakeFirstOrThrow();

describe('checkInTicket (R10)', () => {
  let organizerId: string;
  let participantId: string;
  beforeEach(async () => {
    await resetDb();
    organizerId = (await createUser({ role: 'organizer' })).id;
    participantId = (await createUser({ role: 'participant' })).id;
  });

  async function ticket(eventId: string, card: string = CARDS.approveFast, resolve = true): Promise<TicketRow> {
    const r = await buyAs(participantId, eventId, card);
    if (!r.ok) throw new Error(`purchase failed: ${r.reason}`);
    if (resolve) await resolveAllDue();
    return ticketRow(r.ticket.id);
  }

  test('normalizeTicketCode trims and uppercases', () => {
    expect(normalizeTicketCode('  abcd2345 ')).toBe('ABCD2345');
    expect(normalizeTicketCode(undefined)).toBe('');
    expect(normalizeTicketCode(42)).toBe('');
  });

  test('unknown and empty codes are invalid (F05-AC01)', async () => {
    const e = await createEvent({ organizerId });
    for (const code of ['ZZZZZZZZ', '', '   ', undefined]) {
      expect(await checkInTicket(db, e.id, code)).toEqual({ outcome: 'invalid', message: 'Ingresso inválido para este evento' });
    }
  });

  test('code of another event is invalid even when confirmed (F05-AC02)', async () => {
    const other = await createEvent({ organizerId: (await createUser({ role: 'organizer' })).id });
    const e = await createEvent({ organizerId });
    const t = await ticket(other.id);
    expect(t.status).toBe('confirmed');
    expect((await checkInTicket(db, e.id, t.code)).message).toBe(CHECKIN_MESSAGES.invalid);
    expect((await ticketRow(t.id)).checked_in_at).toBeNull();
  });

  test('cancelled event wins over not confirmed (F05-AC03)', async () => {
    const e = await createEvent({ organizerId, capacity: 5 });
    const confirmed = await ticket(e.id);
    const pending = await ticket(e.id, CARDS.approveSlow, false); // bought last: stays pending
    expect((await ticketRow(pending.id)).status).toBe('pending');
    await db.updateTable('events').set({ status: 'cancelled' }).where('id', '=', e.id).execute();
    expect((await checkInTicket(db, e.id, pending.code)).message).toBe('Evento cancelado');
    expect((await checkInTicket(db, e.id, confirmed.code)).message).toBe('Evento cancelado');
    expect((await checkInTicket(db, e.id, 'ZZZZZZZZ')).message).toBe(CHECKIN_MESSAGES.invalid);
    expect((await ticketRow(confirmed.id)).checked_in_at).toBeNull();
  });

  test('pending, declined, cancelled and refunded are not confirmed (F05-AC04)', async () => {
    const e = await createEvent({ organizerId, capacity: 5 });
    const declined = await ticket(e.id, CARDS.declineFast);
    const forced = await ticket(e.id);
    const pending = await ticket(e.id, CARDS.approveSlow, false); // bought last: stays pending
    expect((await ticketRow(pending.id)).status).toBe('pending');
    expect((await ticketRow(declined.id)).status).toBe('declined');
    for (const t of [pending, declined]) {
      expect(await checkInTicket(db, e.id, t.code)).toEqual({ outcome: 'not_confirmed', message: 'Ingresso não confirmado' });
    }
    for (const status of ['cancelled', 'refunded'] as const) {
      await db.updateTable('tickets').set({ status }).where('id', '=', forced.id).execute();
      expect((await checkInTicket(db, e.id, forced.code)).outcome).toBe('not_confirmed');
    }
  });

  test('confirmed is admitted once (F05-AC05) with a normalized code (F05-AC06)', async () => {
    const e = await createEvent({ organizerId });
    const t = await ticket(e.id);
    expect(await checkInTicket(db, e.id, `  ${t.code.toLowerCase()} `)).toEqual({ outcome: 'admitted', message: 'Entrada liberada' });
    const first = (await ticketRow(t.id)).checked_in_at;
    expect(first).toBeInstanceOf(Date);
    expect(await checkInTicket(db, e.id, t.code)).toEqual({ outcome: 'already_used', message: 'Ingresso já utilizado' });
    expect((await ticketRow(t.id)).checked_in_at).toEqual(first);
  });

  test('concurrent submissions admit exactly once, 20 rounds (F05-AC07)', async () => {
    const e = await createEvent({ organizerId, capacity: 20 });
    for (let round = 1; round <= 20; round++) {
      const t = await ticket(e.id);
      const results = await Promise.all(Array.from({ length: 5 }, () => checkInTicket(db, e.id, t.code)));
      const admitted = results.filter((r) => r.outcome === 'admitted').length;
      const used = results.filter((r) => r.outcome === 'already_used').length;
      expect(admitted).toBe(1);
      expect(used).toBe(4);
      console.log(`check-in race round ${round}/20: ${admitted} admitted, ${used} already_used`);
    }
  });
});
