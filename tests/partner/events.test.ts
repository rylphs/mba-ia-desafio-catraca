import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildTestApp, createUser, getTestDb, loginAs, resetDb } from '../helpers/app.js';
import { createEvent, eventForm, futureLocal } from '../helpers/events.js';
import { partner } from '../helpers/partner.js';

const db = getTestDb();

describe('GET /api/partner/events', () => {
  let app: FastifyInstance;
  let organizerId: string;
  let cookie: string;
  beforeAll(async () => { app = await buildTestApp(); });
  afterAll(() => app.close());
  beforeEach(async () => {
    await resetDb();
    const org = await createUser({ role: 'organizer' });
    organizerId = org.id;
    cookie = await loginAs(app, org.email);
  });

  const listed = async () => {
    const res = await partner(app, 'GET', '/events');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/json; charset=utf-8');
    return res.json() as Array<Record<string, unknown>>;
  };

  test('lists only published events with exact fields (F04-AC01)', async () => {
    await createEvent({ organizerId, status: 'draft', name: 'Rascunho' });
    await createEvent({ organizerId, status: 'cancelled', name: 'Cancelado' });
    const startsAt = new Date('2027-03-10T00:30:00Z'); // 09/03/2027 21:30 in São Paulo
    const p = await createEvent({ organizerId, name: 'Publicado', capacity: 5, occupiedSeats: 2, priceCents: 12345, startsAt });
    const items = await listed();
    expect(items).toEqual([
      { id: p.id, name: 'Publicado', startsAt: '2027-03-09T21:30:00-03:00', priceCents: 12345, availableSeats: 3 },
    ]);
    expect(Object.keys(items[0]!).sort()).toEqual(['availableSeats', 'id', 'name', 'priceCents', 'startsAt']);
  });

  test('ordered by start date', async () => {
    const later = await createEvent({ organizerId, startsAt: new Date(Date.now() + 40 * 86_400_000) });
    const sooner = await createEvent({ organizerId, startsAt: new Date(Date.now() + 10 * 86_400_000) });
    expect((await listed()).map((e) => e.id)).toEqual([sooner.id, later.id]);
  });

  test('empty list is an empty array', async () => {
    expect(await listed()).toEqual([]);
  });

  test('listing mirrors the event lifecycle (XF05)', async () => {
    const form = eventForm({ name: 'Ciclo', capacity: '4', price: '100,00', startsAt: futureLocal(20) });
    const created = await app.inject({ method: 'POST', url: '/organizer/events', headers: { cookie }, payload: form });
    expect(created.statusCode).toBe(302);
    const id = created.headers.location!.split('/').pop()!;
    const find = async () => (await listed()).find((e) => e.id === id);

    expect(await find()).toBeUndefined();
    const act = (action: string, payload?: Record<string, string>) =>
      app.inject({ method: 'POST', url: `/organizer/events/${id}/${action}`, headers: { cookie }, payload });

    expect((await act('publish')).statusCode).toBe(302);
    expect(await find()).toMatchObject({ priceCents: 10000, availableSeats: 4 });

    expect((await act('edit', { ...form, price: '150,00' })).statusCode).toBe(302);
    expect(await find()).toMatchObject({ priceCents: 15000, availableSeats: 4 });

    expect((await act('cancel')).statusCode).toBe(302);
    expect(await find()).toBeUndefined();
    expect((await db.selectFrom('events').select('status').where('id', '=', id).executeTakeFirstOrThrow()).status).toBe('cancelled');
  });
});
