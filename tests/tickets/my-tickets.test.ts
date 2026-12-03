import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildTestApp, createUser, getTestDb, loginAs, resetDb } from '../helpers/app.js';
import { createEvent, eventForm } from '../helpers/events.js';
import { buyTicket, CARDS, resolveAllDue } from '../helpers/tickets.js';
import { toLocalInputValue } from '../../src/events/time.js';
import { processDuePayments } from '../../src/tickets/worker.js';

const db = getTestDb();
const codeOf = async (eventId: string, order: 'asc' | 'desc' = 'asc') =>
  (await db.selectFrom('tickets').select('code').where('event_id', '=', eventId).orderBy('created_at', order).executeTakeFirstOrThrow()).code;
const rowText = (html: string, code: string) => {
  const m = html.match(new RegExp(`<tr[^>]*data-code="${code}"[\\s\\S]*?</tr>`));
  return m ? m[0].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() : 'NO ROW';
};

describe('my tickets (R09) and cross-feature purchase rules', () => {
  let app: FastifyInstance;
  let organizerId: string;
  let cookieOrg: string;
  beforeAll(async () => { app = await buildTestApp(); });
  afterAll(() => app.close());
  beforeEach(async () => {
    await resetDb();
    const o = await createUser({ role: 'organizer' });
    organizerId = o.id;
    cookieOrg = await loginAs(app, o.email);
  });

  test('my tickets lists own tickets newest first', async () => {
    // XF02: an account created through /signup buys and sees its tickets.
    const signup = await app.inject({ method: 'POST', url: '/signup', payload: { name: 'Nova', email: 'nova@example.com', password: 'segredo123' } });
    expect(signup.statusCode).toBe(302);
    const cookie = await loginAs(app, 'nova@example.com');
    const other = await createUser({ role: 'participant' });
    const otherCookie = await loginAs(app, other.email);

    const e1 = await createEvent({ organizerId, name: 'Primeiro', priceCents: 10000, startsAt: new Date('2027-01-10T23:30:00Z') });
    const e2 = await createEvent({ organizerId, name: 'Segundo', priceCents: 8000, startsAt: new Date('2027-02-10T23:30:00Z') });
    await buyTicket(app, cookie, e1.id, CARDS.approveFast);
    await new Promise((r) => setTimeout(r, 5));
    await buyTicket(app, cookie, e2.id, CARDS.declineFast);
    await buyTicket(app, otherCookie, e1.id, CARDS.approveFast);
    await resolveAllDue();

    const c1 = await codeOf(e1.id);
    const c2 = await codeOf(e2.id);
    const html = (await app.inject({ method: 'GET', url: '/my-tickets', headers: { cookie } })).body;
    for (const h of ['Evento', 'Data', 'Status', 'Código', 'Valor pago', 'Check-in']) expect(html).toContain(`<th>${h}</th>`);
    const codes = [...html.matchAll(/data-code="([A-Z0-9]+)"/g)].map((m) => m[1]);
    expect(codes).toEqual([c2, c1]);
    expect(rowText(html, c2)).toBe(`Segundo 10/02/2027 20:30 recusado ${c2} R$ 80,00 não`);
    expect(rowText(html, c1)).toBe(`Primeiro 10/01/2027 20:30 confirmado ${c1} R$ 100,00 não`);
    const otherHtml = (await app.inject({ method: 'GET', url: '/my-tickets', headers: { cookie: otherCookie } })).body;
    expect(otherHtml).not.toContain(c1);
    expect(otherHtml).not.toContain(c2);
  });

  test('price paid is kept after a price change', async () => {
    const p = await createUser({ role: 'participant' });
    const cookie = await loginAs(app, p.email);
    const e = await createEvent({ organizerId, name: 'Preço', priceCents: 10000 });
    await buyTicket(app, cookie, e.id);
    const edit = await app.inject({
      method: 'POST', url: `/organizer/events/${e.id}/edit`, headers: { cookie: cookieOrg },
      payload: eventForm({ name: 'Preço', startsAt: toLocalInputValue(e.starts_at), capacity: '2', price: '150,00' }),
    });
    expect(edit.statusCode).toBe(302);
    await buyTicket(app, cookie, e.id);
    const paid = await db.selectFrom('tickets').select('price_paid_cents').where('event_id', '=', e.id).orderBy('created_at').execute();
    expect(paid.map((t) => t.price_paid_cents)).toEqual([10000, 15000]);
    const html = (await app.inject({ method: 'GET', url: '/my-tickets', headers: { cookie } })).body;
    expect(html).toContain('R$ 100,00');
    expect(html).toContain('R$ 150,00');
  });

  test('capacity check uses occupied seats from purchases', async () => {
    const p = await createUser({ role: 'participant' });
    const cookie = await loginAs(app, p.email);
    const e = await createEvent({ organizerId, name: 'Ocupadas', capacity: 2 });
    await buyTicket(app, cookie, e.id, CARDS.approveFast);
    await buyTicket(app, cookie, e.id, CARDS.approveSlow);
    // Confirm only the fast one: process the responses due within the next 10 s.
    await processDuePayments(db, { now: new Date(Date.now() + 10_000) });
    const statuses = (await db.selectFrom('tickets').select('status').where('event_id', '=', e.id).orderBy('created_at').execute()).map((t) => t.status);
    expect(statuses).toEqual(['confirmed', 'pending']);
    const form = (capacity: string) => eventForm({ name: 'Ocupadas', startsAt: toLocalInputValue(e.starts_at), capacity, price: '100,00' });
    const lower = await app.inject({ method: 'POST', url: `/organizer/events/${e.id}/edit`, headers: { cookie: cookieOrg }, payload: form('1') });
    expect(lower.statusCode).toBe(422);
    expect(lower.body).toContain('A lotação não pode ser menor que as vagas ocupadas (2)');
    const raise = await app.inject({ method: 'POST', url: `/organizer/events/${e.id}/edit`, headers: { cookie: cookieOrg }, payload: form('3') });
    expect(raise.statusCode).toBe(302);
    expect((await app.inject({ method: 'GET', url: `/events/${e.id}` })).body).toContain('Vagas disponíveis: 1');
  });

  test('visitor is sent to login from my tickets', async () => {
    const res = await app.inject({ method: 'GET', url: '/my-tickets' });
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe('/login');
  });
});
