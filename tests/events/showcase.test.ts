import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildTestApp, createUser, loginAs, resetDb } from '../helpers/app.js';
import { createEvent, eventForm, futureLocal } from '../helpers/events.js';
import { createEventExtensions } from '../../src/events/extensions.js';

describe('showcase and public event page (R02)', () => {
  let app: FastifyInstance;
  let organizerId: string;
  let cookie: string;
  const ext = createEventExtensions();
  ext.publicEventSections.push({ id: 'buy', order: 10, template: '../../tests/fixtures/section.ejs', load: async () => ({ label: 'COMPRA' }) });

  beforeAll(async () => { app = await buildTestApp({ extensions: ext }); });
  afterAll(() => app.close());
  beforeEach(async () => {
    await resetDb();
    const o = await createUser({ role: 'organizer' });
    organizerId = o.id;
    cookie = await loginAs(app, o.email);
  });

  test('showcase hides drafts and cancelled events', async () => {
    const draft = await createEvent({ organizerId, name: 'Rascunho X', status: 'draft' });
    const pub = await createEvent({ organizerId, name: 'Publicado Y', status: 'published' });
    const cancelled = await createEvent({ organizerId, name: 'Cancelado Z', status: 'cancelled' });
    const home = await app.inject({ method: 'GET', url: '/' });
    expect(home.statusCode).toBe(200);
    expect(home.body).toContain('Publicado Y');
    expect(home.body).not.toContain('Rascunho X');
    expect(home.body).not.toContain('Cancelado Z');
    expect((await app.inject({ method: 'GET', url: `/events/${pub.id}` })).statusCode).toBe(200);
    for (const id of [draft.id, cancelled.id, 'evt_naoexiste00']) {
      const res = await app.inject({ method: 'GET', url: `/events/${id}` });
      expect(res.statusCode).toBe(404);
      expect(res.body).toContain('Evento não disponível');
    }
  });

  test('showcase shows name, date, venue, price and link, ordered by date', async () => {
    const later = await createEvent({ organizerId, name: 'Depois', startsAt: new Date('2027-03-10T23:30:00Z') });
    const sooner = await createEvent({ organizerId, name: 'Antes', venue: 'Teatro Central', startsAt: new Date('2027-01-10T23:30:00Z'), priceCents: 10000 });
    const body = (await app.inject({ method: 'GET', url: '/' })).body;
    expect(body).toContain('10/01/2027 20:30');
    expect(body).toContain('Teatro Central');
    expect(body).toContain('R$ 100,00');
    expect(body).toContain(`href="/events/${sooner.id}"`);
    expect(body.indexOf('Antes')).toBeLessThan(body.indexOf('Depois'));
    expect(body).toContain(`href="/events/${later.id}"`);
  });

  test('publish moves draft to showcase', async () => {
    const created = await app.inject({ method: 'POST', url: '/organizer/events', headers: { cookie }, payload: eventForm({ name: 'Show novo', startsAt: futureLocal(20) }) });
    const id = (created.headers.location as string).split('/').pop()!;
    expect((await app.inject({ method: 'GET', url: '/' })).body).not.toContain('Show novo');
    expect((await app.inject({ method: 'GET', url: `/events/${id}` })).statusCode).toBe(404);
    await app.inject({ method: 'POST', url: `/organizer/events/${id}/publish`, headers: { cookie } });
    expect((await app.inject({ method: 'GET', url: '/' })).body).toContain('Show novo');
    const page = await app.inject({ method: 'GET', url: `/events/${id}` });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('Show novo');
    expect(page.body).toContain('R$ 100,00');
  });

  test('price change shows in showcase', async () => {
    const e = await createEvent({ organizerId, name: 'Preço muda', priceCents: 10000 });
    const res = await app.inject({ method: 'POST', url: `/organizer/events/${e.id}/edit`, headers: { cookie }, payload: eventForm({ name: 'Preço muda', price: '150,00' }) });
    expect(res.statusCode).toBe(302);
    const home = (await app.inject({ method: 'GET', url: '/' })).body;
    expect(home).toContain('R$ 150,00');
    expect(home).not.toContain('R$ 100,00');
  });

  test('cancelled event leaves the showcase', async () => {
    const e = await createEvent({ organizerId, name: 'Vai cancelar' });
    await app.inject({ method: 'POST', url: `/organizer/events/${e.id}/cancel`, headers: { cookie } });
    expect((await app.inject({ method: 'GET', url: '/' })).body).not.toContain('Vai cancelar');
    expect((await app.inject({ method: 'GET', url: `/events/${e.id}` })).statusCode).toBe(404);
  });

  test('public sections render on event page', async () => {
    const e = await createEvent({ organizerId, name: 'Com compra' });
    const page = await app.inject({ method: 'GET', url: `/events/${e.id}` });
    expect(page.body).toContain('section:COMPRA:Com compra');
  });
});
