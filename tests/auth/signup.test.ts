import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildTestApp, cookieHeader, createUser, getTestDb, resetDb } from '../helpers/app.js';

const form = (data: Record<string, string>) => ({
  payload: new URLSearchParams(data).toString(),
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
});

describe('POST /signup', () => {
  let app: FastifyInstance;
  beforeAll(async () => { app = await buildTestApp(); });
  afterAll(() => app.close());
  beforeEach(() => resetDb());

  test('signup creates participant and logs in', async () => {
    const res = await app.inject({ method: 'POST', url: '/signup', ...form({ name: 'Ana', email: 'Ana@Example.com', password: 'segredo123' }) });
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe('/');
    const cookie = cookieHeader(res);
    expect(cookie).toContain('catraca_sid=');

    const user = await getTestDb().selectFrom('users').selectAll().where('email', '=', 'ana@example.com').executeTakeFirstOrThrow();
    expect(user.role).toBe('participant');
    expect(user.name).toBe('Ana');

    const home = await app.inject({ method: 'GET', url: '/', headers: { cookie } });
    expect(home.body).toContain('Conta criada com sucesso');
    expect(home.body).toContain('Meus ingressos');

    const tickets = await app.inject({ method: 'GET', url: '/my-tickets', headers: { cookie: cookieHeader(home, cookie) } });
    expect(tickets.statusCode).toBe(200);
  });

  test('flash is shown only once', async () => {
    const res = await app.inject({ method: 'POST', url: '/signup', ...form({ name: 'Ana', email: 'ana@example.com', password: 'segredo123' }) });
    let cookie = cookieHeader(res);
    const first = await app.inject({ method: 'GET', url: '/', headers: { cookie } });
    cookie = cookieHeader(first, cookie);
    const second = await app.inject({ method: 'GET', url: '/', headers: { cookie } });
    expect(first.body).toContain('Conta criada com sucesso');
    expect(second.body).not.toContain('Conta criada com sucesso');
  });

  test('signup ignores injected role', async () => {
    const res = await app.inject({ method: 'POST', url: '/signup', ...form({ name: 'Eva', email: 'eva@example.com', password: 'segredo123', role: 'organizer' }) });
    const user = await getTestDb().selectFrom('users').select('role').where('email', '=', 'eva@example.com').executeTakeFirstOrThrow();
    expect(user.role).toBe('participant');
    const area = await app.inject({ method: 'GET', url: '/organizer/events', headers: { cookie: cookieHeader(res) } });
    expect(area.statusCode).toBe(403);
  });

  test('signup rejects duplicate email (case-insensitive)', async () => {
    await createUser({ email: 'ana@example.com' });
    const res = await app.inject({ method: 'POST', url: '/signup', ...form({ name: 'Ana 2', email: 'ANA@example.com', password: 'segredo123' }) });
    expect(res.statusCode).toBe(422);
    expect(res.body).toContain('E-mail já cadastrado');
    expect(res.body).toContain('value="Ana 2"');
  });

  test('signup rejects invalid email', async () => {
    const res = await app.inject({ method: 'POST', url: '/signup', ...form({ name: 'Ana', email: 'ana@', password: 'segredo123' }) });
    expect(res.statusCode).toBe(422);
    expect(res.body).toContain('E-mail inválido');
  });

  test('signup rejects short password', async () => {
    const res = await app.inject({ method: 'POST', url: '/signup', ...form({ name: 'Ana', email: 'ana@example.com', password: '1234567' }) });
    expect(res.statusCode).toBe(422);
    expect(res.body).toContain('A senha deve ter pelo menos 8 caracteres');
  });

  test('signup rejects empty name', async () => {
    const res = await app.inject({ method: 'POST', url: '/signup', ...form({ name: '   ', email: 'ana@example.com', password: 'segredo123' }) });
    expect(res.statusCode).toBe(422);
    expect(res.body).toContain('Informe seu nome');
  });

  test('failed signups create no account', async () => {
    await app.inject({ method: 'POST', url: '/signup', ...form({ name: '', email: 'x@example.com', password: 'segredo123' }) });
    await app.inject({ method: 'POST', url: '/signup', ...form({ name: 'X', email: 'y@example.com', password: '123' }) });
    const { count } = await getTestDb().selectFrom('users').select((eb) => eb.fn.countAll<string>().as('count')).executeTakeFirstOrThrow();
    expect(Number(count)).toBe(0);
  });

  test('password stored hashed', async () => {
    await app.inject({ method: 'POST', url: '/signup', ...form({ name: 'Ana', email: 'ana@example.com', password: 'segredo123' }) });
    const user = await getTestDb().selectFrom('users').select('password_hash').where('email', '=', 'ana@example.com').executeTakeFirstOrThrow();
    expect(user.password_hash.startsWith('$2')).toBe(true);
    expect(user.password_hash).not.toContain('segredo123');
  });
});
