import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildTestApp, createUser, getTestDb, resetDb } from '../helpers/app.js';
import { createEvent } from '../helpers/events.js';
import { partner } from '../helpers/partner.js';

const db = getTestDb();
const JSON_TYPE = 'application/json; charset=utf-8';

describe('partner API key (F04-AC05)', () => {
  let app: FastifyInstance;
  let eventId: string;
  beforeAll(async () => {
    await resetDb();
    app = await buildTestApp();
    const org = await createUser({ role: 'organizer' });
    eventId = (await createEvent({ organizerId: org.id, capacity: 2 })).id;
  });
  afterAll(async () => app.close());

  const requests = () =>
    [
      ['GET', '/events', undefined],
      ['POST', `/events/${eventId}/purchases`, { buyerEmail: 'ana@example.com', cardNumber: '4000000000000001' }],
      ['POST', '/events/evt_naoexiste00/purchases', 'isto não é json'],
      ['POST', `/events/${eventId}/purchases`, { cardNumber: '123' }],
      ['GET', '/tickets/tkt_naoexiste00', undefined],
      ['GET', '/rota-inexistente', undefined],
      ['DELETE', '/events', undefined],
    ] as const;

  test('missing or wrong key is 401 on every route, before anything else', async () => {
    for (const key of [null, 'errada', '']) {
      for (const [method, url, body] of requests()) {
        const res = await partner(app, method, url, body, key);
        expect(res.statusCode, `${method} ${url} key=${key}`).toBe(401);
        expect(res.json()).toEqual({ error: 'unauthorized' });
        expect(res.headers['content-type']).toBe(JSON_TYPE);
      }
    }
    const tickets = await db.selectFrom('tickets').select('id').where('event_id', '=', eventId).execute();
    expect(tickets).toHaveLength(0);
  });

  test('unknown routes with the key are JSON 404 not_found', async () => {
    for (const [method, url] of [['GET', '/rota-inexistente'], ['DELETE', '/events'], ['GET', '']] as const) {
      const res = await partner(app, method, url);
      expect(res.statusCode, `${method} ${url}`).toBe(404);
      expect(res.json()).toEqual({ error: 'not_found' });
      expect(res.headers['content-type']).toBe(JSON_TYPE);
    }
  });

  test('pages outside the API keep their HTML 404', async () => {
    const res = await app.inject({ method: 'GET', url: '/nao-existe' });
    expect(res.statusCode).toBe(404);
    expect(res.headers['content-type']).toContain('text/html');
  });
});
