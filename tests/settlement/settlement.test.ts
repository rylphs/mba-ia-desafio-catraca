import { beforeEach, describe, expect, test } from 'vitest';
import { createUser, getTestDb, resetDb } from '../helpers/app.js';
import { createEvent } from '../helpers/events.js';
import { buyAs, CARDS, resolveAllDue } from '../helpers/tickets.js';
import { cancelEvent, EventActionError } from '../../src/events/service.js';
import { createEventExtensions } from '../../src/events/extensions.js';
import { registerCancellationSettlement, settlementHook } from '../../src/settlement/register.js';
import { purchaseTicket } from '../../src/tickets/purchase.js';

const db = getTestDb();
const ticketRow = (id: string) => db.selectFrom('tickets').selectAll().where('id', '=', id).executeTakeFirstOrThrow();
const eventRow = (id: string) => db.selectFrom('events').selectAll().where('id', '=', id).executeTakeFirstOrThrow();

describe('settlement on cancellation (R11)', () => {
  let organizerId: string;
  let participantId: string;
  beforeEach(async () => {
    await resetDb();
    organizerId = (await createUser({ role: 'organizer' })).id;
    participantId = (await createUser({ role: 'participant' })).id;
  });

  async function buy(eventId: string, card: string) {
    const r = await buyAs(participantId, eventId, card);
    if (!r.ok) throw new Error(`purchase failed: ${r.reason}`);
    return r.ticket;
  }
  const cancel = (eventId: string, hooks = [settlementHook]) => cancelEvent(db, hooks, eventId, organizerId);

  test('registration is idempotent', () => {
    const ext = createEventExtensions();
    registerCancellationSettlement(ext);
    registerCancellationSettlement(ext);
    expect(ext.cancellationHooks).toEqual([settlementHook]);
  });

  test('confirmed become refunded and pending become cancelled (F06-AC01)', async () => {
    const e = await createEvent({ organizerId, capacity: 5 });
    const confirmed = await buy(e.id, CARDS.approveFast);
    await resolveAllDue();
    const pending = await buy(e.id, CARDS.approveSlow);
    expect((await eventRow(e.id)).occupied_seats).toBe(2);
    await cancel(e.id);
    expect((await ticketRow(confirmed.id)).status).toBe('refunded');
    expect((await ticketRow(pending.id)).status).toBe('cancelled');
    expect(await eventRow(e.id)).toMatchObject({ status: 'cancelled', occupied_seats: 0 });
  });

  test('late gateway responses change nothing (F06-AC02)', async () => {
    const e = await createEvent({ organizerId, capacity: 5 });
    const approve = await buy(e.id, CARDS.approveSlow);
    const decline = await buy(e.id, CARDS.declineSlow);
    await cancel(e.id);
    await resolveAllDue();
    for (const t of [approve, decline]) {
      expect((await ticketRow(t.id)).status).toBe('cancelled');
      const attempt = await db.selectFrom('payment_attempts').selectAll().where('ticket_id', '=', t.id).executeTakeFirstOrThrow();
      expect(attempt.result).toBe('ignored');
    }
    expect((await eventRow(e.id)).occupied_seats).toBe(0);
  });

  test('declined stays declined and checked-in is preserved (F06-AC03)', async () => {
    const e = await createEvent({ organizerId, capacity: 5 });
    const declined = await buy(e.id, CARDS.declineFast);
    const checkedIn = await buy(e.id, CARDS.approveFast);
    await resolveAllDue();
    const at = new Date('2026-12-01T12:00:00Z');
    await db.updateTable('tickets').set({ checked_in_at: at }).where('id', '=', checkedIn.id).execute();
    await cancel(e.id);
    expect(await ticketRow(declined.id)).toMatchObject({ status: 'declined', checked_in_at: null });
    expect(await ticketRow(checkedIn.id)).toMatchObject({ status: 'refunded', checked_in_at: at });
    expect((await eventRow(e.id)).occupied_seats).toBe(0);
  });

  test('forced failure rolls back everything (F06-AC06)', async () => {
    const e = await createEvent({ organizerId, capacity: 5 });
    const confirmed = await buy(e.id, CARDS.approveFast);
    await resolveAllDue();
    const pending = await buy(e.id, CARDS.approveSlow);
    const before = await Promise.all([ticketRow(confirmed.id), ticketRow(pending.id)]);
    let settledInside = false;
    const failing = async () => {
      // The settlement already ran in this transaction; now the cancellation fails.
      settledInside = true;
      throw new Error('falha forçada durante o acerto');
    };
    await expect(cancel(e.id, [settlementHook, failing])).rejects.toThrow('falha forçada');
    expect(settledInside).toBe(true);
    const after = await Promise.all([ticketRow(confirmed.id), ticketRow(pending.id)]);
    expect(after).toEqual(before);
    const event = await eventRow(e.id);
    expect(event).toMatchObject({ status: 'published', occupied_seats: 2, cancelled_at: null });
    console.log(`F06-AC06 rollback: event ${event.status}, ${after.length} tickets unchanged, occupied ${event.occupied_seats}`);
  });

  test('cancel twice does not settle again', async () => {
    const e = await createEvent({ organizerId, capacity: 5 });
    await buy(e.id, CARDS.approveFast);
    await resolveAllDue();
    await cancel(e.id);
    const err = await cancel(e.id).catch((x: unknown) => x);
    expect(err).toBeInstanceOf(EventActionError);
    expect((err as EventActionError).userMessage).toBe('Evento cancelado não pode ser alterado');
    expect((await eventRow(e.id)).occupied_seats).toBe(0);
  });

  test('purchases racing a cancellation never leave a live ticket, 20 rounds', async () => {
    for (let round = 1; round <= 20; round++) {
      const e = await createEvent({ organizerId, capacity: 30, name: `Corrida ${round}` });
      const purchases = Array.from({ length: 30 }, (_, i) =>
        purchaseTicket(db, { eventId: e.id, buyer: { email: `corrida${i}@example.com` }, channel: 'partner', cardNumber: CARDS.approveFast }, { delayScale: 1 }),
      );
      const [results] = await Promise.all([Promise.all(purchases), cancel(e.id)]);
      for (const r of results) if (!r.ok) expect(r.reason).toBe('event_not_available');
      const tickets = await db.selectFrom('tickets').select('status').where('event_id', '=', e.id).execute();
      const live = tickets.filter((t) => t.status === 'pending' || t.status === 'confirmed').length;
      expect(live).toBe(0);
      expect(tickets).toHaveLength(results.filter((r) => r.ok).length);
      expect(await eventRow(e.id)).toMatchObject({ status: 'cancelled', occupied_seats: 0 });
      console.log(`cancel race round ${round}/20: ${tickets.length} settled, ${live} live`);
    }
  });
});
