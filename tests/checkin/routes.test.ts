import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildTestApp, createUser, getTestDb, loginAs, resetDb, type TestUser } from '../helpers/app.js';
import { createEvent } from '../helpers/events.js';
import { buyTicket, CARDS, resolveAllDue } from '../helpers/tickets.js';
import { partner } from '../helpers/partner.js';
import { checkIn, checkInMessage } from '../helpers/checkin.js';

const db = getTestDb();
const lastTicket = (eventId: string) =>
  db.selectFrom('tickets').selectAll().where('event_id', '=', eventId).orderBy('created_at', 'desc').executeTakeFirstOrThrow();

describe('check-in on the management page', () => {
  let app: FastifyInstance;
  let orgA: TestUser;
  let orgB: TestUser;
  let participant: TestUser;
  let cookieA: string;
  let cookieB: string;
  let cookieP: string;
  beforeAll(async () => { app = await buildTestApp(); });
  afterAll(() => app.close());
  beforeEach(async () => {
    await resetDb();
    orgA = await createUser({ role: 'organizer' });
    orgB = await createUser({ role: 'organizer' });
    participant = await createUser({ role: 'participant' });
    [cookieA, cookieB, cookieP] = await Promise.all([loginAs(app, orgA.email), loginAs(app, orgB.email), loginAs(app, participant.email)]);
  });

  async function showcaseTicket(eventId: string, card: string = CARDS.approveFast, resolve = true) {
    expect((await buyTicket(app, cookieP, eventId, card)).statusCode).toBe(302);
    if (resolve) await resolveAllDue();
    return lastTicket(eventId);
  }

  async function partnerTicket(eventId: string) {
    const res = await partner(app, 'POST', `/events/${eventId}/purchases`, { buyerEmail: 'parceiro@example.com', cardNumber: CARDS.approveFast });
    expect(res.statusCode).toBe(202);
    await resolveAllDue();
    return res.json() as { ticketId: string; code: string };
  }

  const message = async (cookie: string, eventId: string, code: string) => {
    const res = await checkIn(app, cookie, eventId, code);
    expect(res.statusCode).toBe(200);
    return checkInMessage(res.body);
  };

  test('section is rendered on the management page, also for a cancelled event', async () => {
    for (const status of ['published', 'cancelled'] as const) {
      const e = await createEvent({ organizerId: orgA.id, status });
      const page = await app.inject({ method: 'GET', url: `/organizer/events/${e.id}`, headers: { cookie: cookieA } });
      expect(page.body).toContain('<h2>Check-in</h2>');
      expect(page.body).toContain('Código do ingresso');
      expect(page.body).toContain('>Validar<');
      expect(page.body).toContain(`action="/organizer/events/${e.id}/check-in"`);
      expect(checkInMessage(page.body)).toBeNull();
    }
  });

  test('result is shown above the form, which stays available', async () => {
    const e = await createEvent({ organizerId: orgA.id });
    const res = await checkIn(app, cookieA, e.id, 'zzzzzzzz');
    expect(res.statusCode).toBe(200);
    expect(checkInMessage(res.body)).toBe('Ingresso inválido para este evento');
    const body = res.body;
    expect(body.indexOf('data-checkin-result')).toBeLessThan(body.indexOf('name="code"'));
    expect(body).toContain('value="zzzzzzzz"');
  });

  test('showcase lifecycle: confirmed enters, pending and declined do not (XF08, F05-AC05)', async () => {
    const e = await createEvent({ organizerId: orgA.id, capacity: 5 });
    const declined = await showcaseTicket(e.id, CARDS.declineFast);
    const confirmed = await showcaseTicket(e.id);
    const pending = await showcaseTicket(e.id, CARDS.approveSlow, false);
    expect([declined.status, confirmed.status, pending.status]).toEqual(['declined', 'confirmed', 'pending']);
    expect(await message(cookieA, e.id, pending.code)).toBe('Ingresso não confirmado');
    expect(await message(cookieA, e.id, declined.code)).toBe('Ingresso não confirmado');
    expect(await message(cookieA, e.id, ` ${confirmed.code.toLowerCase()} `)).toBe('Entrada liberada');
    expect(await message(cookieA, e.id, confirmed.code)).toBe('Ingresso já utilizado');
  });

  test('cancellation through F02 is respected (XF07, F05-AC03)', async () => {
    const e = await createEvent({ organizerId: orgA.id, capacity: 5 });
    const confirmed = await showcaseTicket(e.id);
    const pending = await showcaseTicket(e.id, CARDS.approveSlow, false);
    const res = await app.inject({ method: 'POST', url: `/organizer/events/${e.id}/cancel`, headers: { cookie: cookieA } });
    expect(res.statusCode).toBe(302);
    expect(await message(cookieA, e.id, pending.code)).toBe('Evento cancelado');
    expect(await message(cookieA, e.id, confirmed.code)).toBe('Evento cancelado');
    expect(await message(cookieA, e.id, 'ZZZZZZZZ')).toBe('Ingresso inválido para este evento');
  });

  test('other organizer gets 404 and nothing changes (F05-AC08, XF07)', async () => {
    const e = await createEvent({ organizerId: orgA.id, name: 'Evento secreto' });
    const t = await showcaseTicket(e.id);
    const res = await checkIn(app, cookieB, e.id, t.code);
    expect(res.statusCode).toBe(404);
    expect(res.body).toContain('Evento não encontrado');
    expect(res.body).not.toContain('Evento secreto');
    expect(res.body).not.toContain(t.code);
    expect((await lastTicket(e.id)).checked_in_at).toBeNull();
    expect((await checkIn(app, cookieA, 'evt_naoexiste00', t.code)).statusCode).toBe(404);
  });

  test('visitor and participant are blocked', async () => {
    const e = await createEvent({ organizerId: orgA.id });
    const t = await showcaseTicket(e.id);
    const visitor = await checkIn(app, undefined, e.id, t.code);
    expect(visitor.statusCode).toBe(302);
    expect(visitor.headers.location).toBe('/login');
    expect((await checkIn(app, cookieP, e.id, t.code)).statusCode).toBe(403);
    expect((await lastTicket(e.id)).checked_in_at).toBeNull();
  });

  test('partner tickets: admitted and visible in the API; other organizer event is invalid (XF09, F05-AC02)', async () => {
    const e = await createEvent({ organizerId: orgA.id, capacity: 5 });
    const eB = await createEvent({ organizerId: orgB.id, capacity: 5 });
    const ours = await partnerTicket(e.id);
    const theirs = await partnerTicket(eB.id);
    expect((await partner(app, 'GET', `/tickets/${ours.ticketId}`)).json()).toMatchObject({ status: 'confirmed', checkedIn: false });
    expect(await message(cookieA, e.id, ours.code)).toBe('Entrada liberada');
    expect((await partner(app, 'GET', `/tickets/${ours.ticketId}`)).json()).toMatchObject({ status: 'confirmed', checkedIn: true });
    expect(await message(cookieA, e.id, theirs.code)).toBe('Ingresso inválido para este evento');
    expect((await partner(app, 'GET', `/tickets/${theirs.ticketId}`)).json()).toMatchObject({ checkedIn: false });
  });

  test('concurrent HTTP submissions admit exactly once', async () => {
    const e = await createEvent({ organizerId: orgA.id, capacity: 5 });
    const t = await showcaseTicket(e.id);
    const responses = await Promise.all(Array.from({ length: 5 }, () => checkIn(app, cookieA, e.id, t.code)));
    const messages = responses.map((r) => checkInMessage(r.body)).sort();
    expect(messages).toEqual(['Entrada liberada', ...Array(4).fill('Ingresso já utilizado')].sort());
  });
});
