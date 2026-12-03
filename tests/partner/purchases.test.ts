import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildTestApp, createUser, getTestDb, loginAs, resetDb } from '../helpers/app.js';
import { createEvent } from '../helpers/events.js';
import { buyTicket, CARDS, resolveAllDue } from '../helpers/tickets.js';
import { partner } from '../helpers/partner.js';

const db = getTestDb();
const VALID = { buyerEmail: 'comprador@example.com', cardNumber: CARDS.approveFast };
const ticketCount = async () => Number((await db.selectFrom('tickets').select((eb) => eb.fn.countAll().as('n')).executeTakeFirstOrThrow()).n);

describe('POST /api/partner/events/:eventId/purchases', () => {
  let app: FastifyInstance;
  let organizerId: string;
  beforeAll(async () => { app = await buildTestApp(); });
  afterAll(() => app.close());
  beforeEach(async () => {
    await resetDb();
    organizerId = (await createUser({ role: 'organizer' })).id;
  });

  const buy = (eventId: string, body: unknown = VALID) => partner(app, 'POST', `/events/${eventId}/purchases`, body);
  const seatsOf = async (id: string) => {
    const items = (await partner(app, 'GET', '/events')).json() as Array<{ id: string; availableSeats: number }>;
    return items.find((e) => e.id === id)?.availableSeats;
  };

  test('valid purchase returns 202 pending (F04-AC02)', async () => {
    const e = await createEvent({ organizerId, capacity: 3, priceCents: 4500 });
    const res = await buy(e.id, { buyerEmail: ' Ana@Example.COM ', cardNumber: CARDS.approveFast });
    expect(res.statusCode).toBe(202);
    expect(res.headers['content-type']).toBe('application/json; charset=utf-8');
    const body = res.json() as { ticketId: string; code: string; status: string };
    expect(Object.keys(body).sort()).toEqual(['code', 'status', 'ticketId']);
    expect(body.ticketId).toMatch(/^tkt_[a-z0-9]{12}$/);
    expect(body.code).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/);
    expect(body.status).toBe('pending');
    const row = await db.selectFrom('tickets').selectAll().where('id', '=', body.ticketId).executeTakeFirstOrThrow();
    expect(row).toMatchObject({ channel: 'partner', buyer_email: 'ana@example.com', buyer_user_id: null, status: 'pending', price_paid_cents: 4500, code: body.code });
    expect(await seatsOf(e.id)).toBe(2);
  });

  test('error order: invalid body is 422 before the event is looked up (F04-AC03)', async () => {
    const draft = await createEvent({ organizerId, status: 'draft' });
    const bodies: unknown[] = [
      { cardNumber: CARDS.approveFast },
      { buyerEmail: 'ana@', cardNumber: CARDS.approveFast },
      { buyerEmail: 'ana@example.com', cardNumber: '123' },
      { buyerEmail: 'ana@example.com', cardNumber: 4000000000000001 },
      { buyerEmail: 'ana@example.com' },
      'isto não é json',
      '',
      '[]',
    ];
    for (const id of ['evt_naoexiste00', draft.id]) {
      for (const body of bodies) {
        const res = await buy(id, body);
        expect(res.statusCode, `${id} ${JSON.stringify(body)}`).toBe(422);
        expect(res.json()).toEqual({ error: 'invalid_request' });
      }
    }
    // No body and no content type at all, and a non-JSON content type.
    const bare = await app.inject({ method: 'POST', url: '/api/partner/events/evt_naoexiste00/purchases', headers: { 'x-api-key': 'catraca-partner-key' } });
    expect(bare.statusCode).toBe(422);
    const form = await app.inject({
      method: 'POST',
      url: '/api/partner/events/evt_naoexiste00/purchases',
      headers: { 'x-api-key': 'catraca-partner-key', 'content-type': 'application/x-www-form-urlencoded' },
      payload: 'buyerEmail=ana%40example.com&cardNumber=4000000000000001',
    });
    expect(form.statusCode).toBe(422);
    expect(form.json()).toEqual({ error: 'invalid_request' });
    expect(await ticketCount()).toBe(0);
  });

  test('event not on sale is 404, sold out is 409 (F04-AC03)', async () => {
    const draft = await createEvent({ organizerId, status: 'draft' });
    const cancelled = await createEvent({ organizerId, status: 'cancelled' });
    for (const id of ['evt_naoexiste00', draft.id, cancelled.id]) {
      const res = await buy(id);
      expect(res.statusCode, id).toBe(404);
      expect(res.json()).toEqual({ error: 'event_not_available' });
    }
    const full = await createEvent({ organizerId, capacity: 1 });
    expect((await buy(full.id)).statusCode).toBe(202);
    const res = await buy(full.id);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: 'sold_out' });
    expect(await ticketCount()).toBe(1);
  });

  test('30 concurrent API purchases on 5 seats, two rounds (F04-AC06)', async () => {
    for (let round = 1; round <= 2; round++) {
      const e = await createEvent({ organizerId, capacity: 5, name: `Rajada API ${round}` });
      const responses = await Promise.all(
        Array.from({ length: 30 }, (_, i) => buy(e.id, { buyerEmail: `carga${i}@example.com`, cardNumber: CARDS.approveFast })),
      );
      const codes = responses.map((r) => r.statusCode);
      expect(codes.filter((c) => c === 202)).toHaveLength(5);
      expect(codes.filter((c) => c === 409)).toHaveLength(25);
      const row = await db.selectFrom('events').select('occupied_seats').where('id', '=', e.id).executeTakeFirstOrThrow();
      expect(row.occupied_seats).toBe(5);
      console.log(`API burst round ${round}/2: 5 x 202, 25 x 409`);
    }
  });

  test('slow decline frees the seat (F04-AC07)', async () => {
    const e = await createEvent({ organizerId, capacity: 3 });
    expect(await seatsOf(e.id)).toBe(3);
    const res = await buy(e.id, { buyerEmail: 'lenta@example.com', cardNumber: CARDS.declineSlow });
    const { ticketId } = res.json() as { ticketId: string };
    expect((await partner(app, 'GET', `/tickets/${ticketId}`)).json()).toMatchObject({ status: 'pending' });
    expect(await seatsOf(e.id)).toBe(2);
    const attempt = await db.selectFrom('payment_attempts').selectAll().where('ticket_id', '=', ticketId).executeTakeFirstOrThrow();
    const delay = attempt.due_at.getTime() - attempt.created_at.getTime();
    expect(delay).toBeGreaterThanOrEqual(30_000);
    expect(delay).toBeLessThanOrEqual(40_000);
    await resolveAllDue();
    expect((await partner(app, 'GET', `/tickets/${ticketId}`)).json()).toMatchObject({ status: 'declined' });
    expect(await seatsOf(e.id)).toBe(3);
  });

  test('partner purchase is not linked to the participant account (F04-AC08)', async () => {
    const p = await createUser({ role: 'participant', email: 'participante.f04@example.com' });
    const e = await createEvent({ organizerId, capacity: 3 });
    const res = await buy(e.id, { buyerEmail: 'PARTICIPANTE.F04@example.com', cardNumber: CARDS.approveFast });
    const { code } = res.json() as { code: string };
    const cookie = await loginAs(app, p.email, p.password);
    const page = await app.inject({ method: 'GET', url: '/my-tickets', headers: { cookie } });
    expect(page.statusCode).toBe(200);
    expect(page.body).not.toContain(code);
  });

  test('showcase and API share seats and lifecycle (XF06)', async () => {
    const p = await createUser({ role: 'participant' });
    const cookie = await loginAs(app, p.email, p.password);
    const e = await createEvent({ organizerId, capacity: 2 });

    const showcase = await buyTicket(app, cookie, e.id);
    expect(showcase.statusCode).toBe(302);
    expect((await buy(e.id)).statusCode).toBe(202);
    expect(await seatsOf(e.id)).toBe(0);

    const third = await buy(e.id);
    expect(third.statusCode).toBe(409);
    expect(third.json()).toEqual({ error: 'sold_out' });
    const page = await app.inject({ method: 'GET', url: `/events/${e.id}` });
    expect(page.body).toContain('Ingressos esgotados');
    expect(page.body).not.toContain(`action="/events/${e.id}/purchase"`);

    const st = await db.selectFrom('tickets').select('id').where('event_id', '=', e.id).where('channel', '=', 'showcase').executeTakeFirstOrThrow();
    expect((await partner(app, 'GET', `/tickets/${st.id}`)).json()).toMatchObject({ ticketId: st.id, status: 'pending' });
    await resolveAllDue();
    expect((await partner(app, 'GET', `/tickets/${st.id}`)).json()).toMatchObject({ status: 'confirmed', checkedIn: false });
  });
});
