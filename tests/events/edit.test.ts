import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildTestApp, cookieHeader, createUser, getTestDb, loginAs, resetDb } from '../helpers/app.js';
import { createEvent, eventForm, futureLocal } from '../helpers/events.js';

describe('organizer edits events', () => {
  let app: FastifyInstance;
  let cookie: string;
  let organizerId: string;
  const db = getTestDb();
  const row = (id: string) => db.selectFrom('events').selectAll().where('id', '=', id).executeTakeFirstOrThrow();
  const edit = (id: string, overrides: Record<string, string> = {}) =>
    app.inject({ method: 'POST', url: `/organizer/events/${id}/edit`, headers: { cookie }, payload: eventForm(overrides) });

  beforeAll(async () => { app = await buildTestApp(); });
  afterAll(() => app.close());
  beforeEach(async () => {
    await resetDb();
    const o = await createUser({ role: 'organizer' });
    organizerId = o.id;
    cookie = await loginAs(app, o.email);
  });

  test('edit persists every field and flashes', async () => {
    const e = await createEvent({ organizerId, status: 'draft' });
    const startsAt = futureLocal(40);
    const res = await edit(e.id, { name: 'Novo nome', venue: 'Teatro', capacity: '5', price: '150,50', startsAt });
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe(`/organizer/events/${e.id}`);
    const after = await row(e.id);
    expect(after).toMatchObject({ name: 'Novo nome', venue: 'Teatro', capacity: 5, price_cents: 15050, status: 'draft' });
    const page = await app.inject({ method: 'GET', url: `/organizer/events/${e.id}`, headers: { cookie: cookieHeader(res, cookie) } });
    expect(page.body).toContain('Evento atualizado');
    expect(page.body).toContain(`value="${startsAt}"`);
    expect(page.body).toContain('value="150,50"');
  });

  test('edit rejects past start date', async () => {
    const e = await createEvent({ organizerId });
    const res = await edit(e.id, { startsAt: futureLocal(-1) });
    expect(res.statusCode).toBe(422);
    expect(res.body).toContain('A data de início precisa estar no futuro');
    expect((await row(e.id)).starts_at).toEqual(e.starts_at);
  });

  test('capacity can be lowered and raised without tickets', async () => {
    const e = await createEvent({ organizerId, capacity: 2 });
    expect((await edit(e.id, { capacity: '1' })).statusCode).toBe(302);
    expect((await row(e.id)).capacity).toBe(1);
    expect((await edit(e.id, { capacity: '3' })).statusCode).toBe(302);
    expect((await row(e.id)).capacity).toBe(3);
  });

  test('capacity below occupied seats is rejected', async () => {
    const e = await createEvent({ organizerId, capacity: 2, occupiedSeats: 2 });
    const res = await edit(e.id, { capacity: '1' });
    expect(res.statusCode).toBe(422);
    expect(res.body).toContain('A lotação não pode ser menor que as vagas ocupadas (2)');
    expect((await row(e.id)).capacity).toBe(2);
    expect((await edit(e.id, { capacity: '2' })).statusCode).toBe(302);
    expect((await edit(e.id, { capacity: '3' })).statusCode).toBe(302);
    expect((await row(e.id)).capacity).toBe(3);
  });

  test('database refuses occupied seats above capacity', async () => {
    const e = await createEvent({ organizerId, capacity: 2 });
    await expect(db.updateTable('events').set({ occupied_seats: 3 }).where('id', '=', e.id).execute()).rejects.toThrow(/events_occupied_check/);
  });

  test('invalid edit keeps the typed values', async () => {
    const e = await createEvent({ organizerId });
    const res = await edit(e.id, { name: 'Digitado', price: '0' });
    expect(res.statusCode).toBe(422);
    expect(res.body).toContain('O preço deve ser maior que zero');
    expect(res.body).toContain('value="Digitado"');
    expect((await row(e.id)).name).toBe(e.name);
  });
});
