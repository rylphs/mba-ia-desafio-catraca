import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildTestApp, cookieHeader, createUser, getTestDb, loginAs, resetDb } from '../helpers/app.js';
import { createEvent, eventForm } from '../helpers/events.js';
import { createEventExtensions } from '../../src/events/extensions.js';

const db = getTestDb();
const row = (id: string) => db.selectFrom('events').selectAll().where('id', '=', id).executeTakeFirstOrThrow();

describe('publish and cancel', () => {
  let app: FastifyInstance;
  let cookie: string;
  let organizerId: string;
  const post = (id: string, action: string, payload?: Record<string, string>) =>
    app.inject({ method: 'POST', url: `/organizer/events/${id}/${action}`, headers: { cookie }, payload });

  beforeAll(async () => { app = await buildTestApp(); });
  afterAll(() => app.close());
  beforeEach(async () => {
    await resetDb();
    const o = await createUser({ role: 'organizer' });
    organizerId = o.id;
    cookie = await loginAs(app, o.email);
  });

  test('publish moves draft to published', async () => {
    const e = await createEvent({ organizerId, status: 'draft' });
    const res = await post(e.id, 'publish');
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe(`/organizer/events/${e.id}`);
    expect((await row(e.id)).status).toBe('published');
    const page = await app.inject({ method: 'GET', url: `/organizer/events/${e.id}`, headers: { cookie: cookieHeader(res, cookie) } });
    expect(page.body).toContain('Evento publicado');
    expect(page.body).toContain('Publicado');
  });

  test('publish twice is rejected', async () => {
    const e = await createEvent({ organizerId, status: 'published' });
    const res = await post(e.id, 'publish');
    expect(res.statusCode).toBe(409);
    expect(res.body).toContain('Só rascunhos podem ser publicados');
  });

  test('cancel published event', async () => {
    const e = await createEvent({ organizerId, status: 'published' });
    const res = await post(e.id, 'cancel');
    expect(res.statusCode).toBe(302);
    const after = await row(e.id);
    expect(after.status).toBe('cancelled');
    expect(after.cancelled_at).not.toBeNull();
    const page = await app.inject({ method: 'GET', url: `/organizer/events/${e.id}`, headers: { cookie: cookieHeader(res, cookie) } });
    expect(page.body).toContain('Evento cancelado');
    expect(page.body).toContain('Cancelado');
    expect(page.body).toContain('Evento cancelado — edição indisponível');
    expect(page.body).not.toMatch(/action="\/organizer\/events\/[^"]+\/(edit|publish|cancel)"/);
  });

  test('cancelled event rejects edit, publish and cancel', async () => {
    const e = await createEvent({ organizerId, status: 'cancelled' });
    const before = await row(e.id);
    for (const res of [await post(e.id, 'edit', eventForm({ name: 'Outro', capacity: '9' })), await post(e.id, 'publish'), await post(e.id, 'cancel')]) {
      expect(res.statusCode).toBe(409);
      expect(res.body).toContain('Evento cancelado não pode ser alterado');
    }
    expect(await row(e.id)).toEqual(before);
  });

  test('draft cannot be cancelled', async () => {
    const e = await createEvent({ organizerId, status: 'draft' });
    const page = await app.inject({ method: 'GET', url: `/organizer/events/${e.id}`, headers: { cookie } });
    expect(page.body).not.toContain(`action="/organizer/events/${e.id}/cancel"`);
    const res = await post(e.id, 'cancel');
    expect(res.statusCode).toBe(409);
    expect(res.body).toContain('Só eventos publicados podem ser cancelados');
    expect((await row(e.id)).status).toBe('draft');
  });

  test('management page per event shows actions by status', async () => {
    const draft = await createEvent({ organizerId, status: 'draft' });
    const pub = await createEvent({ organizerId, status: 'published' });
    const d = (await app.inject({ method: 'GET', url: `/organizer/events/${draft.id}`, headers: { cookie } })).body;
    const p = (await app.inject({ method: 'GET', url: `/organizer/events/${pub.id}`, headers: { cookie } })).body;
    expect(d).toContain(`action="/organizer/events/${draft.id}/edit"`);
    expect(d).toContain(`action="/organizer/events/${draft.id}/publish"`);
    expect(d).not.toContain('/cancel"');
    expect(p).toContain(`action="/organizer/events/${pub.id}/edit"`);
    expect(p).toContain(`action="/organizer/events/${pub.id}/cancel"`);
    expect(p).toContain('Cancelar este evento? Esta ação é irreversível.');
    expect(p).not.toContain('/publish"');
  });
});

describe('extension points', () => {
  let app: FastifyInstance;
  let cookie: string;
  let organizerId: string;
  const ext = createEventExtensions();
  let hookShouldFail = false;
  const hookCalls: Array<{ id: string; statusInTx: string }> = [];

  beforeAll(async () => {
    ext.cancellationHooks.push(async (trx, event) => {
      const seen = await trx.selectFrom('events').select('status').where('id', '=', event.id).executeTakeFirstOrThrow();
      hookCalls.push({ id: event.id, statusInTx: seen.status });
      if (hookShouldFail) throw new Error('settlement failed');
    });
    ext.managementSections.push(
      { id: 'second', order: 20, template: '../../tests/fixtures/section.ejs', load: async () => ({ label: 'SEGUNDA' }) },
      { id: 'first', order: 10, template: '../../tests/fixtures/section.ejs', load: async () => ({ label: 'PRIMEIRA' }) },
    );
    app = await buildTestApp({ extensions: ext });
  });
  afterAll(() => app.close());
  beforeEach(async () => {
    await resetDb();
    hookShouldFail = false;
    hookCalls.length = 0;
    const o = await createUser({ role: 'organizer' });
    organizerId = o.id;
    cookie = await loginAs(app, o.email);
  });

  test('cancellation hooks run in the same transaction', async () => {
    const e = await createEvent({ organizerId, status: 'published' });
    const res = await app.inject({ method: 'POST', url: `/organizer/events/${e.id}/cancel`, headers: { cookie } });
    expect(res.statusCode).toBe(302);
    expect(hookCalls).toEqual([{ id: e.id, statusInTx: 'cancelled' }]);
  });

  test('failing hook rolls back cancellation', async () => {
    hookShouldFail = true;
    const e = await createEvent({ organizerId, status: 'published' });
    const res = await app.inject({ method: 'POST', url: `/organizer/events/${e.id}/cancel`, headers: { cookie } });
    expect(res.statusCode).toBe(500);
    expect(res.body).toContain('Não foi possível cancelar o evento. Tente novamente.');
    expect((await row(e.id)).status).toBe('published');
  });

  test('management sections render in order with event data', async () => {
    const e = await createEvent({ organizerId, name: 'Com seções' });
    const body = (await app.inject({ method: 'GET', url: `/organizer/events/${e.id}`, headers: { cookie } })).body;
    const first = body.indexOf('section:PRIMEIRA:Com seções');
    const second = body.indexOf('section:SEGUNDA:Com seções');
    expect(first).toBeGreaterThan(-1);
    expect(second).toBeGreaterThan(first);
  });
});
