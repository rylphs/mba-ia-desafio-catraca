import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildTestApp, cookieHeader, createUser, getTestDb, loginAs, resetDb, type TestUser } from '../helpers/app.js';
import { createEvent, eventForm } from '../helpers/events.js';
import { buyTicket, CARDS, resolveAllDue } from '../helpers/tickets.js';
import { partner } from '../helpers/partner.js';
import { createEventExtensions } from '../../src/events/extensions.js';

const db = getTestDb();
const NOTICE = 'Evento cancelado. Ingressos confirmados foram estornados e pendentes foram cancelados.';
const lastTicket = (eventId: string) =>
  db.selectFrom('tickets').selectAll().where('event_id', '=', eventId).orderBy('created_at', 'desc').executeTakeFirstOrThrow();
const eventRow = (id: string) => db.selectFrom('events').selectAll().where('id', '=', id).executeTakeFirstOrThrow();

/** Text of the "Meus ingressos" row of a code. */
function rowOf(html: string, code: string): string {
  const m = new RegExp(`<tr[^>]*data-code="${code}"[\\s\\S]*?</tr>`).exec(html);
  return m ? m[0].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() : 'NO ROW';
}

describe('settlement through the cancel action', () => {
  let app: FastifyInstance;
  let org: TestUser;
  let participant: TestUser;
  let cookieO: string;
  let cookieP: string;
  const ext = createEventExtensions();
  beforeAll(async () => { app = await buildTestApp({ extensions: ext }); });
  afterAll(() => app.close());
  beforeEach(async () => {
    await resetDb();
    org = await createUser({ role: 'organizer' });
    participant = await createUser({ role: 'participant' });
    [cookieO, cookieP] = await Promise.all([loginAs(app, org.email), loginAs(app, participant.email)]);
  });

  const cancel = (id: string) => app.inject({ method: 'POST', url: `/organizer/events/${id}/cancel`, headers: { cookie: cookieO } });
  async function showcaseTicket(eventId: string, card: string = CARDS.approveFast, resolve = true) {
    expect((await buyTicket(app, cookieP, eventId, card)).statusCode).toBe(302);
    if (resolve) await resolveAllDue();
    return lastTicket(eventId);
  }
  const myTickets = async () => (await app.inject({ method: 'GET', url: '/my-tickets', headers: { cookie: cookieP } })).body;

  test('cancel action settles in the same operation and shows the notice (XF10, F06-AC01)', async () => {
    const e = await createEvent({ organizerId: org.id, capacity: 5, name: 'Show XF10' });
    const confirmed = await showcaseTicket(e.id);
    const pending = await showcaseTicket(e.id, CARDS.approveSlow, false);
    const res = await cancel(e.id);
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe(`/organizer/events/${e.id}`);
    // Right after the 302: already settled, no waiting.
    expect((await db.selectFrom('tickets').select('status').where('id', '=', confirmed.id).executeTakeFirstOrThrow()).status).toBe('refunded');
    expect((await db.selectFrom('tickets').select('status').where('id', '=', pending.id).executeTakeFirstOrThrow()).status).toBe('cancelled');

    const page = await app.inject({ method: 'GET', url: `/organizer/events/${e.id}`, headers: { cookie: cookieHeader(res, cookieO) } });
    expect(page.body).toContain(NOTICE);
    expect(page.body).toContain('Cancelado');
    expect(page.body).not.toContain(`action="/organizer/events/${e.id}/edit"`);

    expect((await app.inject({ method: 'GET', url: '/' })).body).not.toContain('Show XF10');
    const edit = await app.inject({ method: 'POST', url: `/organizer/events/${e.id}/edit`, headers: { cookie: cookieO }, payload: eventForm() });
    expect(edit.statusCode).toBe(409);
    const publish = await app.inject({ method: 'POST', url: `/organizer/events/${e.id}/publish`, headers: { cookie: cookieO } });
    expect(publish.statusCode).toBe(409);
    expect((await cancel(e.id)).statusCode).toBe(409);
  });

  test('my tickets shows estornado and cancelado (F06-AC04, XF11)', async () => {
    const e = await createEvent({ organizerId: org.id, capacity: 5, name: 'Meus' });
    const confirmed = await showcaseTicket(e.id);
    const pending = await showcaseTicket(e.id, CARDS.approveSlow, false);
    expect(rowOf(await myTickets(), confirmed.code)).toContain(`confirmado ${confirmed.code}`);
    expect(rowOf(await myTickets(), pending.code)).toContain(`pendente ${pending.code}`);
    await cancel(e.id);
    expect(rowOf(await myTickets(), confirmed.code)).toContain(`estornado ${confirmed.code} R$ 100,00 não`);
    expect(rowOf(await myTickets(), pending.code)).toContain(`cancelado ${pending.code} R$ 100,00 não`);
    await resolveAllDue(); // the late approval of 0003 arrives
    expect(rowOf(await myTickets(), pending.code)).toContain(`cancelado ${pending.code}`);
  });

  test('cancelled event is closed (F06-AC05)', async () => {
    const e = await createEvent({ organizerId: org.id, capacity: 3 });
    await showcaseTicket(e.id);
    await cancel(e.id);
    expect((await eventRow(e.id)).occupied_seats).toBe(0);
    expect((await app.inject({ method: 'GET', url: `/events/${e.id}` })).statusCode).toBe(404);
    const buy = await buyTicket(app, cookieP, e.id);
    expect(buy.statusCode).toBe(404);
    expect(buy.body).toContain('Evento não disponível');
    const api = await partner(app, 'POST', `/events/${e.id}/purchases`, { buyerEmail: 'x@example.com', cardNumber: CARDS.approveFast });
    expect(api.statusCode).toBe(404);
    expect(api.json()).toEqual({ error: 'event_not_available' });
    const listed = (await partner(app, 'GET', '/events')).json() as Array<{ id: string }>;
    expect(listed.some((x) => x.id === e.id)).toBe(false);
  });

  test('partner tickets are settled (XF12)', async () => {
    const e = await createEvent({ organizerId: org.id, capacity: 5 });
    const buy = async (card: string) =>
      (await partner(app, 'POST', `/events/${e.id}/purchases`, { buyerEmail: 'p@example.com', cardNumber: card })).json() as { ticketId: string };
    const confirmed = await buy(CARDS.approveFast);
    await resolveAllDue();
    const pending = await buy(CARDS.approveSlow);
    await cancel(e.id);
    const status = async (id: string) => ((await partner(app, 'GET', `/tickets/${id}`)).json() as { status: string }).status;
    expect(await status(confirmed.ticketId)).toBe('refunded');
    expect(await status(pending.ticketId)).toBe('cancelled');
    await resolveAllDue();
    expect(await status(pending.ticketId)).toBe('cancelled');
    const again = await partner(app, 'POST', `/events/${e.id}/purchases`, { buyerEmail: 'p@example.com', cardNumber: CARDS.approveFast });
    expect(again.statusCode).toBe(404);
    expect(again.json()).toEqual({ error: 'event_not_available' });
  });

  test('a failing hook during settlement keeps the event published (F06-AC06, HTTP)', async () => {
    const e = await createEvent({ organizerId: org.id, capacity: 5 });
    const confirmed = await showcaseTicket(e.id);
    const failing = async () => { throw new Error('falha forçada'); };
    ext.cancellationHooks.push(failing);
    try {
      const res = await cancel(e.id);
      expect(res.statusCode).toBe(500);
      expect(res.body).toContain('Não foi possível cancelar o evento. Tente novamente.');
    } finally {
      ext.cancellationHooks.splice(ext.cancellationHooks.indexOf(failing), 1);
    }
    expect(await eventRow(e.id)).toMatchObject({ status: 'published', occupied_seats: 1 });
    expect((await lastTicket(e.id)).status).toBe(confirmed.status);
  });
});
