import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildTestApp, cookieHeader, getTestDb, loginAs, resetDb } from '../helpers/app.js';
import { runSeed, SEED_PASSWORD } from '../../src/seed/seed.js';

describe('login and logout', () => {
  let app: FastifyInstance;
  beforeAll(async () => { app = await buildTestApp(); });
  afterAll(() => app.close());
  beforeEach(async () => { await resetDb(); await runSeed(getTestDb()); });

  const login = (email: string, password: string) =>
    app.inject({ method: 'POST', url: '/login', payload: { email, password } });

  test('organizer login redirects to organizer area', async () => {
    const res = await login('org.a@catraca.dev', SEED_PASSWORD);
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe('/organizer/events');
    const area = await app.inject({ method: 'GET', url: '/organizer/events', headers: { cookie: cookieHeader(res) } });
    expect(area.statusCode).toBe(200);
    expect(area.body).toContain('Meus eventos');
  });

  test('participant login redirects to home', async () => {
    const res = await login('Participante@Catraca.dev', SEED_PASSWORD);
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe('/');
  });

  test('wrong password and unknown email share message', async () => {
    const wrong = await login('org.a@catraca.dev', 'errada123');
    const unknown = await login('ninguem@example.com', 'errada123');
    for (const res of [wrong, unknown]) {
      expect(res.statusCode).toBe(401);
      expect(res.body).toContain('E-mail ou senha inválidos');
      expect(res.headers['set-cookie']).toBeUndefined();
    }
  });

  test('logout destroys session', async () => {
    const cookie = await loginAs(app, 'participante@catraca.dev', SEED_PASSWORD);
    const db = getTestDb();
    expect((await db.selectFrom('sessions').selectAll().execute()).length).toBe(1);

    const out = await app.inject({ method: 'POST', url: '/logout', headers: { cookie } });
    expect(out.statusCode).toBe(302);
    expect(out.headers.location).toBe('/');
    expect((await db.selectFrom('sessions').selectAll().execute()).length).toBe(0);

    // Even replaying the old cookie no longer authenticates.
    const tickets = await app.inject({ method: 'GET', url: '/my-tickets', headers: { cookie } });
    expect(tickets.statusCode).toBe(302);
    expect(tickets.headers.location).toBe('/login');
  });

  test('tampered session cookie is ignored', async () => {
    const res = await app.inject({ method: 'GET', url: '/my-tickets', headers: { cookie: 'catraca_sid=forged.value' } });
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe('/login');
  });
});
