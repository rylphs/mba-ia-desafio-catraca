import { beforeEach, describe, expect, test } from 'vitest';
import { createUser, getTestDb, resetDb } from '../helpers/app.js';
import { createEvent } from '../helpers/events.js';
import { buyAs, CARDS, resolveAllDue } from '../helpers/tickets.js';
import { loadEventMetrics } from '../../src/dashboard/service.js';
import { purchaseTicket } from '../../src/tickets/purchase.js';

const db = getTestDb();

describe('loadEventMetrics (R12)', () => {
  let organizerId: string;
  let participantId: string;
  beforeEach(async () => {
    await resetDb();
    organizerId = (await createUser({ role: 'organizer' })).id;
    participantId = (await createUser({ role: 'participant' })).id;
  });

  async function buy(eventId: string, card: string = CARDS.approveFast) {
    const r = await buyAs(participantId, eventId, card);
    if (!r.ok) throw new Error(r.reason);
    return r.ticket;
  }
  const setStatus = (id: string, status: 'cancelled' | 'refunded') => db.updateTable('tickets').set({ status }).where('id', '=', id).execute();

  test('a new event: zeros and available = capacity', async () => {
    const e = await createEvent({ organizerId, capacity: 7 });
    expect(await loadEventMetrics(db, e.id)).toEqual({ confirmed: 0, pending: 0, checkins: 0, available: 7, revenueCents: 0, refunded: 0 });
    const draft = await createEvent({ organizerId, capacity: 3, status: 'draft' });
    expect((await loadEventMetrics(db, draft.id)).available).toBe(3);
  });

  test('confirmed includes checked-in; checkins only confirmed checked-in (F07-AC02)', async () => {
    const e = await createEvent({ organizerId, capacity: 5 });
    const a = await buy(e.id);
    await buy(e.id);
    const c = await buy(e.id);
    await resolveAllDue();
    await db.updateTable('tickets').set({ checked_in_at: new Date() }).where('id', 'in', [a.id, c.id]).execute();
    await setStatus(c.id, 'refunded'); // refunded after check-in: not a check-in anymore
    expect(await loadEventMetrics(db, e.id)).toMatchObject({ confirmed: 2, checkins: 1, refunded: 1 });
  });

  test('revenue sums the price paid by confirmed tickets only (F07-AC03, XF14)', async () => {
    const e = await createEvent({ organizerId, capacity: 10, priceCents: 10000 });
    await buy(e.id);
    await buy(e.id);
    await db.updateTable('events').set({ price_cents: 15000 }).where('id', '=', e.id).execute();
    await buy(e.id);
    await buy(e.id, CARDS.declineFast);
    const toCancel = await buy(e.id);
    const toRefund = await buy(e.id);
    await resolveAllDue();
    await setStatus(toCancel.id, 'cancelled');
    await setStatus(toRefund.id, 'refunded');
    await buy(e.id, CARDS.approveSlow); // pending
    const m = await loadEventMetrics(db, e.id);
    expect(m).toMatchObject({ confirmed: 3, pending: 1, revenueCents: 35000, refunded: 1 });
  });

  test('available follows R05 and the seat counter; 0 when cancelled (F07-AC04)', async () => {
    const e = await createEvent({ organizerId, capacity: 5 });
    await buy(e.id);
    await buy(e.id, CARDS.declineFast);
    await resolveAllDue();
    await buy(e.id, CARDS.approveSlow);
    const m = await loadEventMetrics(db, e.id);
    const row = await db.selectFrom('events').select(['capacity', 'occupied_seats']).where('id', '=', e.id).executeTakeFirstOrThrow();
    expect(m.available).toBe(5 - 1 - 1);
    expect(m.available).toBe(row.capacity - row.occupied_seats);
    await db.updateTable('events').set({ status: 'cancelled' }).where('id', '=', e.id).execute();
    expect((await loadEventMetrics(db, e.id)).available).toBe(0);
  });

  test('refunded are counted apart from confirmed and revenue (F07-AC05)', async () => {
    const e = await createEvent({ organizerId, capacity: 5 });
    const t = await buy(e.id);
    await buy(e.id);
    await resolveAllDue();
    await setStatus(t.id, 'refunded');
    expect(await loadEventMetrics(db, e.id)).toMatchObject({ confirmed: 1, revenueCents: 10000, refunded: 1 });
  });

  test('pending drops when the gateway answers (F07-AC06)', async () => {
    const e = await createEvent({ organizerId, capacity: 5 });
    await buy(e.id);
    expect(await loadEventMetrics(db, e.id)).toMatchObject({ pending: 1, confirmed: 0 });
    await resolveAllDue();
    expect(await loadEventMetrics(db, e.id)).toMatchObject({ pending: 0, confirmed: 1 });
  });

  test('partner and showcase tickets count alike', async () => {
    const e = await createEvent({ organizerId, capacity: 5 });
    await buy(e.id);
    await purchaseTicket(db, { eventId: e.id, buyer: { email: 'p@example.com' }, channel: 'partner', cardNumber: CARDS.approveFast }, { delayScale: 1 });
    await resolveAllDue();
    expect(await loadEventMetrics(db, e.id)).toMatchObject({ confirmed: 2, revenueCents: 20000, available: 3 });
  });

  test('other events do not leak into the numbers', async () => {
    const e = await createEvent({ organizerId, capacity: 5 });
    const other = await createEvent({ organizerId, capacity: 5 });
    await buy(other.id);
    await resolveAllDue();
    expect(await loadEventMetrics(db, e.id)).toEqual({ confirmed: 0, pending: 0, checkins: 0, available: 5, revenueCents: 0, refunded: 0 });
  });
});
