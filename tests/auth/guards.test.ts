import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildTestApp, createUser, getTestDb, loginAs, resetDb } from '../helpers/app.js';

describe('access guards', () => {
  let app: FastifyInstance;
  beforeAll(async () => { app = await buildTestApp(); });
  afterAll(() => app.close());
  beforeEach(() => resetDb());

  test('visitor redirected from organizer area', async () => {
    const res = await app.inject({ method: 'GET', url: '/organizer/events' });
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe('/login');
  });

  test('participant forbidden in organizer area', async () => {
    const p = await createUser({ role: 'participant' });
    const res = await app.inject({ method: 'GET', url: '/organizer/events', headers: { cookie: await loginAs(app, p.email) } });
    expect(res.statusCode).toBe(403);
    expect(res.body).toContain('Acesso restrito a organizadores');
  });

  test('organizer allowed in organizer area', async () => {
    const o = await createUser({ role: 'organizer' });
    const res = await app.inject({ method: 'GET', url: '/organizer/events', headers: { cookie: await loginAs(app, o.email) } });
    expect(res.statusCode).toBe(200);
  });

  test('organizer forbidden in participant area', async () => {
    const o = await createUser({ role: 'organizer' });
    const res = await app.inject({ method: 'GET', url: '/my-tickets', headers: { cookie: await loginAs(app, o.email) } });
    expect(res.statusCode).toBe(403);
    expect(res.body).toContain('Acesso restrito a participantes');
  });

  test('expired session treated as visitor', async () => {
    const o = await createUser({ role: 'organizer' });
    const cookie = await loginAs(app, o.email);
    await getTestDb().updateTable('sessions').set({ expires_at: new Date(Date.now() - 1000) }).execute();
    const res = await app.inject({ method: 'GET', url: '/organizer/events', headers: { cookie } });
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe('/login');
  });
});
