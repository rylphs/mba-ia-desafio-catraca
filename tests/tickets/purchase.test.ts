import { beforeEach, describe, expect, test } from 'vitest';
import { createUser, getTestDb, resetDb } from '../helpers/app.js';
import { createEvent } from '../helpers/events.js';
import { buyAs, CARDS } from '../helpers/tickets.js';
import { purchaseTicket } from '../../src/tickets/purchase.js';
import { availableSeats } from '../../src/tickets/availability.js';
import { TICKET_CODE_RE } from '../../src/tickets/codes.js';

const db = getTestDb();
const event = (id: string) => db.selectFrom('events').selectAll().where('id', '=', id).executeTakeFirstOrThrow();
const ticketsOf = (eventId: string) => db.selectFrom('tickets').selectAll().where('event_id', '=', eventId).execute();

describe('purchase service (R05–R07, R09)', () => {
  let organizerId: string;
  let buyerId: string;
  beforeEach(async () => {
    await resetDb();
    organizerId = (await createUser({ role: 'organizer' })).id;
    buyerId = (await createUser({ role: 'participant' })).id;
  });

  test('purchase creates a pending ticket and schedules the gateway', async () => {
    const e = await createEvent({ organizerId, capacity: 3, priceCents: 12345 });
    const r = await buyAs(buyerId, e.id, CARDS.approveSlow);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.ticket).toMatchObject({ status: 'pending', buyer_user_id: buyerId, channel: 'showcase', price_paid_cents: 12345, checked_in_at: null });
    expect(r.ticket.id).toMatch(/^tkt_[a-z0-9]{12}$/);
    expect(r.ticket.code).toMatch(TICKET_CODE_RE);
    expect((await event(e.id)).occupied_seats).toBe(1);
    expect(availableSeats(await event(e.id))).toBe(2);
    const attempt = await db.selectFrom('payment_attempts').selectAll().where('ticket_id', '=', r.ticket.id).executeTakeFirstOrThrow();
    expect(attempt).toMatchObject({ card_last4: '0003', outcome: 'approved', processed_at: null, result: null });
    const delay = attempt.due_at.getTime() - attempt.created_at.getTime();
    expect(delay).toBeGreaterThanOrEqual(30_000);
    expect(delay).toBeLessThanOrEqual(40_000);
  });

  test('partner buyer is stored by e-mail', async () => {
    const e = await createEvent({ organizerId });
    const r = await purchaseTicket(db, { eventId: e.id, buyer: { email: 'ana@example.com' }, channel: 'partner', cardNumber: CARDS.approveFast }, { delayScale: 1 });
    expect(r.ok && r.ticket.buyer_email === 'ana@example.com' && r.ticket.buyer_user_id === null && r.ticket.channel === 'partner').toBe(true);
  });

  test('invalid card creates nothing', async () => {
    const e = await createEvent({ organizerId });
    for (const card of ['123', '40000000000000011', '', 'abcdabcdabcdabcd']) {
      expect(await buyAs(buyerId, e.id, card)).toEqual({ ok: false, reason: 'invalid_card' });
    }
    expect(await ticketsOf(e.id)).toHaveLength(0);
    expect((await event(e.id)).occupied_seats).toBe(0);
  });

  test('sold out when no seat is left', async () => {
    const e = await createEvent({ organizerId, capacity: 1 });
    expect((await buyAs(buyerId, e.id)).ok).toBe(true);
    expect(await buyAs(buyerId, e.id)).toEqual({ ok: false, reason: 'sold_out' });
    expect(await ticketsOf(e.id)).toHaveLength(1);
    expect((await event(e.id)).occupied_seats).toBe(1);
  });

  test('draft, cancelled and missing events are not available', async () => {
    const draft = await createEvent({ organizerId, status: 'draft' });
    const cancelled = await createEvent({ organizerId, status: 'cancelled' });
    for (const id of [draft.id, cancelled.id, 'evt_naoexiste00']) {
      expect(await buyAs(buyerId, id)).toEqual({ ok: false, reason: 'event_not_available' });
    }
    expect(await db.selectFrom('tickets').select('id').execute()).toHaveLength(0);
  });

  test('cancelled event has zero available seats', () => {
    expect(availableSeats({ status: 'cancelled', capacity: 10, occupied_seats: 2 })).toBe(0);
    expect(availableSeats({ status: 'published', capacity: 10, occupied_seats: 2 })).toBe(8);
  });

  test('codes are unique in the database', async () => {
    const e = await createEvent({ organizerId });
    const r = await buyAs(buyerId, e.id);
    if (!r.ok) throw new Error('purchase failed');
    await expect(
      db.insertInto('tickets').values({ id: 'tkt_duplicado01', code: r.ticket.code, event_id: e.id, buyer_email: 'x@example.com', channel: 'partner', price_paid_cents: 100 }).execute(),
    ).rejects.toThrow(/tickets_code_key/);
  });
});
