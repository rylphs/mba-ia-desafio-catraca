import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildTestApp, createUser, getTestDb, resetDb } from '../helpers/app.js';
import { createEvent } from '../helpers/events.js';
import { buyAs, resolveAllDue } from '../helpers/tickets.js';
import { partner } from '../helpers/partner.js';

const db = getTestDb();

describe('GET /api/partner/tickets/:ticketId (F04-AC04)', () => {
  let app: FastifyInstance;
  let eventId: string;
  let participantId: string;
  beforeAll(async () => {
    await resetDb();
    app = await buildTestApp();
    const org = await createUser({ role: 'organizer' });
    participantId = (await createUser({ role: 'participant' })).id;
    eventId = (await createEvent({ organizerId: org.id, capacity: 5 })).id;
  });
  afterAll(() => app.close());

  test('partner ticket: five fields, checkedIn follows checked_in_at', async () => {
    const bought = await partner(app, 'POST', `/events/${eventId}/purchases`, { buyerEmail: 'ana@example.com', cardNumber: '4000000000000001' });
    expect(bought.statusCode).toBe(202);
    const { ticketId, code } = bought.json() as { ticketId: string; code: string };

    const res = await partner(app, 'GET', `/tickets/${ticketId}`);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/json; charset=utf-8');
    expect(res.json()).toEqual({ ticketId, code, eventId, status: 'pending', checkedIn: false });

    await resolveAllDue();
    await db.updateTable('tickets').set({ checked_in_at: new Date() }).where('id', '=', ticketId).execute();
    expect((await partner(app, 'GET', `/tickets/${ticketId}`)).json()).toEqual({ ticketId, code, eventId, status: 'confirmed', checkedIn: true });
  });

  test('showcase tickets are visible too', async () => {
    const r = await buyAs(participantId, eventId, '4000000000000002');
    if (!r.ok) throw new Error('purchase failed');
    await resolveAllDue();
    const res = await partner(app, 'GET', `/tickets/${r.ticket.id}`);
    expect(res.json()).toEqual({ ticketId: r.ticket.id, code: r.ticket.code, eventId, status: 'declined', checkedIn: false });
  });

  test('unknown id is 404 ticket_not_found', async () => {
    const res = await partner(app, 'GET', '/tickets/tkt_naoexiste00');
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: 'ticket_not_found' });
    expect(res.headers['content-type']).toBe('application/json; charset=utf-8');
  });
});
