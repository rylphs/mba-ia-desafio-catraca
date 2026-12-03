import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildTestApp, createUser, getTestDb, loginAs, resetDb } from '../helpers/app.js';
import { createEvent, eventForm } from '../helpers/events.js';
import type { EventRow } from '../../src/events/repository.js';

const db = getTestDb();
const row = (id: string) => db.selectFrom('events').selectAll().where('id', '=', id).executeTakeFirstOrThrow();

describe('ownership and guards (R13)', () => {
  let app: FastifyInstance;
  let event: EventRow;
  let cookieA: string;
  let cookieB: string;
  let cookieP: string;
  const routes = (id: string) => [
    { method: 'GET' as const, url: '/organizer/events' },
    { method: 'GET' as const, url: '/organizer/events/new' },
    { method: 'POST' as const, url: '/organizer/events' },
    { method: 'GET' as const, url: `/organizer/events/${id}` },
    { method: 'POST' as const, url: `/organizer/events/${id}/edit` },
    { method: 'POST' as const, url: `/organizer/events/${id}/publish` },
    { method: 'POST' as const, url: `/organizer/events/${id}/cancel` },
  ];

  beforeAll(async () => { app = await buildTestApp(); });
  afterAll(() => app.close());
  beforeEach(async () => {
    await resetDb();
    const a = await createUser({ role: 'organizer' });
    const b = await createUser({ role: 'organizer' });
    const p = await createUser({ role: 'participant' });
    event = await createEvent({ organizerId: a.id, name: 'Privado de A', venue: 'Local secreto', capacity: 4321, priceCents: 98765, status: 'draft' });
    cookieA = await loginAs(app, a.email);
    cookieB = await loginAs(app, b.email);
    cookieP = await loginAs(app, p.email);
  });

  test('other organizer sees nothing and changes nothing', async () => {
    const list = await app.inject({ method: 'GET', url: '/organizer/events', headers: { cookie: cookieB } });
    expect(list.body).not.toContain('Privado de A');
    const before = await row(event.id);
    const manage = await app.inject({ method: 'GET', url: `/organizer/events/${event.id}`, headers: { cookie: cookieB } });
    expect(manage.statusCode).toBe(404);
    expect(manage.body).toContain('Evento não encontrado');
    for (const leak of ['Privado de A', 'Local secreto', '4321', '987,65']) expect(manage.body).not.toContain(leak);
    for (const action of ['edit', 'publish', 'cancel']) {
      const res = await app.inject({
        method: 'POST', url: `/organizer/events/${event.id}/${action}`, headers: { cookie: cookieB },
        payload: action === 'edit' ? eventForm({ name: 'Roubado' }) : undefined,
      });
      expect(res.statusCode).toBe(404);
      expect(res.body).toContain('Evento não encontrado');
      expect(res.body).not.toContain('Privado de A');
    }
    expect(await row(event.id)).toEqual(before);
  });

  test('unknown event id is 404 for its organizer too', async () => {
    const res = await app.inject({ method: 'GET', url: '/organizer/events/evt_naoexiste00', headers: { cookie: cookieA } });
    expect(res.statusCode).toBe(404);
    expect(res.body).toContain('Evento não encontrado');
  });

  test('visitor and participant cannot reach any organizer route', async () => {
    const before = await row(event.id);
    for (const r of routes(event.id)) {
      const visitor = await app.inject({ ...r });
      expect(visitor.statusCode, `${r.method} ${r.url}`).toBe(302);
      expect(visitor.headers.location).toBe('/login');
      expect(visitor.body).not.toContain('Privado de A');
      const participant = await app.inject({ ...r, headers: { cookie: cookieP } });
      expect(participant.statusCode, `${r.method} ${r.url}`).toBe(403);
      expect(participant.body).toContain('Acesso restrito a organizadores');
      expect(participant.body).not.toContain('Privado de A');
    }
    expect(await row(event.id)).toEqual(before);
    expect(await db.selectFrom('events').select('id').execute()).toHaveLength(1);
  });

  test('organizer session from login is accepted and owns created events', async () => {
    const res = await app.inject({ method: 'POST', url: '/organizer/events', headers: { cookie: cookieA }, payload: eventForm({ name: 'Do A' }) });
    expect(res.statusCode).toBe(302);
    const created = await db.selectFrom('events').select('organizer_id').where('name', '=', 'Do A').executeTakeFirstOrThrow();
    expect(created.organizer_id).toBe(event.organizer_id);
  });
});
