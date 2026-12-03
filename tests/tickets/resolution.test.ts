import { beforeEach, describe, expect, test } from 'vitest';
import { createUser, getTestDb, resetDb } from '../helpers/app.js';
import { createEvent } from '../helpers/events.js';
import { buyAs, CARDS, resolveAllDue } from '../helpers/tickets.js';
import { applyGatewayResponse } from '../../src/tickets/resolution.js';
import { processDuePayments, startGatewayWorker } from '../../src/tickets/worker.js';
import { purchaseTicket } from '../../src/tickets/purchase.js';

const db = getTestDb();
const status = async (ticketId: string) =>
  (await db.selectFrom('tickets').select('status').where('id', '=', ticketId).executeTakeFirstOrThrow()).status;
const occupied = async (eventId: string) =>
  (await db.selectFrom('events').select('occupied_seats').where('id', '=', eventId).executeTakeFirstOrThrow()).occupied_seats;
const silent = { info: () => {}, error: () => {} };

async function waitFor(check: () => Promise<boolean>, timeoutMs: number): Promise<number> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await check()) return Date.now() - start;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`condition not met in ${timeoutMs} ms`);
}

describe('gateway resolution (R08, R11)', () => {
  let organizerId: string;
  let buyerId: string;
  beforeEach(async () => {
    await resetDb();
    organizerId = (await createUser({ role: 'organizer' })).id;
    buyerId = (await createUser({ role: 'participant' })).id;
  });

  test('approval confirms and decline frees the seat', async () => {
    const e = await createEvent({ organizerId, capacity: 3 });
    const ok = await buyAs(buyerId, e.id, CARDS.approveFast);
    const ko = await buyAs(buyerId, e.id, CARDS.declineFast);
    const other = await buyAs(buyerId, e.id, CARDS.otherEnding);
    if (!ok.ok || !ko.ok || !other.ok) throw new Error('purchase failed');
    expect(await occupied(e.id)).toBe(3);
    expect(await processDuePayments(db)).toBe(0); // nothing is due yet
    expect(await resolveAllDue()).toBe(3);
    expect(await status(ok.ticket.id)).toBe('confirmed');
    expect(await status(ko.ticket.id)).toBe('declined');
    expect(await status(other.ticket.id)).toBe('declined');
    expect(await occupied(e.id)).toBe(1);
    const results = await db.selectFrom('payment_attempts').select(['result', 'processed_at']).execute();
    expect(results.every((r) => r.result === 'applied' && r.processed_at !== null)).toBe(true);
  });

  test('response for a non pending ticket changes nothing', async () => {
    const e = await createEvent({ organizerId, capacity: 2 });
    const r = await buyAs(buyerId, e.id, CARDS.approveSlow);
    if (!r.ok) throw new Error('purchase failed');
    await db.updateTable('tickets').set({ status: 'cancelled' }).where('id', '=', r.ticket.id).execute();
    expect(await applyGatewayResponse(db, r.ticket.id, 'approved')).toBe('ignored');
    expect(await status(r.ticket.id)).toBe('cancelled');
    await resolveAllDue();
    expect(await status(r.ticket.id)).toBe('cancelled');
    expect(await occupied(e.id)).toBe(1);
    const attempt = await db.selectFrom('payment_attempts').select('result').where('ticket_id', '=', r.ticket.id).executeTakeFirstOrThrow();
    expect(attempt.result).toBe('ignored');
    // A decline for a refunded ticket does not release a seat either.
    await db.updateTable('tickets').set({ status: 'refunded' }).where('id', '=', r.ticket.id).execute();
    expect(await applyGatewayResponse(db, r.ticket.id, 'declined')).toBe('ignored');
    expect(await occupied(e.id)).toBe(1);
  });

  test('worker applies responses with scaled delays', async () => {
    const e = await createEvent({ organizerId, capacity: 5 });
    const buy = (cardNumber: string) => purchaseTicket(db, { eventId: e.id, buyer: { userId: buyerId }, channel: 'showcase', cardNumber }, { delayScale: 0.01 });
    const fastOk = await buy(CARDS.approveFast);
    const fastKo = await buy(CARDS.declineFast);
    const slow = await buy(CARDS.approveSlow);
    if (!fastOk.ok || !fastKo.ok || !slow.ok) throw new Error('purchase failed');
    const stop = startGatewayWorker(db, silent, 20);
    try {
      await waitFor(async () => (await status(fastOk.ticket.id)) === 'confirmed' && (await status(fastKo.ticket.id)) === 'declined', 1000);
      expect(await status(slow.ticket.id)).toBe('pending');
      await waitFor(async () => (await status(slow.ticket.id)) === 'confirmed', 2000);
    } finally {
      await stop();
    }
    expect(await occupied(e.id)).toBe(2);
  });

  test('due attempts survive a restart', async () => {
    const e = await createEvent({ organizerId });
    const r = await buyAs(buyerId, e.id, CARDS.approveFast);
    if (!r.ok) throw new Error('purchase failed');
    // The worker was "down" while the response became due.
    await db.updateTable('payment_attempts').set({ due_at: new Date(Date.now() - 60_000) }).execute();
    const stop = startGatewayWorker(db, silent, 20);
    try {
      await waitFor(async () => (await status(r.ticket.id)) === 'confirmed', 1000);
    } finally {
      await stop();
    }
  });
});
