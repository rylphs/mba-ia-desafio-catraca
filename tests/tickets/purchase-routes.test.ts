import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildTestApp, cookieHeader, createUser, getTestDb, loginAs, resetDb } from '../helpers/app.js';
import { createEvent } from '../helpers/events.js';
import { buyAs, buyTicket, CARDS } from '../helpers/tickets.js';
import { TICKET_CODE_RE } from '../../src/tickets/codes.js';

const db = getTestDb();
const ticketsOf = (eventId: string) => db.selectFrom('tickets').selectAll().where('event_id', '=', eventId).execute();

describe('showcase purchase routes', () => {
  let app: FastifyInstance;
  let organizerId: string;
  let participantId: string;
  let cookieP: string;
  let cookieO: string;
  beforeAll(async () => { app = await buildTestApp(); });
  afterAll(() => app.close());
  beforeEach(async () => {
    await resetDb();
    const o = await createUser({ role: 'organizer' });
    const p = await createUser({ role: 'participant' });
    organizerId = o.id;
    participantId = p.id;
    cookieO = await loginAs(app, o.email);
    cookieP = await loginAs(app, p.email);
  });

  test('event page shows seats and the purchase form', async () => {
    const e = await createEvent({ organizerId, capacity: 3 });
    const page = await app.inject({ method: 'GET', url: `/events/${e.id}` });
    expect(page.body).toContain('Vagas disponíveis: 3');
    expect(page.body).toContain(`action="/events/${e.id}/purchase"`);
    expect(page.body).toContain('name="cardNumber"');
    expect(page.body).toContain('Comprar ingresso');
    expect(page.body).not.toContain('Ingressos esgotados');
  });

  test('participant purchase creates pending ticket and redirects', async () => {
    const e = await createEvent({ organizerId, capacity: 3 });
    const started = Date.now();
    const res = await buyTicket(app, cookieP, e.id, CARDS.approveSlow);
    expect(Date.now() - started).toBeLessThan(1000);
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe('/my-tickets');
    const [ticket] = await ticketsOf(e.id);
    expect(ticket).toMatchObject({ status: 'pending', buyer_user_id: participantId, channel: 'showcase' });
    expect(ticket!.code).toMatch(TICKET_CODE_RE);
    const page = await app.inject({ method: 'GET', url: '/my-tickets', headers: { cookie: cookieHeader(res, cookieP) } });
    expect(page.body).toContain('Compra recebida! Aguardando confirmação do pagamento.');
    expect(page.body).toContain(ticket!.code);
    expect(page.body).toContain('pendente');
    expect((await app.inject({ method: 'GET', url: `/events/${e.id}` })).body).toContain('Vagas disponíveis: 2');
  });

  test('purchase responds without waiting the gateway', async () => {
    const e = await createEvent({ organizerId, capacity: 10 });
    for (const card of Object.values(CARDS)) {
      const started = Date.now();
      expect((await buyTicket(app, cookieP, e.id, card)).statusCode).toBe(302);
      expect(Date.now() - started).toBeLessThan(1000);
    }
  });

  test('invalid card creates nothing', async () => {
    const e = await createEvent({ organizerId, capacity: 2 });
    for (const card of ['123', '40000000000000011']) {
      const res = await buyTicket(app, cookieP, e.id, card);
      expect(res.statusCode).toBe(422);
      expect(res.body).toContain('Número do cartão inválido');
      expect(res.body).toContain('Vagas disponíveis: 2');
    }
    expect(await ticketsOf(e.id)).toHaveLength(0);
  });

  test('sold out page and post', async () => {
    const e = await createEvent({ organizerId, capacity: 1 });
    await buyAs(participantId, e.id, CARDS.approveSlow);
    const page = await app.inject({ method: 'GET', url: `/events/${e.id}` });
    expect(page.body).toContain('Ingressos esgotados');
    expect(page.body).toContain('Vagas disponíveis: 0');
    expect(page.body).not.toContain(`action="/events/${e.id}/purchase"`);
    const res = await buyTicket(app, cookieP, e.id);
    expect(res.statusCode).toBe(409);
    expect(res.body).toContain('Ingressos esgotados');
    expect(await ticketsOf(e.id)).toHaveLength(1);
  });

  test('draft, cancelled and missing events refuse purchases', async () => {
    const draft = await createEvent({ organizerId, status: 'draft' });
    const cancelled = await createEvent({ organizerId, status: 'cancelled' });
    for (const id of [draft.id, cancelled.id, 'evt_naoexiste00']) {
      for (const card of [CARDS.approveFast, '123']) {
        const res = await buyTicket(app, cookieP, id, card);
        expect(res.statusCode).toBe(404);
        expect(res.body).toContain('Evento não disponível');
      }
    }
    expect(await db.selectFrom('tickets').select('id').execute()).toHaveLength(0);
  });

  test('visitor and organizer cannot buy', async () => {
    const e = await createEvent({ organizerId });
    const visitor = await buyTicket(app, undefined, e.id);
    expect(visitor.statusCode).toBe(302);
    expect(visitor.headers.location).toBe('/login');
    const organizer = await buyTicket(app, cookieO, e.id);
    expect(organizer.statusCode).toBe(403);
    expect(organizer.body).toContain('Apenas participantes podem comprar ingressos');
    expect(await ticketsOf(e.id)).toHaveLength(0);
  });
});
