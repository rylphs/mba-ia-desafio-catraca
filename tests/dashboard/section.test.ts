import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildTestApp, createUser, getTestDb, loginAs, resetDb, type TestUser } from '../helpers/app.js';
import { createEvent, eventForm } from '../helpers/events.js';
import { buyTicket, CARDS, resolveAllDue } from '../helpers/tickets.js';
import { partner } from '../helpers/partner.js';
import { checkIn, checkInMessage } from '../helpers/checkin.js';
import { metricsOf } from '../helpers/dashboard.js';

const db = getTestDb();
const codes = async (eventId: string) =>
  (await db.selectFrom('tickets').select('code').where('event_id', '=', eventId).orderBy('created_at').execute()).map((t) => t.code);

describe('Painel on the management page', () => {
  let app: FastifyInstance;
  let orgA: TestUser;
  let cookieA: string;
  let cookieB: string;
  let cookieP: string;
  beforeAll(async () => { app = await buildTestApp(); });
  afterAll(() => app.close());
  beforeEach(async () => {
    await resetDb();
    orgA = await createUser({ role: 'organizer' });
    const orgB = await createUser({ role: 'organizer' });
    const p = await createUser({ role: 'participant' });
    [cookieA, cookieB, cookieP] = await Promise.all([loginAs(app, orgA.email), loginAs(app, orgB.email), loginAs(app, p.email)]);
  });

  const page = (id: string, cookie = cookieA) => app.inject({ method: 'GET', url: `/organizer/events/${id}`, headers: { cookie } });
  const metrics = async (id: string) => metricsOf((await page(id)).body);
  const buy = async (id: string, card: string = CARDS.approveFast) => expect((await buyTicket(app, cookieP, id, card)).statusCode).toBe(302);
  const post = (id: string, action: string, payload?: Record<string, string>) =>
    app.inject({ method: 'POST', url: `/organizer/events/${id}/${action}`, headers: { cookie: cookieA }, payload });

  test('section shows the six labelled metrics (F07-AC01)', async () => {
    const e = await createEvent({ organizerId: orgA.id, capacity: 4 });
    const html = (await page(e.id)).body;
    for (const label of ['Painel', 'Confirmados', 'Pendentes', 'Check-ins', 'Vagas disponíveis', 'Receita', 'Estornados']) {
      expect(html).toContain(`>${label}<`);
    }
    expect(metricsOf(html)).toEqual({ confirmed: '0', pending: '0', checkins: '0', available: '4', revenue: 'R$ 0,00', refunded: '0' });
    expect(html.indexOf('<h2>Painel</h2>')).toBeLessThan(html.indexOf('<h2>Check-in</h2>'));
  });

  test('revenue with a price change in the middle (XF14, F07-AC03)', async () => {
    const e = await createEvent({ organizerId: orgA.id, capacity: 10, priceCents: 10000 });
    await buy(e.id);
    await buy(e.id);
    expect((await post(e.id, 'edit', eventForm({ capacity: '10', price: '150,00' }))).statusCode).toBe(302);
    await buy(e.id);
    await buy(e.id, CARDS.declineFast);
    await resolveAllDue();
    await buy(e.id, CARDS.approveSlow);
    expect(await metrics(e.id)).toEqual({ confirmed: '3', pending: '1', checkins: '0', available: '6', revenue: 'R$ 350,00', refunded: '0' });
  });

  test('pending drops when the gateway answers, visible on reload (F07-AC06, XF14)', async () => {
    const e = await createEvent({ organizerId: orgA.id, capacity: 5 });
    await buy(e.id);
    expect(await metrics(e.id)).toMatchObject({ pending: '1', confirmed: '0', available: '4' });
    await resolveAllDue();
    expect(await metrics(e.id)).toMatchObject({ pending: '0', confirmed: '1', available: '4', revenue: 'R$ 100,00' });
  });

  test('check-ins come from F05 (XF16, F07-AC02)', async () => {
    const e = await createEvent({ organizerId: orgA.id, capacity: 5 });
    await buy(e.id);
    await buy(e.id);
    await resolveAllDue();
    const [c1] = await codes(e.id);
    const first = await checkIn(app, cookieA, e.id, c1!);
    expect(checkInMessage(first.body)).toBe('Entrada liberada');
    expect(metricsOf(first.body)).toMatchObject({ confirmed: '2', checkins: '1' });
    const second = await checkIn(app, cookieA, e.id, c1!);
    expect(checkInMessage(second.body)).toBe('Ingresso já utilizado');
    expect(metricsOf(second.body)).toMatchObject({ confirmed: '2', checkins: '1' });
    expect(await metrics(e.id)).toMatchObject({ confirmed: '2', checkins: '1', revenue: 'R$ 200,00' });
  });

  test('capacity edit and cancellation through F02 (XF13, F07-AC04)', async () => {
    const e = await createEvent({ organizerId: orgA.id, capacity: 2 });
    expect((await metrics(e.id)).available).toBe('2');
    await buy(e.id, CARDS.approveSlow);
    expect((await metrics(e.id)).available).toBe('1');
    expect((await post(e.id, 'edit', eventForm({ capacity: '3' }))).statusCode).toBe(302);
    expect((await metrics(e.id)).available).toBe('2');
    expect((await post(e.id, 'cancel')).statusCode).toBe(302);
    expect((await metrics(e.id)).available).toBe('0');
  });

  test('settlement through F06 (XF17, F07-AC05)', async () => {
    const e = await createEvent({ organizerId: orgA.id, capacity: 5 });
    await buy(e.id);
    await resolveAllDue();
    await buy(e.id, CARDS.approveSlow);
    expect(await metrics(e.id)).toEqual({ confirmed: '1', pending: '1', checkins: '0', available: '3', revenue: 'R$ 100,00', refunded: '0' });
    expect((await post(e.id, 'cancel')).statusCode).toBe(302);
    expect(await metrics(e.id)).toEqual({ confirmed: '0', pending: '0', checkins: '0', available: '0', revenue: 'R$ 0,00', refunded: '1' });
  });

  test('partner burst counts (XF15)', async () => {
    const e = await createEvent({ organizerId: orgA.id, capacity: 5 });
    const responses = await Promise.all(
      Array.from({ length: 30 }, (_, i) => partner(app, 'POST', `/events/${e.id}/purchases`, { buyerEmail: `carga${i}@example.com`, cardNumber: CARDS.approveFast })),
    );
    expect(responses.filter((r) => r.statusCode === 202)).toHaveLength(5);
    await resolveAllDue();
    expect(await metrics(e.id)).toEqual({ confirmed: '5', pending: '0', checkins: '0', available: '0', revenue: 'R$ 500,00', refunded: '0' });
  });

  test('other organizer gets 404 without numbers (F07-AC07)', async () => {
    const e = await createEvent({ organizerId: orgA.id, capacity: 5 });
    await buy(e.id);
    const res = await page(e.id, cookieB);
    expect(res.statusCode).toBe(404);
    expect(res.body).toContain('Evento não encontrado');
    expect(res.body).not.toContain('data-metric');
  });
});
