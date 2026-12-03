import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildTestApp, cookieHeader, createUser, getTestDb, loginAs, resetDb } from '../helpers/app.js';
import { eventForm, futureLocal } from '../helpers/events.js';

describe('organizer creates events', () => {
  let app: FastifyInstance;
  let cookie: string;
  let organizerId: string;
  const db = getTestDb();
  beforeAll(async () => { app = await buildTestApp(); });
  afterAll(() => app.close());
  beforeEach(async () => {
    await resetDb();
    const o = await createUser({ role: 'organizer' });
    organizerId = o.id;
    cookie = await loginAs(app, o.email);
  });

  test('organizer creates draft event', async () => {
    const res = await app.inject({ method: 'POST', url: '/organizer/events', headers: { cookie }, payload: eventForm() });
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toMatch(/^\/organizer\/events\/evt_[a-z0-9]{12}$/);
    const row = await db.selectFrom('events').selectAll().executeTakeFirstOrThrow();
    expect(row).toMatchObject({ status: 'draft', price_cents: 10000, capacity: 2, organizer_id: organizerId, occupied_seats: 0 });

    const page = await app.inject({ method: 'GET', url: res.headers.location as string, headers: { cookie: cookieHeader(res, cookie) } });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('Evento criado como rascunho');
    expect(page.body).toContain('Rascunho');

    const list = await app.inject({ method: 'GET', url: '/organizer/events', headers: { cookie } });
    expect(list.body).toContain('Jazz no Porão');
    expect(list.body).toContain(`/organizer/events/${row.id}`);
    expect(list.body).toContain('Rascunho');
    expect(list.body).toContain('R$ 100,00');
  });

  test('new event form renders', async () => {
    const res = await app.inject({ method: 'GET', url: '/organizer/events/new', headers: { cookie } });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('action="/organizer/events"');
  });

  test('create rejects past start date', async () => {
    const res = await app.inject({ method: 'POST', url: '/organizer/events', headers: { cookie }, payload: eventForm({ startsAt: futureLocal(-1) }) });
    expect(res.statusCode).toBe(422);
    expect(res.body).toContain('A data de início precisa estar no futuro');
    expect(await db.selectFrom('events').select('id').execute()).toHaveLength(0);
  });

  test('create rejects invalid capacity and price with PRD messages', async () => {
    const cases: Array<[Record<string, string>, string]> = [
      [{ capacity: '0' }, 'A lotação deve ser um número inteiro maior ou igual a 1'],
      [{ capacity: '1.5' }, 'A lotação deve ser um número inteiro maior ou igual a 1'],
      [{ price: '0' }, 'O preço deve ser maior que zero'],
      [{ name: '' }, 'Campo obrigatório'],
      [{ venue: '' }, 'Campo obrigatório'],
    ];
    for (const [override, message] of cases) {
      const res = await app.inject({ method: 'POST', url: '/organizer/events', headers: { cookie }, payload: eventForm(override) });
      expect(res.statusCode).toBe(422);
      expect(res.body).toContain(message);
    }
    expect(await db.selectFrom('events').select('id').execute()).toHaveLength(0);
  });

  test('capacity 1 and price 0,01 are accepted', async () => {
    const res = await app.inject({ method: 'POST', url: '/organizer/events', headers: { cookie }, payload: eventForm({ capacity: '1', price: '0,01' }) });
    expect(res.statusCode).toBe(302);
    const row = await db.selectFrom('events').select(['capacity', 'price_cents']).executeTakeFirstOrThrow();
    expect(row).toEqual({ capacity: 1, price_cents: 1 });
  });

  test('create keeps typed values on error', async () => {
    const res = await app.inject({ method: 'POST', url: '/organizer/events', headers: { cookie }, payload: eventForm({ name: 'Nome digitado', capacity: '0' }) });
    expect(res.statusCode).toBe(422);
    expect(res.body).toContain('value="Nome digitado"');
  });
});
