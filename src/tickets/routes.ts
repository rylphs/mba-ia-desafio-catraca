import type { FastifyInstance } from 'fastify';
import { requireParticipant } from '../auth/guards.js';
import type { Config } from '../config.js';
import type { Db } from '../db/database.js';
import type { EventExtensions } from '../events/extensions.js';
import { sendEventError } from '../events/manage-page.js';
import { renderPublicEventPage } from '../events/public-routes.js';
import { findPublicEvent } from '../events/repository.js';
import { setFlash } from '../web/flash.js';
import { availableSeats } from './availability.js';
import { ticketStatusLabel } from './labels.js';
import { PURCHASE_MESSAGES, purchaseTicket } from './purchase.js';

export const PURCHASE_SECTION_ID = 'purchase';

/** Showcase purchase (R06, R07) and "Meus ingressos" (R09). */
export function registerTicketRoutes(app: FastifyInstance, db: Db, ext: EventExtensions, config: Config): void {
  if (!ext.publicEventSections.some((s) => s.id === PURCHASE_SECTION_ID)) {
    ext.publicEventSections.push({
      id: PURCHASE_SECTION_ID,
      order: 10,
      template: 'tickets/purchase-section.ejs',
      load: async ({ event }) => ({ available: availableSeats(event), error: null }),
    });
  }

  app.post<{ Params: { id: string }; Body: { cardNumber?: unknown } }>('/events/:id/purchase', async (request, reply) => {
    if (!request.user) return reply.redirect('/login');
    if (request.user.role !== 'participant') return sendEventError(reply, 403, PURCHASE_MESSAGES.participantsOnly);

    const result = await purchaseTicket(
      db,
      { eventId: request.params.id, buyer: { userId: request.user.id }, channel: 'showcase', cardNumber: request.body?.cardNumber },
      { delayScale: config.GATEWAY_DELAY_SCALE },
    );
    if (result.ok) {
      setFlash(reply, PURCHASE_MESSAGES.received);
      return reply.redirect('/my-tickets');
    }

    const event = result.reason === 'event_not_available' ? undefined : await findPublicEvent(db, request.params.id);
    if (!event) return sendEventError(reply, 404, PURCHASE_MESSAGES.unavailable);
    const invalidCard = result.reason === 'invalid_card';
    return renderPublicEventPage({
      reply,
      request,
      db,
      ext,
      event,
      status: invalidCard ? 422 : 409,
      sectionData: { [PURCHASE_SECTION_ID]: { error: invalidCard ? PURCHASE_MESSAGES.invalidCard : PURCHASE_MESSAGES.soldOut } },
    });
  });

  app.get('/my-tickets', { preHandler: requireParticipant }, async (request, reply) => {
    const tickets = await db
      .selectFrom('tickets')
      .innerJoin('events', 'events.id', 'tickets.event_id')
      .select([
        'tickets.code',
        'tickets.status',
        'tickets.price_paid_cents',
        'tickets.checked_in_at',
        'events.name as event_name',
        'events.starts_at',
      ])
      .where('tickets.buyer_user_id', '=', request.user!.id)
      .orderBy('tickets.created_at', 'desc')
      .orderBy('tickets.id', 'desc')
      .execute();
    return reply.viewAsync('tickets/my-tickets.ejs', { title: 'Meus ingressos', tickets, ticketStatusLabel });
  });
}
